"""Proyección acotada y de solo lectura del historial de CRONO."""

import sqlite3
from contextlib import closing
from dataclasses import dataclass
from time import monotonic

from crono.config import ExecutionMode, resolve_config
from crono.session import ValidationStatus
from storage.database import StorageError, StorageIdentityError, TelemetryStore, _validate_canonical_path

DEFAULT_LIMIT = 20
MAX_LIMIT = 50
_QUERY_TIMEOUT = 2.0
_STOP_REASONS = frozenset({"stopped", "interrupted", "permission", "protocol", "connection", "storage", "error"})


@dataclass(frozen=True, slots=True)
class HistorySession:
    session_id: str
    started_at: int
    ended_at: int | None
    validation_status: ValidationStatus
    telemetry_inserted: int
    interruptions: int
    resumed: int
    stopped_reason: str | None
    stream_close_failed: bool


_RECENT = """
    WITH recent AS MATERIALIZED (
        SELECT id, mode, source, started_at, ended_at, validation_status FROM sessions
        ORDER BY started_at DESC, id DESC LIMIT ?
    )
    SELECT recent.*,
        (SELECT COUNT(*) FROM telemetry WHERE session_id = recent.id),
        (SELECT COUNT(*) FROM collection_events WHERE session_id = recent.id AND event_type = 'stream_interrupted'),
        (SELECT COUNT(*) FROM collection_events WHERE session_id = recent.id AND event_type = 'stream_resumed'),
        (SELECT json_extract(details, '$.stopped_reason') FROM collection_events
            WHERE session_id = recent.id AND event_type = 'session_summary' ORDER BY timestamp DESC, id DESC LIMIT 1),
        (SELECT json_type(details, '$.stream_close_failed') FROM collection_events
            WHERE session_id = recent.id AND event_type = 'session_summary' ORDER BY timestamp DESC, id DESC LIMIT 1)
    FROM recent ORDER BY started_at DESC, id DESC
"""


def read_history(mode: ExecutionMode | str, limit: int = DEFAULT_LIMIT) -> tuple[HistorySession, ...] | None:
    """None indica que no hay archivo; una tupla vacía acredita una lectura válida."""
    if type(limit) is not int or not 1 <= limit <= MAX_LIMIT:
        raise ValueError("Límite de historial inválido.")
    config = resolve_config(mode)
    path = config.storage_path
    try:
        _validate_canonical_path(config)
        try:
            path.stat()
        except FileNotFoundError:
            return None
        with closing(sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True, timeout=0.5)) as connection:
            connection.row_factory = sqlite3.Row
            deadline = monotonic() + _QUERY_TIMEOUT
            connection.set_progress_handler(lambda: int(monotonic() >= deadline), 1000)
            connection.execute("PRAGMA query_only = ON")
            # Validación y agregados observan el mismo snapshot, incluso con WAL activo.
            connection.execute("BEGIN")
            TelemetryStore._verify_identity_and_schema(connection, config)
            result = []
            for row in connection.execute(_RECENT, (limit,)):
                identifier, stored_mode, source, started, ended, validation, total, cuts, resumed, reason, close = row
                if stored_mode != config.mode.value or source != config.source.database_url:
                    raise StorageIdentityError("La sesión no corresponde a la identidad de la base.")
                result.append(HistorySession(
                    identifier, started, ended, ValidationStatus(validation), total, cuts, resumed,
                    reason if isinstance(reason, str) and reason in _STOP_REASONS else None, close == "true",
                ))
            return tuple(result)
    except (OSError, sqlite3.Error, ValueError) as exc:
        raise StorageError("No se pudo consultar el historial de CRONO.") from exc
