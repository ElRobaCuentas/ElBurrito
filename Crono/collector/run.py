"""Orquestación de la recopilación SSE y la persistencia en SQLite.

Cada inicio crea una sesión nueva en estado ``pendiente``. La primera
instantánea de cada conexión es solo línea base: no genera telemetría. Los
eventos posteriores se persisten con la API de almacenamiento existente. Ante
un corte recuperable se reconecta con retroceso progresivo; ante un error
definitivo o de almacenamiento se detiene y cierra la sesión.
"""

from __future__ import annotations

import enum
import json
import sqlite3
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable

from crono.config import ExecutionMode, RunConfig
from crono.session import CollectionSession
from storage import (
    StorageError,
    TelemetryStore,
    open_store,
)

from collector.sse import (
    CONNECT_TIMEOUT_SECONDS,
    INACTIVITY_TIMEOUT_SECONDS,
    AuthRevoked,
    HTTPSTransport,
    PermanentStreamError,
    SSEConnection,
    SSEDecoder,
    SSEMessageTimeout,
    SSEProtocolError,
    StreamCancelled,
    StreamCloseError,
    StreamEnded,
    StreamInactivityTimeout,
    StreamReadTimeout,
    Transport,
    TransientStreamError,
    PermissionDeniedError,
    stream_url,
)
from collector.state import ApplyResult, SnapshotRequired, StateError, StateReplica

BACKOFF_BASE_SECONDS = 1.0
BACKOFF_MAX_SECONDS = 60.0
_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


class _Outcome(enum.Enum):
    STOPPED = "stopped"
    TRANSIENT = "transient"
    PERMANENT = "permanent"


class StreamState(enum.StrEnum):
    DISCONNECTED = "disconnected"
    CONNECTING = "connecting"
    SYNCHRONIZING = "synchronizing"
    CONNECTED = "connected"
    RECONNECTING = "reconnecting"
    CLOSING = "closing"
    FAILED = "failed"


class ClosureStatus(enum.StrEnum):
    NOT_CREATED = "not_created"
    OPEN = "open"
    CONFIRMED = "confirmed"
    UNCONFIRMED = "unconfirmed"


@dataclass(frozen=True, slots=True)
class CollectorProgress:
    """Estado confirmado emitido en el hilo propietario de la recopilación."""

    stream_state: StreamState
    session_id: str | None
    started_at: datetime | None
    started_monotonic: float | None
    ended_at: datetime | None
    ended_monotonic: float | None
    telemetry_inserted: int
    interruptions: int
    resumed: int
    retry_at_monotonic: float | None
    closure: ClosureStatus
    stream_close_failed: bool
    stream_failure_reason: str | None


@dataclass(frozen=True, slots=True)
class CollectorSummary:
    """Resumen observable de una ejecución del recopilador."""

    session_id: str | None
    mode: ExecutionMode
    stopped_reason: str
    connections: int
    baselines: int
    telemetry_inserted: int
    duplicates: int
    invalid: int
    keepalives: int
    interruptions: int
    resumed: int
    unknown_events: int


@dataclass
class _Stats:
    connections: int = 0
    baselines: int = 0
    telemetry_inserted: int = 0
    duplicates: int = 0
    invalid: int = 0
    keepalives: int = 0
    interruptions: int = 0
    resumed: int = 0
    unknown_events: int = 0

    def details(self) -> dict[str, int]:
        return {
            "connections": self.connections,
            "baselines": self.baselines,
            "telemetry_inserted": self.telemetry_inserted,
            "duplicates": self.duplicates,
            "invalid": self.invalid,
            "keepalives": self.keepalives,
            "interruptions": self.interruptions,
            "resumed": self.resumed,
            "unknown_events": self.unknown_events,
        }


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _to_unix_ms(moment: datetime) -> int:
    if not isinstance(moment, datetime):
        raise ValueError("El reloj debe devolver un datetime.")
    if moment.tzinfo is None or moment.utcoffset() is None:
        raise ValueError("El reloj debe devolver un datetime con zona horaria.")
    delta = moment.astimezone(timezone.utc) - _EPOCH
    milliseconds = (
        (delta.days * 86400 + delta.seconds) * 1000
        + delta.microseconds // 1000
    )
    if milliseconds <= 0:
        raise ValueError("El reloj debe devolver una fecha posterior a la época.")
    return milliseconds


def _backoff_seconds(attempt: int) -> float:
    if attempt < 1:
        return BACKOFF_BASE_SECONDS
    exponent = min(attempt - 1, 16)
    return min(BACKOFF_MAX_SECONDS, BACKOFF_BASE_SECONDS * (2**exponent))


def _new_session(config: RunConfig, now: datetime) -> CollectionSession:
    stamp = now.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    session_id = f"{config.mode.value}-{stamp}-{uuid.uuid4().hex[:8]}"
    return CollectionSession(
        session_id=session_id,
        mode=config.mode,
        source=config.source,
        started_at=now,
        classification=config.classification,
    )


def _permanent_reason(error: BaseException | None) -> str:
    if isinstance(
        error, (StreamCancelled, AuthRevoked, PermissionDeniedError)
    ):
        return "permission"
    return "protocol"


def _record_interruption(
    store: TelemetryStore,
    session_id: str,
    stats: _Stats,
    clock: Callable[[], datetime],
    error: BaseException | None,
    attempt: int,
) -> None:
    details = {
        "attempt": attempt,
        "reason": type(error).__name__ if error is not None else "stream",
    }
    store.record_event(
        session_id,
        "stream_interrupted",
        _to_unix_ms(clock()),
        details,
    )
    stats.interruptions += 1


def _record_failure(
    store: TelemetryStore,
    session_id: str,
    clock: Callable[[], datetime],
    error: BaseException | None,
    reason: str,
) -> None:
    details = {"reason": reason}
    if error is not None:
        details["detail"] = type(error).__name__
    store.record_event(
        session_id,
        "stream_failed",
        _to_unix_ms(clock()),
        details,
    )


def _persist_observations(
    *,
    store: TelemetryStore,
    session_id: str,
    replica: StateReplica,
    result: ApplyResult,
    stats: _Stats,
    clock: Callable[[], datetime],
) -> None:
    if not result.affected:
        return
    received_at = _to_unix_ms(clock())
    observations = []
    invalid = 0
    for bus_id in result.affected:
        observation = replica.observation(bus_id)
        if observation is None:
            invalid += 1
        else:
            observations.append((bus_id, observation))
    log_invalid = invalid > 0 and stats.invalid == 0
    inserted = 0
    if observations or log_invalid:
        with store.transaction():
            for bus_id, observation in observations:
                inserted += store.record_telemetry(
                    session_id=session_id,
                    bus_id=bus_id,
                    latitude=observation.latitude,
                    longitude=observation.longitude,
                    speed=observation.speed,
                    heading=observation.heading,
                    published_at=observation.published_at,
                    received_at=received_at,
                    is_active=observation.is_active,
                )
            if log_invalid:
                store.record_event(
                    session_id, "invalid_observations", received_at,
                    {"count": invalid, "reason": "invalid_vehicle_state"},
                )
    stats.telemetry_inserted += inserted
    stats.duplicates += len(observations) - inserted
    stats.invalid += invalid


def _consume_connection(
    *,
    connection: SSEConnection,
    store: TelemetryStore,
    session_id: str,
    stats: _Stats,
    clock: Callable[[], datetime],
    stop_event: threading.Event,
    accept_baseline: Callable[[int], None],
    observations_processed: Callable[[], None],
) -> tuple[_Outcome, BaseException | None]:
    decoder = SSEDecoder()
    replica = StateReplica()
    try:
        while True:
            if stop_event.is_set():
                return _Outcome.STOPPED, None
            timeout = INACTIVITY_TIMEOUT_SECONDS
            if decoder.has_partial_message:
                remaining = decoder.message_remaining()
                if remaining <= 0:
                    raise SSEMessageTimeout(
                        "El mensaje SSE no se completó a tiempo."
                    )
                timeout = min(timeout, remaining)
            try:
                chunk = connection.read(timeout)
            except StreamReadTimeout as exc:
                if (
                    decoder.has_partial_message
                    and decoder.message_remaining() <= 0
                ):
                    raise SSEMessageTimeout(
                        "El mensaje SSE no se completó a tiempo."
                    ) from exc
                raise StreamInactivityTimeout(
                    "No llegaron datos dentro del límite de inactividad."
                ) from exc
            if not chunk:
                raise StreamEnded("La conexión de streaming terminó.")
            for event in decoder.feed(chunk):
                if stop_event.is_set():
                    return _Outcome.STOPPED, None
                if event.event == "keep-alive":
                    stats.keepalives += 1
                    continue
                if event.event == "cancel":
                    raise StreamCancelled(
                        "Firebase canceló el stream por reglas de seguridad."
                    )
                if event.event == "auth_revoked":
                    raise AuthRevoked(
                        "La credencial de Firebase dejó de ser válida."
                    )
                if event.event not in ("put", "patch"):
                    stats.unknown_events += 1
                    continue
                try:
                    payload = json.loads(event.data)
                except (TypeError, ValueError) as exc:
                    raise SSEProtocolError(
                        "El evento SSE no contiene JSON válido."
                    ) from exc
                try:
                    result = replica.apply(event.event, payload)
                except SnapshotRequired as exc:
                    raise TransientStreamError(str(exc)) from exc
                except StateError as exc:
                    raise SSEProtocolError(str(exc)) from exc
                if result.baseline:
                    accept_baseline(result.vehicle_count)
                    continue
                _persist_observations(
                    store=store,
                    session_id=session_id,
                    replica=replica,
                    result=result,
                    stats=stats,
                    clock=clock,
                )
                observations_processed()
    except PermanentStreamError as exc:
        return _Outcome.PERMANENT, exc
    except TransientStreamError as exc:
        return _Outcome.TRANSIENT, exc


def _finalize_safely(
    store: TelemetryStore,
    session: CollectionSession,
    session_created: bool,
    stats: _Stats,
    reason: str,
    now: datetime,
    *,
    stream_close_failed: bool,
) -> list[StorageError | sqlite3.Error]:
    errors: list[StorageError | sqlite3.Error] = []
    try:
        if session_created:
            timestamp = _to_unix_ms(now)
            with store.transaction():
                store.close_session(session.session_id, now)
                store.record_event(
                    session.session_id, "session_closed", timestamp,
                    {"reason": reason, "telemetry_inserted": stats.telemetry_inserted,
                     "duplicates": stats.duplicates, "invalid": stats.invalid},
                )
                store.record_event(
                    session.session_id, "session_summary", timestamp,
                    {**stats.details(), "stopped_reason": reason,
                     **({"stream_close_failed": True} if stream_close_failed else {})},
                )
    except (StorageError, sqlite3.Error) as exc:
        errors.append(exc)
    finally:
        try:
            store.close()
        except (StorageError, sqlite3.Error) as exc:
            errors.append(exc)
    return errors


def run_collector(
    config: RunConfig,
    *,
    transport: Transport | None = None,
    clock: Callable[[], datetime] | None = None,
    sleep: Callable[[float], None] | None = None,
    output: Callable[[str], None] | None = None,
    stop_event: threading.Event | None = None,
    observer: Callable[[CollectorProgress], None] | None = None,
) -> CollectorSummary:
    """Recopila hasta la detención o un error; las entradas reservan el bloqueo."""
    if not isinstance(config, RunConfig):
        raise TypeError("config debe ser una RunConfig válida.")
    transport = transport if transport is not None else HTTPSTransport()
    clock = clock if clock is not None else _utc_now
    output = output if output is not None else print
    stop = stop_event if stop_event is not None else threading.Event()
    wait = sleep if sleep is not None else stop.wait

    stats = _Stats()
    if stop.is_set():
        return CollectorSummary(None, config.mode, "stopped", **stats.details())
    session = _new_session(config, clock())
    started_monotonic = time.monotonic()
    store = open_store(config)
    session_created = False
    reason = "stopped"
    has_baseline = False
    gap_active = False
    attempt = 0
    failure: BaseException | None = None
    stream_close_error: StreamCloseError | None = None
    stream_failure_reason: str | None = None
    stream_state = StreamState.DISCONNECTED

    def report(
        state: StreamState | None = None,
        *,
        retry_at: float | None = None,
        closure: ClosureStatus | None = None,
        ended_at: datetime | None = None,
        ended_monotonic: float | None = None,
    ) -> None:
        nonlocal stream_state
        if state is not None:
            stream_state = state
        if observer is not None:
            observer(CollectorProgress(
                stream_state=stream_state,
                session_id=session.session_id if session_created else None,
                started_at=session.started_at if session_created else None,
                started_monotonic=started_monotonic if session_created else None,
                ended_at=ended_at,
                ended_monotonic=ended_monotonic,
                telemetry_inserted=stats.telemetry_inserted,
                interruptions=stats.interruptions,
                resumed=stats.resumed,
                retry_at_monotonic=retry_at,
                closure=closure or (ClosureStatus.OPEN if session_created else ClosureStatus.NOT_CREATED),
                stream_close_failed=stream_close_error is not None,
                stream_failure_reason=stream_failure_reason,
            ))

    def accept_baseline(vehicle_count: int) -> None:
        nonlocal has_baseline, gap_active, attempt
        timestamp = _to_unix_ms(clock())
        with store.transaction():
            store.record_event(
                session.session_id,
                "snapshot_reconnect" if has_baseline else "snapshot_initial",
                timestamp, {"vehicles": vehicle_count},
            )
            if gap_active:
                store.record_event(
                    session.session_id, "stream_resumed", timestamp,
                    {"attempt": attempt, "baseline": True},
                )
        stats.baselines += 1
        stats.resumed += int(gap_active)
        has_baseline = True
        gap_active = False
        attempt = 0
        report(StreamState.CONNECTED)
        output("Transmisión sincronizada con el snapshot de raíz.")

    def reconnect(error: BaseException | None) -> None:
        nonlocal gap_active, attempt
        if stream_state is not StreamState.RECONNECTING:
            report(StreamState.RECONNECTING)
        if not gap_active:
            _record_interruption(store, session.session_id, stats, clock, error, attempt + 1)
            gap_active = True
        attempt += 1
        delay = _backoff_seconds(attempt)
        output(f"Reconectando en {delay:.0f} s (intento {attempt}): {error}")
        report(StreamState.RECONNECTING, retry_at=time.monotonic() + delay)
        wait(delay)

    def fail_stream(error: BaseException | None, code: str) -> None:
        nonlocal reason, stream_failure_reason
        reason = stream_failure_reason = code
        report(StreamState.FAILED)
        _record_failure(store, session.session_id, clock, error, reason)
        output(f"Detención definitiva: {error}")

    try:
        if not stop.is_set():
            with store.transaction():
                store.create_session(session)
                store.record_event(
                    session.session_id,
                    "session_started",
                    _to_unix_ms(clock()),
                    {
                        "mode": config.mode.value,
                        "source": config.source.database_url,
                        "read_path": config.read_path,
                    },
                )
            session_created = True
            report()
            output(
                f"Sesión {session.session_id} iniciada en modo "
                f"{config.mode.value}. Fuente: {stream_url(config)}. "
                f"Base: {config.storage_path}."
            )
        while session_created and not stop.is_set():
            report(StreamState.CONNECTING)
            try:
                connection = transport.connect(
                    config, connect_timeout=CONNECT_TIMEOUT_SECONDS
                )
            except StreamCloseError as exc:
                stream_close_error = exc
                original = exc.original_error
                if isinstance(original, PermanentStreamError):
                    fail_stream(original, _permanent_reason(original))
                elif isinstance(original, TransientStreamError):
                    # El fallo precede a la limpieza: una parada posterior no lo borra.
                    fail_stream(original, "connection")
                else:
                    reason = "interrupted" if isinstance(original, KeyboardInterrupt) else "error"
                break
            except PermanentStreamError as exc:
                fail_stream(exc, _permanent_reason(exc))
                break
            except TransientStreamError as exc:
                if stop.is_set():
                    break
                reconnect(exc)
                continue

            stats.connections += 1
            consume_error: BaseException | None = None
            stream_error: BaseException | None = None
            stop_before_close = False
            try:
                if not stop.is_set():
                    report(StreamState.SYNCHRONIZING)
                outcome, stream_error = _consume_connection(
                    connection=connection,
                    store=store,
                    session_id=session.session_id,
                    stats=stats,
                    clock=clock,
                    stop_event=stop,
                    accept_baseline=accept_baseline,
                    observations_processed=report,
                )
                stop_before_close = stop.is_set()
                if outcome is _Outcome.PERMANENT:
                    report(StreamState.FAILED)
                elif outcome is _Outcome.TRANSIENT and not stop.is_set():
                    report(StreamState.RECONNECTING)
                else:
                    report(StreamState.CLOSING)
            except BaseException as exc:
                consume_error = exc
                raise
            finally:
                try:
                    connection.close()
                except BaseException as exc:
                    errors = exc.errors if isinstance(exc, StreamCloseError) else (exc,)
                    stream_close_error = StreamCloseError(errors, original_error=consume_error or stream_error)

            if outcome is _Outcome.PERMANENT:
                fail_stream(stream_error, _permanent_reason(stream_error))
                break
            if stream_close_error is not None:
                if outcome is _Outcome.TRANSIENT and not stop_before_close:
                    # La causa ya ocurrió antes de cerrar; una parada posterior no la borra.
                    fail_stream(stream_error, "connection")
                else:
                    reason = "error"
                break
            if outcome is _Outcome.STOPPED or stop.is_set():
                break
            reconnect(stream_error)
    except BaseException as exc:
        failure = exc
        if stream_failure_reason is None:
            if isinstance(exc, KeyboardInterrupt):
                reason = "interrupted"
            elif isinstance(exc, (StorageError, sqlite3.Error)):
                reason = "storage"
            else:
                reason = "error"
    finally:
        try:
            report(StreamState.CLOSING)
        finally:
            ended_at = clock()
            ended_monotonic = time.monotonic()
            finalize_errors = _finalize_safely(
                store, session, session_created, stats, reason, ended_at,
                stream_close_failed=stream_close_error is not None,
            )
            closure = ClosureStatus.NOT_CREATED
            if finalize_errors or stream_close_error is not None:
                closure = ClosureStatus.UNCONFIRMED
            elif session_created:
                closure = ClosureStatus.CONFIRMED
            report(
                StreamState.FAILED if stream_failure_reason or stream_close_error else StreamState.DISCONNECTED,
                closure=closure,
                ended_at=ended_at if closure is ClosureStatus.CONFIRMED else None,
                ended_monotonic=ended_monotonic if closure is ClosureStatus.CONFIRMED else None,
            )

    if stream_close_error is not None:
        if failure is None or isinstance(failure, KeyboardInterrupt):
            for error in finalize_errors:
                stream_close_error.add_note(f"Además falló el cierre SQLite: {error}")
            raise stream_close_error from (stream_close_error.original_error or stream_close_error.errors[0])
        cleanup_types = ", ".join(type(error).__name__ for error in stream_close_error.errors)
        failure.add_note(f"{stream_close_error} Fallos de limpieza: {cleanup_types}.")
    if finalize_errors and (failure is None or isinstance(failure, KeyboardInterrupt)):
        error = StorageError("No se pudo completar el cierre del recopilador.")
        for cause in finalize_errors:
            error.add_note(str(cause))
        raise error from finalize_errors[0]
    if isinstance(failure, sqlite3.Error):
        error = StorageError(f"Falló una operación SQLite: {failure}")
        for cause in finalize_errors:
            error.add_note(f"Además falló el cierre: {cause}")
        raise error from failure
    if failure is not None:
        for error in finalize_errors:
            add_note = getattr(failure, "add_note", None)
            if callable(add_note):
                add_note(f"Además falló el cierre: {error}")
        raise failure
    return CollectorSummary(
        session_id=session.session_id if session_created else None,
        mode=config.mode,
        stopped_reason=reason,
        **stats.details(),
    )
