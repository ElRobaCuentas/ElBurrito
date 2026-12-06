"""Persistencia SQLite de CRONO con aislamiento por entorno."""

from __future__ import annotations

import json
import math
import os
import sqlite3
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Final

from crono.config import (
    ExecutionMode,
    RunConfig,
    storage_path_for,
)
from crono.session import CollectionSession, ValidationStatus

APPLICATION_ID: Final[int] = 0x43524F4E
SCHEMA_VERSION: Final[int] = 2
SCHEMA_NAME: Final[str] = "crono"
BUSY_TIMEOUT_MS: Final[int] = 5000
SQLITE_MAX_INT: Final[int] = 2**63 - 1

_EPOCH: Final[datetime] = datetime(1970, 1, 1, tzinfo=timezone.utc)


class StorageError(Exception):
    """Error de almacenamiento persistente."""


class StorageConfigurationError(StorageError):
    """Configuración de almacenamiento ausente o inválida."""


class StorageIdentityError(StorageError):
    """La identidad de la base no coincide con el entorno solicitado."""


class StorageSchemaError(StorageError):
    """Esquema desconocido, incompleto o con versión no soportada."""


class StorageIntegrityError(StorageError):
    """Violación de integridad detectada durante una operación."""


class StorageTransactionError(StorageError):
    """Transacción pública anidada o inválida."""


class StorageCloseError(StorageError):
    """Fallo al cerrar el almacenamiento."""


class SessionStorageError(StorageError):
    """Sesión ausente, cerrada o inválida para la operación."""


class TelemetryValidationError(StorageError):
    """Observación de telemetría inválida."""


class EventValidationError(StorageError):
    """Evento de recopilación inválido."""


@dataclass(frozen=True, slots=True)
class SessionRecord:
    id: str
    mode: ExecutionMode
    source: str
    started_at: int
    ended_at: int | None
    validation_status: ValidationStatus
    notes: str | None


@dataclass(frozen=True, slots=True)
class TelemetryRecord:
    id: int
    session_id: str
    bus_id: str
    latitude: float
    longitude: float
    speed: float | None
    heading: float | None
    published_at: int
    received_at: int
    is_active: bool


@dataclass(frozen=True, slots=True)
class CollectionEventRecord:
    id: int
    session_id: str
    event_type: str
    timestamp: int
    details: Any | None


@dataclass(frozen=True, slots=True)
class CloseResult:
    """Resultado verificable del cierre de una conexión SQLite."""

    already_closed: bool = False
    rolled_back: bool = False
    checkpoint_attempted: bool = False
    checkpoint_busy: bool = False
    wal_log_frames: int = -1
    wal_checkpointed_frames: int = -1
    connection_closed: bool = True
    errors: tuple[str, ...] = ()

    @property
    def ok(self) -> bool:
        return self.connection_closed and not self.errors

    @property
    def checkpoint_complete(self) -> bool:
        if not self.checkpoint_attempted or self.checkpoint_busy:
            return False
        if self.wal_log_frames < 0 or self.wal_checkpointed_frames < 0:
            return False
        return self.wal_log_frames == self.wal_checkpointed_frames


_SCHEMA_STATEMENTS: Final[tuple[str, ...]] = (
    """
    CREATE TABLE store_metadata (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
    ) STRICT
    """,
    """
    CREATE TABLE sessions (
        id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
        mode TEXT NOT NULL CHECK (mode IN ('operativo', 'experimental')),
        source TEXT NOT NULL CHECK (length(source) > 0),
        started_at INTEGER NOT NULL CHECK (started_at > 0),
        ended_at INTEGER,
        validation_status TEXT NOT NULL DEFAULT 'pendiente'
            CHECK (validation_status IN ('pendiente', 'aceptada', 'excluida')),
        notes TEXT,
        CHECK (ended_at IS NULL OR ended_at >= started_at)
    ) STRICT
    """,
    """
    CREATE TABLE telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL
            REFERENCES sessions(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
        bus_id TEXT NOT NULL CHECK (length(bus_id) > 0),
        latitude REAL NOT NULL CHECK (latitude >= -90.0 AND latitude <= 90.0),
        longitude REAL NOT NULL
            CHECK (longitude >= -180.0 AND longitude <= 180.0),
        speed REAL CHECK (
            speed IS NULL OR (speed >= 0.0 AND speed < 9e999)
        ),
        heading REAL CHECK (
            heading IS NULL OR (heading >= 0.0 AND heading <= 360.0)
        ),
        published_at INTEGER NOT NULL CHECK (published_at > 0),
        received_at INTEGER NOT NULL CHECK (received_at > 0),
        is_active INTEGER NOT NULL CHECK (is_active IN (0, 1))
    ) STRICT
    """,
    """
    CREATE TABLE collection_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL
            REFERENCES sessions(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
        event_type TEXT NOT NULL CHECK (length(event_type) > 0),
        timestamp INTEGER NOT NULL CHECK (timestamp > 0),
        details TEXT CHECK (details IS NULL OR json_valid(details))
    ) STRICT
    """,
    """
    CREATE TRIGGER sessions_identity_insert
    BEFORE INSERT ON sessions
    FOR EACH ROW
    WHEN NEW.mode IS NOT (
        SELECT value FROM store_metadata WHERE key = 'mode'
    ) OR NEW.source IS NOT (
        SELECT value FROM store_metadata WHERE key = 'source_url'
    )
    BEGIN
        SELECT RAISE(ABORT, 'La identidad de la sesión no coincide con la base');
    END
    """,
    """
    CREATE TRIGGER sessions_identity_update
    BEFORE UPDATE OF mode, source ON sessions
    FOR EACH ROW
    BEGIN
        SELECT RAISE(ABORT, 'El modo y la fuente de la sesión son inmutables');
    END
    """,
    """
    CREATE TRIGGER telemetry_reject_closed_session
    BEFORE INSERT ON telemetry
    FOR EACH ROW
    WHEN (
        SELECT ended_at FROM sessions WHERE id = NEW.session_id
    ) IS NOT NULL
    BEGIN
        SELECT RAISE(ABORT, 'La sesión está cerrada');
    END
    """,
    """
    CREATE UNIQUE INDEX ux_telemetry_publication ON telemetry (
        session_id,
        bus_id,
        latitude,
        longitude,
        quote(speed),
        quote(heading),
        published_at,
        is_active
    )
    """,
    """
    CREATE INDEX ix_telemetry_session_bus_published
    ON telemetry (session_id, bus_id, published_at)
    """,
    """
    CREATE INDEX ix_telemetry_bus_published
    ON telemetry (bus_id, published_at)
    """,
    """
    CREATE INDEX ix_collection_events_session_timestamp
    ON collection_events (session_id, timestamp)
    """,
)

def _normalize_schema_row(
    row: tuple[Any, ...],
) -> tuple[str, str, str, str | None]:
    sql = row[3]
    return (
        str(row[0]),
        str(row[1]),
        str(row[2]),
        None if sql is None else str(sql).strip(),
    )


@lru_cache(maxsize=1)
def _canonical_schema() -> tuple[tuple[str, str, str, str | None], ...]:
    """Construye el esquema canónico en memoria y devuelve sus objetos."""
    connection = sqlite3.connect(":memory:")
    try:
        for statement in _SCHEMA_STATEMENTS:
            connection.execute(statement)
        rows = connection.execute(
            "SELECT type, name, tbl_name, sql FROM sqlite_master"
        ).fetchall()
    finally:
        connection.close()
    return tuple(sorted(_normalize_schema_row(tuple(row)) for row in rows))


def _schema_rows(
    connection: sqlite3.Connection,
) -> tuple[tuple[str, str, str, str | None], ...]:
    rows = connection.execute(
        "SELECT type, name, tbl_name, sql FROM sqlite_master"
    ).fetchall()
    return tuple(sorted(_normalize_schema_row(tuple(row)) for row in rows))


def _expected_metadata(config: RunConfig) -> dict[str, str]:
    return {
        "schema_name": SCHEMA_NAME,
        "schema_version": str(SCHEMA_VERSION),
        "mode": config.mode.value,
        "classification": config.classification.value,
        "source_kind": config.source.kind.value,
        "source_url": config.source.database_url,
        "source_namespace": config.source.namespace,
    }


def _is_link(path: Path) -> bool:
    if path.is_symlink():
        return True
    is_junction = getattr(path, "is_junction", None)
    return bool(is_junction and is_junction())


def _samefile(first: Path, second: Path) -> bool:
    try:
        return os.path.samefile(first, second)
    except (OSError, ValueError):
        return False


def _remove_sqlite_files(path: Path) -> None:
    for candidate in (
        path,
        Path(f"{path}-wal"),
        Path(f"{path}-shm"),
        Path(f"{path}-journal"),
    ):
        try:
            candidate.unlink()
        except FileNotFoundError:
            pass
        except OSError:
            pass


def _validate_canonical_path(config: RunConfig) -> None:
    expected = storage_path_for(config.mode)
    if config.storage_path != expected:
        raise StorageConfigurationError(
            f"El almacenamiento de {config.mode.value} debe ser {expected}; "
            f"se recibió {config.storage_path}."
        )

    path = config.storage_path
    if _is_link(path):
        raise StorageIdentityError(
            "El archivo de almacenamiento no puede ser un enlace simbólico ni "
            "una unión del sistema de archivos."
        )
    if path.exists() and not path.is_file():
        raise StorageSchemaError(
            f"La ruta de almacenamiento no es un archivo regular: {path}."
        )

    other_mode = (
        ExecutionMode.EXPERIMENTAL
        if config.mode is ExecutionMode.OPERATIVO
        else ExecutionMode.OPERATIVO
    )
    other = storage_path_for(other_mode)
    if path.exists() and other.exists() and _samefile(path, other):
        raise StorageIdentityError(
            "Los destinos operativo y experimental comparten el mismo archivo "
            "físico."
        )


def _create_exclusive(path: Path) -> bool:
    try:
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
    except FileExistsError:
        return False
    os.close(descriptor)
    return True


def _require_text(value: object, name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise StorageError(f"{name} debe ser una cadena no vacía.")
    return value


def _require_positive_int(value: object, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise StorageError(f"{name} debe ser un entero Unix en milisegundos.")
    if value <= 0:
        raise StorageError(f"{name} debe ser mayor que cero.")
    if value > SQLITE_MAX_INT:
        raise StorageError(
            f"{name} excede el rango entero con signo de SQLite."
        )
    return value


def _require_finite_number(value: object, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise StorageError(f"{name} debe ser un número.")
    try:
        number = float(value)
    except (OverflowError, ValueError, TypeError) as exc:
        raise StorageError(
            f"{name} no se puede convertir a un número finito."
        ) from exc
    if not math.isfinite(number):
        raise StorageError(f"{name} debe ser un número finito.")
    return number


def _require_bool(value: object, name: str) -> bool:
    if not isinstance(value, bool):
        raise StorageError(f"{name} debe ser un booleano.")
    return value


def _datetime_to_unix_ms(value: datetime, name: str) -> int:
    if not isinstance(value, datetime):
        raise StorageError(f"{name} debe ser un datetime.")
    if value.tzinfo is None or value.utcoffset() is None:
        raise StorageError(f"{name} debe incluir zona horaria.")
    delta = value.astimezone(timezone.utc) - _EPOCH
    milliseconds = (
        (delta.days * 86400 + delta.seconds) * 1000
        + delta.microseconds // 1000
    )
    if milliseconds <= 0:
        raise StorageError(f"{name} debe ser posterior a la época Unix.")
    if milliseconds > SQLITE_MAX_INT:
        raise StorageError(
            f"{name} excede el rango entero con signo de SQLite."
        )
    return milliseconds


def _coerce_timestamp(value: object, name: str) -> int:
    if isinstance(value, datetime):
        return _datetime_to_unix_ms(value, name)
    return _require_positive_int(value, name)


def _serialize_details(details: object) -> str | None:
    if details is None:
        return None
    if not isinstance(details, Mapping):
        raise EventValidationError("details debe ser un objeto o None.")
    try:
        payload = dict(details)
    except (TypeError, ValueError) as exc:
        raise EventValidationError("details no se pudo convertir a objeto.") from exc
    if not all(isinstance(key, str) for key in payload):
        raise EventValidationError("Las claves de details deben ser cadenas.")
    try:
        return json.dumps(
            payload,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        )
    except (TypeError, ValueError) as exc:
        raise EventValidationError(
            "details debe ser serializable como JSON finito."
        ) from exc


def _is_unique_violation(error: sqlite3.IntegrityError) -> bool:
    name = getattr(error, "sqlite_errorname", "")
    if name in {"SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"}:
        return True
    return "UNIQUE constraint failed" in str(error)


_PUBLICATION_MATCH_SQL: Final[str] = """
    SELECT 1
    FROM telemetry
    WHERE session_id = ?
      AND bus_id = ?
      AND latitude = ?
      AND longitude = ?
      AND quote(speed) = quote(?)
      AND quote(heading) = quote(?)
      AND published_at = ?
      AND is_active = ?
"""


def _row_to_session(row: sqlite3.Row) -> SessionRecord:
    try:
        mode = ExecutionMode(row["mode"])
        status = ValidationStatus(row["validation_status"])
    except ValueError as exc:
        raise StorageIntegrityError(
            "La sesión almacenada contiene valores desconocidos."
        ) from exc
    return SessionRecord(
        id=row["id"],
        mode=mode,
        source=row["source"],
        started_at=row["started_at"],
        ended_at=row["ended_at"],
        validation_status=status,
        notes=row["notes"],
    )


def _row_to_telemetry(row: sqlite3.Row) -> TelemetryRecord:
    return TelemetryRecord(
        id=row["id"],
        session_id=row["session_id"],
        bus_id=row["bus_id"],
        latitude=row["latitude"],
        longitude=row["longitude"],
        speed=row["speed"],
        heading=row["heading"],
        published_at=row["published_at"],
        received_at=row["received_at"],
        is_active=bool(row["is_active"]),
    )


def _row_to_event(row: sqlite3.Row) -> CollectionEventRecord:
    raw_details = row["details"]
    if raw_details is None:
        details: Any | None = None
    else:
        try:
            details = json.loads(raw_details)
        except (TypeError, ValueError) as exc:
            raise StorageIntegrityError(
                "El evento almacenado contiene details inválidos."
            ) from exc
    return CollectionEventRecord(
        id=row["id"],
        session_id=row["session_id"],
        event_type=row["event_type"],
        timestamp=row["timestamp"],
        details=details,
    )


class TelemetryStore:
    """Acceso validado a una base SQLite de CRONO."""

    def __init__(self, config: RunConfig) -> None:
        self._config = config
        self._connection: sqlite3.Connection | None = None
        self.last_close_result: CloseResult | None = None

    @property
    def path(self) -> Path:
        return self._config.storage_path

    def __enter__(self) -> TelemetryStore:
        return self

    def __exit__(self, exc_type: object, exc: object, traceback: object) -> None:
        try:
            self.close()
        except StorageCloseError as close_error:
            if exc is not None:
                add_note = getattr(exc, "add_note", None)
                if callable(add_note):
                    add_note(
                        "Además falló el cierre del almacenamiento: "
                        f"{close_error}"
                    )
                return
            raise

    def _require_connection(self) -> sqlite3.Connection:
        if self._connection is None:
            raise StorageError("El almacenamiento está cerrado.")
        return self._connection

    def _close_ignoring_errors(self) -> None:
        try:
            self.close()
        except StorageCloseError:
            pass

    def _open(self) -> None:
        path = self._config.storage_path
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            _validate_canonical_path(self._config)
            created = _create_exclusive(path)
        except StorageError:
            raise
        except OSError as exc:
            raise StorageError(
                f"No se pudo preparar el almacenamiento en {path}."
            ) from exc

        try:
            connection = sqlite3.connect(
                str(path),
                isolation_level=None,
                timeout=BUSY_TIMEOUT_MS / 1000,
            )
            connection.row_factory = sqlite3.Row
            self._connection = connection
            self._configure_connection()
            if created:
                self._enable_durability()
                self._initialize_new()
            else:
                self._verify_existing()
                self._enable_durability()
            self._verify_durability()
        except StorageError:
            self._close_ignoring_errors()
            if created:
                _remove_sqlite_files(path)
            raise
        except sqlite3.Error as exc:
            self._close_ignoring_errors()
            if created:
                _remove_sqlite_files(path)
            raise StorageError(
                f"No se pudo abrir el almacenamiento en {path}."
            ) from exc
        except OSError as exc:
            self._close_ignoring_errors()
            if created:
                _remove_sqlite_files(path)
            raise StorageError(
                f"No se pudo abrir el almacenamiento en {path}."
            ) from exc

    def _configure_connection(self) -> None:
        connection = self._require_connection()
        connection.execute("PRAGMA foreign_keys = ON")
        enabled = connection.execute("PRAGMA foreign_keys").fetchone()[0]
        if enabled != 1:
            raise StorageError("No se pudo activar la integridad referencial.")
        connection.execute(f"PRAGMA busy_timeout = {BUSY_TIMEOUT_MS}")

    def _enable_durability(self) -> None:
        connection = self._require_connection()
        journal = connection.execute("PRAGMA journal_mode = WAL").fetchone()[0]
        if str(journal).lower() != "wal":
            raise StorageError("No se pudo activar el modo WAL.")
        connection.execute("PRAGMA synchronous = FULL")

    def _verify_durability(self) -> None:
        connection = self._require_connection()
        journal = connection.execute("PRAGMA journal_mode").fetchone()[0]
        if str(journal).lower() != "wal":
            raise StorageError("El modo WAL no está activo.")
        synchronous = connection.execute("PRAGMA synchronous").fetchone()[0]
        if synchronous != 2:
            raise StorageError("synchronous=FULL no está activo.")
        foreign_keys = connection.execute("PRAGMA foreign_keys").fetchone()[0]
        if foreign_keys != 1:
            raise StorageError("Las claves foráneas no están activas.")
        busy_timeout = connection.execute("PRAGMA busy_timeout").fetchone()[0]
        if busy_timeout != BUSY_TIMEOUT_MS:
            raise StorageError("busy_timeout no se aplicó correctamente.")

    def _initialize_new(self) -> None:
        connection = self._require_connection()
        with self._transaction():
            for statement in _SCHEMA_STATEMENTS:
                connection.execute(statement)
            connection.executemany(
                "INSERT INTO store_metadata (key, value) VALUES (?, ?)",
                sorted(_expected_metadata(self._config).items()),
            )
            connection.execute(f"PRAGMA application_id = {APPLICATION_ID}")
            connection.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        self._verify_existing()

    def _table_exists(self, name: str) -> bool:
        connection = self._require_connection()
        row = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            (name,),
        ).fetchone()
        return row is not None

    def _read_metadata(self) -> dict[str, str]:
        connection = self._require_connection()
        try:
            rows = connection.execute(
                "SELECT key, value FROM store_metadata"
            ).fetchall()
        except sqlite3.DatabaseError as exc:
            raise StorageSchemaError(
                "La tabla de metadatos de identidad es inválida."
            ) from exc
        return {row["key"]: row["value"] for row in rows}

    def _verify_existing(self) -> None:
        connection = self._require_connection()
        try:
            application_id = connection.execute(
                "PRAGMA application_id"
            ).fetchone()[0]
            user_version = connection.execute("PRAGMA user_version").fetchone()[0]
        except sqlite3.DatabaseError as exc:
            raise StorageSchemaError(
                "El archivo existente no es una base SQLite válida."
            ) from exc

        if application_id != APPLICATION_ID:
            raise StorageSchemaError(
                "El archivo existente no pertenece a CRONO."
            )
        if user_version != SCHEMA_VERSION:
            raise StorageSchemaError(
                f"Versión de esquema no soportada: {user_version}."
            )
        if not self._table_exists("store_metadata"):
            raise StorageSchemaError(
                "La base existente no contiene metadatos de identidad."
            )

        metadata = self._read_metadata()
        expected = _expected_metadata(self._config)
        if (
            metadata.get("schema_name") != expected["schema_name"]
            or metadata.get("schema_version") != expected["schema_version"]
        ):
            raise StorageSchemaError(
                "El esquema identificado no coincide con CRONO."
            )
        for key in (
            "mode",
            "classification",
            "source_kind",
            "source_url",
            "source_namespace",
        ):
            if metadata.get(key) != expected[key]:
                raise StorageIdentityError(
                    f"La identidad almacenada no corresponde al modo "
                    f"{self._config.mode.value}: {key}."
                )

        self._verify_required_schema()
        violations = connection.execute("PRAGMA foreign_key_check").fetchall()
        if violations:
            raise StorageIntegrityError(
                "La base existente contiene violaciones de integridad "
                "referencial."
            )

    def _verify_required_schema(self) -> None:
        connection = self._require_connection()
        expected = _canonical_schema()
        actual = _schema_rows(connection)
        if actual == expected:
            return

        expected_map = {(row[0], row[1]): row for row in expected}
        actual_map = {(row[0], row[1]): row for row in actual}
        missing = sorted(set(expected_map) - set(actual_map))
        extra = sorted(set(actual_map) - set(expected_map))
        changed = sorted(
            key
            for key in set(expected_map) & set(actual_map)
            if expected_map[key] != actual_map[key]
        )
        parts: list[str] = []
        if missing:
            parts.append(
                "faltan "
                + ", ".join(f"{kind}:{name}" for kind, name in missing)
            )
        if extra:
            parts.append(
                "sobran "
                + ", ".join(f"{kind}:{name}" for kind, name in extra)
            )
        if changed:
            parts.append(
                "difieren "
                + ", ".join(f"{kind}:{name}" for kind, name in changed)
            )
        raise StorageSchemaError(
            "El esquema no coincide con la definición canónica de CRONO ("
            + "; ".join(parts)
            + ")."
        )

    @contextmanager
    def _transaction(self) -> Iterator[None]:
        connection = self._require_connection()
        if connection.in_transaction:
            yield
            return

        connection.execute("BEGIN IMMEDIATE")
        try:
            yield
        except BaseException:
            if connection.in_transaction:
                connection.execute("ROLLBACK")
            raise
        else:
            try:
                connection.execute("COMMIT")
            except BaseException:
                if connection.in_transaction:
                    connection.execute("ROLLBACK")
                raise

    @contextmanager
    def transaction(self) -> Iterator[None]:
        """Agrupa operaciones en una transacción explícita.

        No se permite anidar transacciones públicas. Las operaciones internas
        del almacenamiento participan de la transacción externa.
        """
        connection = self._require_connection()
        if connection.in_transaction:
            raise StorageTransactionError(
                "No se permite anidar transacciones públicas."
            )
        with self._transaction():
            yield

    def close(self) -> CloseResult:
        """Cierra la conexión y devuelve un resultado verificable.

        Un checkpoint incompleto por lectores concurrentes se informa como
        ``checkpoint_busy``; no implica pérdida de datos confirmados. Los
        errores de SQLite se informan en ``errors`` y se elevan como
        ``StorageCloseError`` después de intentar cerrar la conexión.
        Si falla el cierre de la conexión, se conserva para poder reintentarlo.
        """
        connection = self._connection
        if connection is None:
            result = CloseResult(already_closed=True)
            self.last_close_result = result
            return result
        rolled_back = False
        checkpoint_attempted = False
        checkpoint_busy = False
        wal_log_frames = -1
        wal_checkpointed_frames = -1
        connection_closed = False
        errors: list[str] = []

        try:
            try:
                in_transaction = bool(connection.in_transaction)
            except sqlite3.Error as exc:
                errors.append(f"estado: {exc}")
                in_transaction = False

            if in_transaction:
                try:
                    connection.execute("ROLLBACK")
                    rolled_back = True
                    in_transaction = False
                except sqlite3.Error as exc:
                    errors.append(f"rollback: {exc}")

            if not in_transaction:
                checkpoint_attempted = True
                try:
                    row = connection.execute(
                        "PRAGMA wal_checkpoint(TRUNCATE)"
                    ).fetchone()
                except sqlite3.Error as exc:
                    errors.append(f"checkpoint: {exc}")
                else:
                    if row is None:
                        errors.append("checkpoint: sin resultado")
                    else:
                        try:
                            busy = int(row[0])
                            log_frames = int(row[1])
                            checkpointed = int(row[2])
                        except (TypeError, ValueError) as exc:
                            errors.append(
                                f"checkpoint: resultado inválido: {exc}"
                            )
                        else:
                            checkpoint_busy = busy != 0
                            wal_log_frames = log_frames
                            wal_checkpointed_frames = checkpointed
        finally:
            try:
                connection.close()
            except sqlite3.Error as exc:
                errors.append(f"close: {exc}")
            else:
                self._connection = None
                connection_closed = True

        result = CloseResult(
            already_closed=False,
            rolled_back=rolled_back,
            checkpoint_attempted=checkpoint_attempted,
            checkpoint_busy=checkpoint_busy,
            wal_log_frames=wal_log_frames,
            wal_checkpointed_frames=wal_checkpointed_frames,
            connection_closed=connection_closed,
            errors=tuple(errors),
        )
        self.last_close_result = result
        if errors:
            raise StorageCloseError("; ".join(errors))
        return result

    def create_session(
        self,
        session: CollectionSession,
        *,
        notes: str | None = None,
    ) -> None:
        connection = self._require_connection()
        if not isinstance(session, CollectionSession):
            raise SessionStorageError("La sesión no es un contrato válido.")
        if session.mode is not self._config.mode:
            raise SessionStorageError(
                "La sesión no corresponde al modo de la base."
            )
        if session.source != self._config.source:
            raise SessionStorageError(
                "La sesión no corresponde a la fuente de la base."
            )
        if session.classification is not self._config.classification:
            raise SessionStorageError(
                "La clasificación de la sesión no corresponde a la base."
            )
        if session.validation_status is not ValidationStatus.PENDIENTE:
            raise SessionStorageError(
                "Una sesión nueva debe iniciar en estado pendiente."
            )
        if notes is not None and not isinstance(notes, str):
            raise SessionStorageError("notes debe ser texto o None.")

        try:
            started_at = _datetime_to_unix_ms(session.started_at, "started_at")
        except StorageError as exc:
            raise SessionStorageError(str(exc)) from exc
        with self._transaction():
            try:
                connection.execute(
                    """
                    INSERT INTO sessions (
                        id, mode, source, started_at, validation_status, notes
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        session.session_id,
                        session.mode.value,
                        self._config.source.database_url,
                        started_at,
                        session.validation_status.value,
                        notes,
                    ),
                )
            except sqlite3.IntegrityError as exc:
                raise SessionStorageError(
                    "No se pudo crear la sesión; el identificador ya existe o "
                    "la identidad no coincide con la base."
                ) from exc

    def get_session(self, session_id: str) -> SessionRecord:
        connection = self._require_connection()
        identifier = _require_text(session_id, "session_id")
        row = connection.execute(
            """
            SELECT id, mode, source, started_at, ended_at, validation_status,
                   notes
            FROM sessions
            WHERE id = ?
            """,
            (identifier,),
        ).fetchone()
        if row is None:
            raise SessionStorageError(f"La sesión {identifier!r} no existe.")
        return _row_to_session(row)

    def list_open_sessions(self) -> list[SessionRecord]:
        connection = self._require_connection()
        rows = connection.execute(
            """
            SELECT id, mode, source, started_at, ended_at, validation_status,
                   notes
            FROM sessions
            WHERE ended_at IS NULL
            ORDER BY started_at ASC, id ASC
            """
        ).fetchall()
        return [_row_to_session(row) for row in rows]

    def close_session(
        self,
        session_id: str,
        ended_at: int | datetime,
    ) -> None:
        connection = self._require_connection()
        try:
            identifier = _require_text(session_id, "session_id")
            ended = _coerce_timestamp(ended_at, "ended_at")
        except StorageError as exc:
            raise SessionStorageError(str(exc)) from exc

        with self._transaction():
            row = connection.execute(
                "SELECT started_at, ended_at FROM sessions WHERE id = ?",
                (identifier,),
            ).fetchone()
            if row is None:
                raise SessionStorageError(
                    f"La sesión {identifier!r} no existe."
                )
            if row["ended_at"] is not None:
                raise SessionStorageError(
                    f"La sesión {identifier!r} ya está cerrada."
                )
            if ended < row["started_at"]:
                raise SessionStorageError(
                    "El cierre no puede ser anterior al inicio de la sesión."
                )
            connection.execute(
                "UPDATE sessions SET ended_at = ? WHERE id = ?",
                (ended, identifier),
            )

    def record_telemetry(
        self,
        session_id: str,
        bus_id: str,
        latitude: float,
        longitude: float,
        speed: float | None,
        heading: float | None,
        published_at: int,
        received_at: int,
        is_active: bool,
    ) -> bool:
        connection = self._require_connection()
        try:
            identifier = _require_text(session_id, "session_id")
            bus = _require_text(bus_id, "bus_id")
            lat = _require_finite_number(latitude, "latitude")
            lon = _require_finite_number(longitude, "longitude")
            if not -90.0 <= lat <= 90.0:
                raise TelemetryValidationError(
                    "latitude debe estar entre -90 y 90."
                )
            if not -180.0 <= lon <= 180.0:
                raise TelemetryValidationError(
                    "longitude debe estar entre -180 y 180."
                )

            if speed is None:
                normalized_speed: float | None = None
            else:
                normalized_speed = _require_finite_number(speed, "speed")
                if normalized_speed < 0.0:
                    raise TelemetryValidationError(
                        "speed no puede ser negativa."
                    )

            if heading is None:
                normalized_heading: float | None = None
            else:
                normalized_heading = _require_finite_number(heading, "heading")
                if not 0.0 <= normalized_heading <= 360.0:
                    raise TelemetryValidationError(
                        "heading debe estar entre 0 y 360."
                    )

            published = _require_positive_int(published_at, "published_at")
            received = _require_positive_int(received_at, "received_at")
            active = _require_bool(is_active, "is_active")
            active_value = 1 if active else 0
        except StorageError as exc:
            raise TelemetryValidationError(str(exc)) from exc

        with self._transaction():
            session = connection.execute(
                "SELECT ended_at FROM sessions WHERE id = ?",
                (identifier,),
            ).fetchone()
            if session is None:
                raise SessionStorageError(
                    f"La sesión {identifier!r} no existe."
                )
            if session["ended_at"] is not None:
                raise SessionStorageError(
                    f"La sesión {identifier!r} está cerrada."
                )

            identity = (
                identifier,
                bus,
                lat,
                lon,
                normalized_speed,
                normalized_heading,
                published,
                active_value,
            )
            existing = connection.execute(
                _PUBLICATION_MATCH_SQL,
                identity,
            ).fetchone()
            if existing is not None:
                return False

            try:
                connection.execute(
                    """
                    INSERT INTO telemetry (
                        session_id, bus_id, latitude, longitude, speed, heading,
                        published_at, received_at, is_active
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        identifier,
                        bus,
                        lat,
                        lon,
                        normalized_speed,
                        normalized_heading,
                        published,
                        received,
                        active_value,
                    ),
                )
            except sqlite3.IntegrityError as exc:
                if (
                    _is_unique_violation(exc)
                    and connection.execute(
                        _PUBLICATION_MATCH_SQL,
                        identity,
                    ).fetchone()
                    is not None
                ):
                    return False
                raise StorageIntegrityError(
                    "No se pudo almacenar la observación de telemetría."
                ) from exc

        return True

    def list_telemetry(
        self,
        *,
        session_id: str | None = None,
        bus_id: str | None = None,
        limit: int | None = None,
    ) -> list[TelemetryRecord]:
        connection = self._require_connection()
        clauses: list[str] = []
        parameters: list[object] = []

        if session_id is not None:
            clauses.append("session_id = ?")
            parameters.append(_require_text(session_id, "session_id"))
        if bus_id is not None:
            clauses.append("bus_id = ?")
            parameters.append(_require_text(bus_id, "bus_id"))

        statement = (
            "SELECT id, session_id, bus_id, latitude, longitude, speed, "
            "heading, published_at, received_at, is_active FROM telemetry"
        )
        if clauses:
            statement += " WHERE " + " AND ".join(clauses)
        statement += " ORDER BY published_at ASC, id ASC"
        if limit is not None:
            if (
                isinstance(limit, bool)
                or not isinstance(limit, int)
                or limit < 0
                or limit > SQLITE_MAX_INT
            ):
                raise StorageError(
                    "limit debe ser un entero no negativo dentro del rango de "
                    "SQLite."
                )
            statement += " LIMIT ?"
            parameters.append(limit)

        rows = connection.execute(statement, parameters).fetchall()
        return [_row_to_telemetry(row) for row in rows]

    def record_event(
        self,
        session_id: str,
        event_type: str,
        timestamp: int,
        details: Mapping[str, Any] | None = None,
    ) -> int:
        connection = self._require_connection()
        try:
            identifier = _require_text(session_id, "session_id")
            kind = _require_text(event_type, "event_type")
            moment = _require_positive_int(timestamp, "timestamp")
        except StorageError as exc:
            raise EventValidationError(str(exc)) from exc
        payload = _serialize_details(details)

        with self._transaction():
            session = connection.execute(
                "SELECT 1 FROM sessions WHERE id = ?",
                (identifier,),
            ).fetchone()
            if session is None:
                raise SessionStorageError(
                    f"La sesión {identifier!r} no existe."
                )
            cursor = connection.execute(
                """
                INSERT INTO collection_events (
                    session_id, event_type, timestamp, details
                ) VALUES (?, ?, ?, ?)
                """,
                (identifier, kind, moment, payload),
            )
            event_id = cursor.lastrowid

        if event_id is None:
            raise StorageIntegrityError(
                "No se pudo obtener el identificador del evento."
            )
        return int(event_id)

    def list_events(
        self,
        *,
        session_id: str | None = None,
        limit: int | None = None,
    ) -> list[CollectionEventRecord]:
        connection = self._require_connection()
        clauses: list[str] = []
        parameters: list[object] = []

        if session_id is not None:
            clauses.append("session_id = ?")
            parameters.append(_require_text(session_id, "session_id"))

        statement = (
            "SELECT id, session_id, event_type, timestamp, details "
            "FROM collection_events"
        )
        if clauses:
            statement += " WHERE " + " AND ".join(clauses)
        statement += " ORDER BY timestamp ASC, id ASC"
        if limit is not None:
            if (
                isinstance(limit, bool)
                or not isinstance(limit, int)
                or limit < 0
                or limit > SQLITE_MAX_INT
            ):
                raise StorageError(
                    "limit debe ser un entero no negativo dentro del rango de "
                    "SQLite."
                )
            statement += " LIMIT ?"
            parameters.append(limit)

        rows = connection.execute(statement, parameters).fetchall()
        return [_row_to_event(row) for row in rows]

    def is_session_eligible_for_training(self, session_id: str) -> bool:
        connection = self._require_connection()
        identifier = _require_text(session_id, "session_id")
        if self._config.mode is not ExecutionMode.OPERATIVO:
            return False
        row = connection.execute(
            """
            SELECT mode, validation_status, ended_at
            FROM sessions
            WHERE id = ?
            """,
            (identifier,),
        ).fetchone()
        if row is None:
            return False
        return (
            row["mode"] == ExecutionMode.OPERATIVO.value
            and row["validation_status"] == ValidationStatus.ACEPTADA.value
            and row["ended_at"] is not None
        )


def open_store(config: RunConfig) -> TelemetryStore:
    """Abre el almacenamiento canónico exigido por una RunConfig válida."""
    if not isinstance(config, RunConfig):
        raise StorageConfigurationError(
            "Se requiere una RunConfig válida para abrir el almacenamiento."
        )
    store = TelemetryStore(config)
    store._open()
    return store
