"""Ciclo de vida de una única ejecución de CRONO por supervisor."""

from contextlib import ExitStack
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from threading import Event, Lock, Thread
from time import monotonic
from uuid import uuid4

from collector.run import ClosureStatus, CollectorProgress, StreamState, run_collector
from collector.sse import StreamCloseError, Transport
from crono.collector_lock import (
    CollectorBusyError,
    CollectorLockError,
    collection_lock,
)
from crono.config import ExecutionMode, RunConfig, resolve_config
from crono.session import ValidationStatus
from storage import StorageError


class CollectorState(StrEnum):
    IDLE = "idle"
    STARTING = "starting"
    RUNNING = "running"
    STOPPING = "stopping"
    FAILED = "failed"


class ControlConflict(StrEnum):
    STALE_VERSION = "stale_version"
    BUSY = "busy"
    EXTERNAL_BUSY = "external_busy"
    STALE_RUN = "stale_run"
    CLOSE_UNCONFIRMED = "close_unconfirmed"


class SupervisorConflict(RuntimeError):
    def __init__(self, code: ControlConflict) -> None:
        super().__init__(code.value)
        self.code = code


class StopResult(StrEnum):
    REQUESTED = "requested"
    ALREADY_STOPPING = "already_stopping"
    ALREADY_CLOSED = "already_closed"


class RunFailure(StrEnum):
    PERMISSION = "permission"
    PROTOCOL = "protocol"
    CONNECTION = "connection"
    STORAGE = "storage"
    STREAM_CLOSE = "stream_close"
    LOCK = "lock"
    EXECUTION = "execution"


@dataclass(frozen=True, slots=True)
class RunSnapshot:
    run_id: str
    mode: ExecutionMode
    session_id: str | None
    started_at: datetime | None
    ended_at: datetime | None
    duration_ms: int | None
    telemetry_inserted: int | None
    interruptions: int | None
    resumed: int | None
    retry_in_ms: int | None
    validation_status: ValidationStatus | None
    closure: ClosureStatus
    failure: RunFailure | None
    stream_close_failed: bool


@dataclass(frozen=True, slots=True)
class SupervisorSnapshot:
    control_version: str
    state: CollectorState
    stream_state: StreamState
    # Desconocido sin reservar: un conflicto real se informa en start().
    external_busy: bool | None
    run: RunSnapshot | None


@dataclass(slots=True)
class _Run:
    run_id: str
    mode: ExecutionMode
    stop: Event
    progress: CollectorProgress | None = None
    finished_at: float | None = None
    failure: RunFailure | None = None

    @property
    def closure(self) -> ClosureStatus:
        if self.progress is None:
            return ClosureStatus.NOT_CREATED
        if self.finished_at is not None and self.progress.closure is ClosureStatus.OPEN:
            return ClosureStatus.UNCONFIRMED
        return self.progress.closure


class CollectorSupervisor:
    def __init__(self, *, transport: Transport | None = None) -> None:
        self._transport = transport
        self._mutex = Lock()
        self._control_version = uuid4().hex
        self._thread: Thread | None = None
        self._run: _Run | None = None

    def _active(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def status(self) -> SupervisorSnapshot:
        with self._mutex:
            return self._snapshot()

    def start(self, mode: ExecutionMode | str | None, *, expected_control_version: str) -> SupervisorSnapshot:
        config = resolve_config(mode)
        with self._mutex:
            if expected_control_version != self._control_version:
                raise SupervisorConflict(ControlConflict.STALE_VERSION)
            if self._active():
                raise SupervisorConflict(ControlConflict.BUSY)

            # La reserva por directorio precede al hilo y a toda apertura SQLite.
            with ExitStack() as reservation:
                try:
                    reservation.enter_context(collection_lock(config))
                except CollectorBusyError as exc:
                    raise SupervisorConflict(ControlConflict.EXTERNAL_BUSY) from exc
                run = _Run(uuid4().hex, config.mode, Event())
                next_version = uuid4().hex
                owned_lock = reservation.pop_all()
                try:
                    thread = Thread(
                        target=self._collect, args=(run, config, owned_lock),
                        name="crono-collector", daemon=False,
                    )
                    thread.start()
                except BaseException:
                    owned_lock.close()
                    raise
            self._run = run
            self._thread = thread
            self._control_version = next_version
            return self._snapshot()

    def request_stop(self, run_id: str) -> StopResult:
        with self._mutex:
            run = self._require_run(run_id)
            if not self._active():
                if run.closure is ClosureStatus.CONFIRMED or (
                    run.closure is ClosureStatus.NOT_CREATED and run.failure is None
                ):
                    return StopResult.ALREADY_CLOSED
                raise SupervisorConflict(ControlConflict.CLOSE_UNCONFIRMED)
            if self._is_stopping(run):
                return StopResult.ALREADY_STOPPING
            run.stop.set()
            return StopResult.REQUESTED

    def wait(self, run_id: str, timeout: float | None = None) -> bool:
        """Espera al hilo indicado sin ocupar el mutex ni detenerlo por la fuerza."""
        with self._mutex:
            self._require_run(run_id)
            thread = self._thread
        assert thread is not None
        thread.join(timeout)
        return not thread.is_alive()

    def _require_run(self, run_id: str) -> _Run:
        if self._run is None or self._run.run_id != run_id:
            raise SupervisorConflict(ControlConflict.STALE_RUN)
        return self._run

    def _collect(self, run: _Run, config: RunConfig, owned_lock: ExitStack) -> None:
        # El hilo no toca SQLite si start() no completó la publicación del run.
        with self._mutex:
            if self._run is not run:
                return

        def observe(progress: CollectorProgress) -> None:
            with self._mutex:
                run.progress = progress

        failure = RunFailure.EXECUTION
        try:
            with owned_lock:
                summary = run_collector(
                    config, transport=self._transport, stop_event=run.stop,
                    observer=observe, output=lambda _: None,
                )
            failure = {
                "stopped": None,
                "permission": RunFailure.PERMISSION,
                "protocol": RunFailure.PROTOCOL,
            }.get(summary.stopped_reason, RunFailure.EXECUTION)
        except StorageError:
            failure = RunFailure.STORAGE
        except CollectorLockError:
            failure = RunFailure.LOCK
        except StreamCloseError:
            reason = run.progress.stream_failure_reason if run.progress is not None else None
            failure = {
                "permission": RunFailure.PERMISSION,
                "protocol": RunFailure.PROTOCOL,
                "connection": RunFailure.CONNECTION,
            }.get(reason, RunFailure.STREAM_CLOSE)
        except Exception:
            failure = RunFailure.EXECUTION
        finally:
            with self._mutex:
                run.failure = failure
                run.finished_at = monotonic()

    @staticmethod
    def _is_stopping(run: _Run) -> bool:
        progress = run.progress
        return run.stop.is_set() or run.finished_at is not None or (
            progress is not None and (
                progress.stream_state is StreamState.CLOSING
                or progress.closure in (ClosureStatus.CONFIRMED, ClosureStatus.UNCONFIRMED)
            )
        )

    def _snapshot(self) -> SupervisorSnapshot:
        run = self._run
        active = self._active()
        if run is None:
            return SupervisorSnapshot(self._control_version, CollectorState.IDLE,
                                      StreamState.DISCONNECTED, None, None)
        progress = run.progress
        stream = progress.stream_state if progress else StreamState.DISCONNECTED
        if active:
            if self._is_stopping(run):
                state = CollectorState.STOPPING
                if stream not in (StreamState.DISCONNECTED, StreamState.FAILED):
                    stream = StreamState.CLOSING
            else:
                state = CollectorState.RUNNING if progress and progress.session_id else CollectorState.STARTING
        else:
            state = CollectorState.FAILED if run.failure else CollectorState.IDLE

        now = monotonic()
        session_id = progress.session_id if progress else None
        duration_ms = None
        if progress and progress.started_monotonic is not None:
            end = progress.ended_monotonic or run.finished_at or now
            duration_ms = max(0, int((end - progress.started_monotonic) * 1000))
        retry_in_ms = None
        if stream is StreamState.RECONNECTING and progress and progress.retry_at_monotonic is not None:
            retry_in_ms = max(0, int((progress.retry_at_monotonic - now) * 1000))
        snapshot = RunSnapshot(
            run_id=run.run_id, mode=run.mode, session_id=session_id,
            started_at=progress.started_at if progress else None,
            ended_at=progress.ended_at if progress else None,
            duration_ms=duration_ms,
            telemetry_inserted=progress.telemetry_inserted if progress and session_id else None,
            interruptions=progress.interruptions if progress and session_id else None,
            resumed=progress.resumed if progress and session_id else None,
            retry_in_ms=retry_in_ms,
            validation_status=ValidationStatus.PENDIENTE if session_id else None,
            closure=run.closure, failure=None if active else run.failure,
            stream_close_failed=progress.stream_close_failed if progress else False,
        )
        return SupervisorSnapshot(self._control_version, state, stream, None, snapshot)
