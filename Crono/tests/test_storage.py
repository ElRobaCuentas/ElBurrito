import math
import os
import sqlite3
import subprocess
import sys
import tempfile
import textwrap
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from crono.config import (
    EXPERIMENTAL_SOURCE,
    PRODUCTION_SOURCE,
    ConfigurationError,
    ExecutionMode,
    classification_for_mode,
    resolve_config,
    source_for_mode,
    storage_path_for,
)
from crono.session import CollectionSession, ValidationStatus
from storage import (
    APPLICATION_ID,
    SCHEMA_VERSION,
    EventValidationError,
    SessionStorageError,
    StorageCloseError,
    StorageConfigurationError,
    StorageIdentityError,
    StorageIntegrityError,
    StorageSchemaError,
    StorageTransactionError,
    TelemetryValidationError,
    open_store as open_storage,
)

BASE_TIME = datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc)
BASE_MS = 1796472000000


def make_session(
    mode: ExecutionMode = ExecutionMode.OPERATIVO,
    session_id: str = "sesion-001",
    status: ValidationStatus = ValidationStatus.PENDIENTE,
) -> CollectionSession:
    return CollectionSession(
        session_id=session_id,
        mode=mode,
        source=source_for_mode(mode),
        started_at=BASE_TIME,
        classification=classification_for_mode(mode),
        validation_status=status,
    )


class _FakeConnection:
    in_transaction = False

    def __init__(self) -> None:
        self.closed = False

    def execute(self, statement: str):
        raise sqlite3.OperationalError("fallo simulado")

    def close(self) -> None:
        self.closed = True


class StorageTests(unittest.TestCase):
    def setUp(self) -> None:
        self._temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self._temporary.cleanup)
        self.data_dir = Path(self._temporary.name) / "data"
        self.data_dir.mkdir()
        self._data_patch = mock.patch("crono.config.DATA_DIR", self.data_dir)
        self._data_patch.start()
        self.addCleanup(self._data_patch.stop)

    def config(self, mode: ExecutionMode = ExecutionMode.OPERATIVO):
        return resolve_config(mode)

    def open_db(self, mode: ExecutionMode = ExecutionMode.OPERATIVO):
        return open_storage(self.config(mode))

    def raw(self, path: Path) -> sqlite3.Connection:
        connection = sqlite3.connect(str(path), isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        self.addCleanup(connection.close)
        return connection

    def copy_database(self, source: Path, target: Path) -> None:
        source_connection = sqlite3.connect(str(source))
        target_connection = sqlite3.connect(str(target))
        try:
            source_connection.backup(target_connection)
        finally:
            target_connection.close()
            source_connection.close()

    def telemetry_kwargs(self, **overrides: object) -> dict[str, object]:
        values: dict[str, object] = {
            "session_id": "sesion-001",
            "bus_id": "ABC-123",
            "latitude": -12.056,
            "longitude": -77.084,
            "speed": 0.0,
            "heading": 90.0,
            "published_at": BASE_MS,
            "received_at": BASE_MS + 1000,
            "is_active": True,
        }
        values.update(overrides)
        return values

    def insert_direct_telemetry(
        self,
        connection: sqlite3.Connection,
        session_id: str = "sesion-001",
        is_active: int = 1,
        *,
        speed: object = 0.0,
        published_at: int = BASE_MS,
        bus_id: str = "ABC-123",
    ) -> None:
        connection.execute(
            """
            INSERT INTO telemetry (
                session_id, bus_id, latitude, longitude, speed, heading,
                published_at, received_at, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                bus_id,
                -12.056,
                -77.084,
                speed,
                90.0,
                published_at,
                BASE_MS + 1000,
                is_active,
            ),
        )

    def test_creates_operational_database_with_identity(self) -> None:
        store = self.open_db(ExecutionMode.OPERATIVO)
        path = store.path
        self.assertEqual(path, storage_path_for(ExecutionMode.OPERATIVO))
        self.assertTrue(path.is_file())

        connection = store._connection
        self.assertIsNotNone(connection)
        self.assertEqual(
            connection.execute("PRAGMA application_id").fetchone()[0],
            APPLICATION_ID,
        )
        self.assertEqual(
            connection.execute("PRAGMA user_version").fetchone()[0],
            SCHEMA_VERSION,
        )
        self.assertEqual(
            connection.execute("PRAGMA foreign_keys").fetchone()[0], 1
        )
        self.assertEqual(
            str(connection.execute("PRAGMA journal_mode").fetchone()[0]).lower(),
            "wal",
        )
        self.assertEqual(
            connection.execute("PRAGMA synchronous").fetchone()[0], 2
        )
        self.assertEqual(
            connection.execute("PRAGMA busy_timeout").fetchone()[0], 5000
        )
        self.assertEqual(
            connection.execute("PRAGMA foreign_key_check").fetchall(), []
        )

        metadata = {
            row["key"]: row["value"]
            for row in connection.execute(
                "SELECT key, value FROM store_metadata"
            ).fetchall()
        }
        self.assertEqual(metadata["mode"], "operativo")
        self.assertEqual(metadata["classification"], "operational")
        self.assertEqual(metadata["source_kind"], "production")
        self.assertEqual(metadata["source_url"], PRODUCTION_SOURCE.database_url)
        self.assertEqual(
            metadata["source_namespace"], PRODUCTION_SOURCE.namespace
        )
        store.close()

    def test_creates_experimental_database_with_identity(self) -> None:
        store = self.open_db(ExecutionMode.EXPERIMENTAL)
        path = store.path
        self.assertEqual(path, storage_path_for(ExecutionMode.EXPERIMENTAL))
        self.assertTrue(path.is_file())

        connection = store._connection
        metadata = {
            row["key"]: row["value"]
            for row in connection.execute(
                "SELECT key, value FROM store_metadata"
            ).fetchall()
        }
        self.assertEqual(metadata["mode"], "experimental")
        self.assertEqual(metadata["classification"], "experimental")
        self.assertEqual(metadata["source_kind"], "experimental")
        self.assertEqual(
            metadata["source_url"], EXPERIMENTAL_SOURCE.database_url
        )
        self.assertEqual(
            metadata["source_namespace"], EXPERIMENTAL_SOURCE.namespace
        )
        store.close()

    def test_reopens_and_preserves_data(self) -> None:
        store = self.open_db()
        store.create_session(make_session(), notes="reapertura")
        store.close()

        reopened = self.open_db()
        session = reopened.get_session("sesion-001")
        self.assertEqual(session.id, "sesion-001")
        self.assertEqual(session.notes, "reapertura")
        reopened.close()

    def test_rejects_database_with_wrong_mode(self) -> None:
        experimental = self.open_db(ExecutionMode.EXPERIMENTAL)
        experimental.close()
        self.copy_database(
            storage_path_for(ExecutionMode.EXPERIMENTAL),
            storage_path_for(ExecutionMode.OPERATIVO),
        )

        with self.assertRaises(StorageIdentityError):
            self.open_db(ExecutionMode.OPERATIVO)

    def test_rejects_database_with_wrong_source(self) -> None:
        store = self.open_db()
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute(
            "UPDATE store_metadata SET value = ? WHERE key = 'source_url'",
            ("https://ejemplo-invalido.firebaseio.com",),
        )

        with self.assertRaises(StorageIdentityError):
            self.open_db()

    def test_rejects_unknown_schema_version(self) -> None:
        store = self.open_db()
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute("PRAGMA user_version = 99")

        with self.assertRaises(StorageSchemaError):
            self.open_db()

    def test_cannot_mix_sessions_between_environments(self) -> None:
        store = self.open_db()
        path = store.path
        store.close()

        connection = self.raw(path)
        with self.assertRaises(sqlite3.IntegrityError):
            connection.execute(
                """
                INSERT INTO sessions (
                    id, mode, source, started_at, validation_status
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (
                    "sesion-cruzada",
                    "experimental",
                    EXPERIMENTAL_SOURCE.database_url,
                    BASE_MS,
                    "pendiente",
                ),
            )
        connection.execute(
            """
            INSERT INTO sessions (
                id, mode, source, started_at, validation_status
            ) VALUES (?, ?, ?, ?, ?)
            """,
            (
                "sesion-local",
                "operativo",
                PRODUCTION_SOURCE.database_url,
                BASE_MS,
                "pendiente",
            ),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            connection.execute(
                "UPDATE sessions SET mode = 'experimental' WHERE id = ?",
                ("sesion-local",),
            )
        connection.close()

        store = self.open_db()
        with self.assertRaises(SessionStorageError):
            store.create_session(make_session(mode=ExecutionMode.EXPERIMENTAL))
        store.close()

    def test_rejects_incompatible_or_alias_storage_paths(self) -> None:
        with self.assertRaises(ConfigurationError):
            resolve_config(
                "operativo",
                storage_path=storage_path_for(ExecutionMode.EXPERIMENTAL),
            )
        with self.assertRaises(StorageConfigurationError):
            open_storage(object())  # type: ignore[arg-type]

    def test_creates_pending_session(self) -> None:
        store = self.open_db()
        store.create_session(make_session(), notes="inicio")

        session = store.get_session("sesion-001")
        self.assertEqual(session.id, "sesion-001")
        self.assertIs(session.mode, ExecutionMode.OPERATIVO)
        self.assertEqual(session.source, PRODUCTION_SOURCE.database_url)
        self.assertEqual(session.started_at, BASE_MS)
        self.assertIsNone(session.ended_at)
        self.assertIs(session.validation_status, ValidationStatus.PENDIENTE)
        self.assertEqual(session.notes, "inicio")
        store.close()

    def test_closes_session_validly(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        store.close_session("sesion-001", BASE_MS + 60000)

        session = store.get_session("sesion-001")
        self.assertEqual(session.ended_at, BASE_MS + 60000)
        store.close()

    def test_rejects_temporally_inconsistent_close(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        with self.assertRaises(SessionStorageError):
            store.close_session("sesion-001", BASE_MS - 1)

        store.close_session("sesion-001", BASE_MS + 1000)
        with self.assertRaises(SessionStorageError):
            store.close_session("sesion-001", BASE_MS + 2000)
        with self.assertRaises(SessionStorageError):
            store.close_session("sesion-inexistente", BASE_MS + 2000)

        path = store.path
        store.close()
        connection = self.raw(path)
        with self.assertRaises(sqlite3.IntegrityError):
            connection.execute(
                "UPDATE sessions SET ended_at = ? WHERE id = ?",
                (BASE_MS - 1, "sesion-001"),
            )

    def test_rejects_telemetry_without_existing_session(self) -> None:
        store = self.open_db()
        with self.assertRaises(SessionStorageError):
            store.record_telemetry(**self.telemetry_kwargs(session_id="missing"))

        path = store.path
        store.close()
        connection = self.raw(path)
        with self.assertRaises(sqlite3.IntegrityError):
            self.insert_direct_telemetry(connection, session_id="missing")

    def test_rejects_telemetry_in_closed_session(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        store.close_session("sesion-001", BASE_MS + 1000)

        with self.assertRaises(SessionStorageError):
            store.record_telemetry(**self.telemetry_kwargs())

        path = store.path
        store.close()
        connection = self.raw(path)
        with self.assertRaises(sqlite3.IntegrityError):
            self.insert_direct_telemetry(connection)

    def test_stores_valid_telemetry(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        inserted = store.record_telemetry(**self.telemetry_kwargs())
        self.assertTrue(inserted)

        records = store.list_telemetry(session_id="sesion-001")
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record.session_id, "sesion-001")
        self.assertEqual(record.bus_id, "ABC-123")
        self.assertAlmostEqual(record.latitude, -12.056)
        self.assertAlmostEqual(record.longitude, -77.084)
        self.assertEqual(record.speed, 0.0)
        self.assertEqual(record.heading, 90.0)
        self.assertEqual(record.published_at, BASE_MS)
        self.assertEqual(record.received_at, BASE_MS + 1000)
        self.assertTrue(record.is_active)
        store.close()

    def test_validates_types_and_coordinates(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        invalid = (
            {"latitude": 90.1},
            {"latitude": -90.1},
            {"longitude": 180.1},
            {"longitude": -180.1},
            {"latitude": "1"},
            {"latitude": True},
            {"longitude": None},
            {"speed": -1},
            {"speed": "1"},
            {"heading": -1},
            {"heading": 361},
            {"heading": "1"},
            {"published_at": 0},
            {"received_at": -1},
            {"published_at": 1.5},
            {"is_active": 1},
            {"is_active": "true"},
            {"bus_id": ""},
            {"bus_id": "   "},
        )
        for overrides in invalid:
            with self.subTest(overrides=overrides), self.assertRaises(
                TelemetryValidationError
            ):
                store.record_telemetry(
                    **self.telemetry_kwargs(**overrides)
                )

        self.assertEqual(store.list_telemetry(), [])
        store.close()

    def test_rejects_nan_and_infinite_values(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        for field in ("latitude", "longitude", "speed", "heading"):
            for value in (math.nan, math.inf, -math.inf):
                with self.subTest(field=field, value=value), self.assertRaises(
                    TelemetryValidationError
                ):
                    store.record_telemetry(
                        **self.telemetry_kwargs(**{field: value})
                    )

        self.assertEqual(store.list_telemetry(), [])
        store.close()

    def test_deduplicates_identical_publications(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        first = store.record_telemetry(
            **self.telemetry_kwargs(received_at=BASE_MS + 10)
        )
        second = store.record_telemetry(
            **self.telemetry_kwargs(received_at=BASE_MS + 20)
        )

        self.assertTrue(first)
        self.assertFalse(second)
        records = store.list_telemetry()
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0].received_at, BASE_MS + 10)
        store.close()

    def test_preserves_stationary_publications_with_different_timestamps(
        self,
    ) -> None:
        store = self.open_db()
        store.create_session(make_session())

        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(
                    speed=0.0,
                    heading=0.0,
                    published_at=BASE_MS,
                )
            )
        )
        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(
                    speed=0.0,
                    heading=0.0,
                    published_at=BASE_MS + 1000,
                )
            )
        )

        self.assertEqual(len(store.list_telemetry()), 2)
        store.close()

    def test_preserves_stop_with_same_timestamp(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(published_at=BASE_MS, is_active=True)
            )
        )
        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(published_at=BASE_MS, is_active=False)
            )
        )

        records = store.list_telemetry()
        self.assertEqual(len(records), 2)
        self.assertEqual([record.is_active for record in records], [True, False])
        store.close()

    def test_preserves_late_publications(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(published_at=BASE_MS + 10000)
            )
        )
        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(published_at=BASE_MS)
            )
        )

        records = store.list_telemetry()
        self.assertEqual(len(records), 2)
        self.assertEqual(
            [record.published_at for record in records],
            [BASE_MS, BASE_MS + 10000],
        )
        store.close()

    def test_preserves_exact_timestamps(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        published = 1796472000123
        received = 1796472009876
        event_time = 1796472000456

        store.record_telemetry(
            **self.telemetry_kwargs(
                published_at=published,
                received_at=received,
            )
        )
        store.record_event(
            "sesion-001",
            "prueba_temporal",
            event_time,
        )

        telemetry = store.list_telemetry()[0]
        event = store.list_events()[0]
        session = store.get_session("sesion-001")
        self.assertEqual(telemetry.published_at, published)
        self.assertEqual(telemetry.received_at, received)
        self.assertEqual(event.timestamp, event_time)
        self.assertEqual(session.started_at, BASE_MS)
        store.close()

    def test_records_and_queries_events(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        event_id = store.record_event(
            "sesion-001",
            "conexion_interrumpida",
            BASE_MS + 500,
            {"intento": 1, "motivo": "prueba"},
        )
        self.assertGreater(event_id, 0)

        store.close_session("sesion-001", BASE_MS + 1000)
        store.record_event("sesion-001", "cierre", BASE_MS + 2000)

        events = store.list_events(session_id="sesion-001")
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0].event_type, "conexion_interrumpida")
        self.assertEqual(
            events[0].details, {"intento": 1, "motivo": "prueba"}
        )
        self.assertEqual(events[1].event_type, "cierre")
        self.assertEqual(events[1].timestamp, BASE_MS + 2000)
        store.close()

    def test_enforces_referential_integrity(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        store.record_telemetry(**self.telemetry_kwargs())
        path = store.path
        store.close()

        connection = self.raw(path)
        with self.assertRaises(sqlite3.IntegrityError):
            connection.execute(
                "DELETE FROM sessions WHERE id = ?", ("sesion-001",)
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.insert_direct_telemetry(connection, session_id="missing")
        self.assertEqual(
            connection.execute("PRAGMA foreign_key_check").fetchall(), []
        )

    def test_rolls_back_on_error(self) -> None:
        store = self.open_db()

        with self.assertRaises(RuntimeError):
            with store.transaction():
                store.create_session(make_session())
                raise RuntimeError("fallo deliberado")

        with self.assertRaises(SessionStorageError):
            store.get_session("sesion-001")

        store.create_session(make_session())
        self.assertEqual(store.get_session("sesion-001").id, "sesion-001")
        store.close()

    def test_recovers_interrupted_sessions_safely(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        store.close()

        reopened = self.open_db()
        session = reopened.get_session("sesion-001")
        self.assertIsNone(session.ended_at)
        self.assertIs(session.validation_status, ValidationStatus.PENDIENTE)
        self.assertFalse(reopened.is_session_eligible_for_training("sesion-001"))
        self.assertEqual(
            [open_session.id for open_session in reopened.list_open_sessions()],
            ["sesion-001"],
        )
        reopened.close()

    def test_experimental_sessions_are_never_training_eligible(self) -> None:
        store = self.open_db(ExecutionMode.EXPERIMENTAL)
        store.create_session(make_session(mode=ExecutionMode.EXPERIMENTAL))
        store.close_session("sesion-001", BASE_MS + 1000)
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute(
            "UPDATE sessions SET validation_status = 'aceptada' WHERE id = ?",
            ("sesion-001",),
        )
        connection.close()

        reopened = self.open_db(ExecutionMode.EXPERIMENTAL)
        self.assertIs(
            reopened.get_session("sesion-001").validation_status,
            ValidationStatus.ACEPTADA,
        )
        self.assertFalse(
            reopened.is_session_eligible_for_training("sesion-001")
        )
        reopened.close()

    def test_open_pending_and_excluded_sessions_are_not_training_eligible(
        self,
    ) -> None:
        store = self.open_db()
        store.create_session(make_session())
        self.assertFalse(store.is_session_eligible_for_training("sesion-001"))

        store.close_session("sesion-001", BASE_MS + 1000)
        self.assertFalse(store.is_session_eligible_for_training("sesion-001"))
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute(
            "UPDATE sessions SET validation_status = 'excluida' WHERE id = ?",
            ("sesion-001",),
        )
        connection.close()

        store = self.open_db()
        self.assertFalse(store.is_session_eligible_for_training("sesion-001"))
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute(
            "UPDATE sessions SET validation_status = 'aceptada' WHERE id = ?",
            ("sesion-001",),
        )
        connection.close()

        store = self.open_db()
        self.assertTrue(store.is_session_eligible_for_training("sesion-001"))
        store.close()

    def test_persists_after_closing_and_reopening(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        store.record_telemetry(**self.telemetry_kwargs())
        store.record_event("sesion-001", "inicio", BASE_MS + 100)
        store.close_session("sesion-001", BASE_MS + 1000)
        store.close()

        reopened = self.open_db()
        session = reopened.get_session("sesion-001")
        telemetry = reopened.list_telemetry(session_id="sesion-001")
        events = reopened.list_events(session_id="sesion-001")
        self.assertEqual(session.ended_at, BASE_MS + 1000)
        self.assertEqual(len(telemetry), 1)
        self.assertEqual(len(events), 1)
        reopened.close()

    def test_rejects_symlink_between_destinations(self) -> None:
        store = self.open_db()
        store.close()

        operational = storage_path_for(ExecutionMode.OPERATIVO)
        experimental = storage_path_for(ExecutionMode.EXPERIMENTAL)
        try:
            os.symlink(operational, experimental)
        except (OSError, NotImplementedError):
            self.skipTest("El sistema no permite crear enlaces simbólicos.")

        with self.assertRaises((ConfigurationError, StorageIdentityError)):
            self.open_db(ExecutionMode.EXPERIMENTAL)

    def test_rejects_hardlink_between_destinations(self) -> None:
        store = self.open_db()
        store.close()

        operational = storage_path_for(ExecutionMode.OPERATIVO)
        experimental = storage_path_for(ExecutionMode.EXPERIMENTAL)
        try:
            os.link(operational, experimental)
        except OSError:
            self.skipTest("El sistema no permite crear enlaces físicos.")

        with self.assertRaises(StorageIdentityError):
            self.open_db(ExecutionMode.EXPERIMENTAL)

    def test_rejects_existing_empty_file_without_overwriting(self) -> None:
        path = storage_path_for(ExecutionMode.OPERATIVO)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
        before = path.read_bytes()

        with self.assertRaises(StorageSchemaError):
            self.open_db(ExecutionMode.OPERATIVO)

        self.assertEqual(path.read_bytes(), before)

    def test_rejects_tampered_schema(self) -> None:
        store = self.open_db()
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute("DROP INDEX ux_telemetry_publication")
        connection.close()

        with self.assertRaises(StorageSchemaError):
            self.open_db()

    def test_does_not_modify_unknown_existing_database(self) -> None:
        path = storage_path_for(ExecutionMode.OPERATIVO)
        path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(str(path))
        connection.execute("CREATE TABLE otro (valor TEXT)")
        connection.commit()
        connection.close()
        before = path.read_bytes()

        with self.assertRaises(StorageSchemaError):
            self.open_db(ExecutionMode.OPERATIVO)

        self.assertEqual(path.read_bytes(), before)

    def test_speed_and_heading_absence_is_distinct_from_zero(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(speed=None, heading=None)
            )
        )
        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(speed=0.0, heading=0.0)
            )
        )

        records = store.list_telemetry()
        self.assertEqual(len(records), 2)
        self.assertIsNone(records[0].speed)
        self.assertIsNone(records[0].heading)
        self.assertEqual(records[1].speed, 0.0)
        self.assertEqual(records[1].heading, 0.0)
        store.close()

    def test_rejects_duplicate_session_identifier(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        with self.assertRaises(SessionStorageError):
            store.create_session(make_session())
        store.close()

    def test_rejects_non_pending_session_creation(self) -> None:
        store = self.open_db()

        with self.assertRaises(SessionStorageError):
            store.create_session(
                make_session(status=ValidationStatus.ACEPTADA)
            )
        store.close()

    def test_session_identity_is_immutable(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        path = store.path
        store.close()

        connection = self.raw(path)
        with self.assertRaises(sqlite3.IntegrityError):
            connection.execute(
                "UPDATE sessions SET mode = 'experimental' WHERE id = ?",
                ("sesion-001",),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            connection.execute(
                "UPDATE sessions SET source = ? WHERE id = ?",
                (EXPERIMENTAL_SOURCE.database_url, "sesion-001"),
            )

    def test_rejects_events_for_unknown_session(self) -> None:
        store = self.open_db()

        with self.assertRaises(SessionStorageError):
            store.record_event("missing", "inicio", BASE_MS)
        store.close()

    def test_rejects_invalid_event_details(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        invalid = (
            "texto",
            [1, 2],
            {"valor": math.nan},
            {"valor": object()},
            {1: "texto"},
        )
        for details in invalid:
            with self.subTest(details=details), self.assertRaises(
                EventValidationError
            ):
                store.record_event(
                    "sesion-001",
                    "prueba",
                    BASE_MS,
                    details,  # type: ignore[arg-type]
                )
        store.close()

    def test_rejects_replaced_dedup_index_definition(self) -> None:
        store = self.open_db()
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute("DROP INDEX ux_telemetry_publication")
        connection.execute(
            "CREATE UNIQUE INDEX ux_telemetry_publication ON telemetry(bus_id)"
        )
        connection.close()

        with self.assertRaises(StorageSchemaError):
            self.open_db()

    def test_rejects_replaced_identity_trigger(self) -> None:
        store = self.open_db()
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute("DROP TRIGGER sessions_identity_update")
        connection.execute(
            """
            CREATE TRIGGER sessions_identity_update
            BEFORE UPDATE OF mode, source ON sessions
            FOR EACH ROW
            BEGIN
                SELECT RAISE(ABORT, 'otro mensaje');
            END
            """
        )
        connection.close()

        with self.assertRaises(StorageSchemaError):
            self.open_db()

    def test_rejects_incompatible_table_constraint(self) -> None:
        store = self.open_db()
        path = store.path
        store.close()

        connection = self.raw(path)
        connection.execute("PRAGMA writable_schema = ON")
        connection.execute(
            "UPDATE sqlite_master SET sql = replace(sql, "
            "'latitude >= -90.0', 'latitude >= -89.0') "
            "WHERE type = 'table' AND name = 'telemetry'"
        )
        connection.execute("PRAGMA writable_schema = OFF")
        connection.close()

        with self.assertRaises(StorageSchemaError):
            self.open_db()

    def test_non_dedup_unique_violation_is_not_treated_as_duplicate(
        self,
    ) -> None:
        store = self.open_db()
        store.create_session(make_session())
        connection = store._connection
        self.assertIsNotNone(connection)
        connection.execute(
            "CREATE UNIQUE INDEX ux_test_telemetry_bus ON telemetry(bus_id)"
        )

        self.assertTrue(store.record_telemetry(**self.telemetry_kwargs()))
        self.assertFalse(store.record_telemetry(**self.telemetry_kwargs()))
        with self.assertRaises(StorageIntegrityError):
            store.record_telemetry(
                **self.telemetry_kwargs(published_at=BASE_MS + 1000)
            )

        self.assertEqual(len(store.list_telemetry()), 1)
        store.close()

    def test_nested_public_transaction_is_rejected_before_content(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        executed = False

        with store.transaction():
            with self.assertRaises(StorageTransactionError):
                with store.transaction():
                    executed = True
                    store.record_event("sesion-001", "interno", BASE_MS + 1)
            store.record_event("sesion-001", "externo", BASE_MS + 2)

        self.assertFalse(executed)
        events = store.list_events(session_id="sesion-001")
        self.assertEqual([event.event_type for event in events], ["externo"])
        store.close()

    def test_uncaught_nested_transaction_rolls_back_outer(self) -> None:
        store = self.open_db()

        with self.assertRaises(StorageTransactionError):
            with store.transaction():
                store.create_session(make_session())
                with store.transaction():
                    pass

        with self.assertRaises(SessionStorageError):
            store.get_session("sesion-001")
        store.close()

    def test_grouped_public_transaction_commits_all_operations(self) -> None:
        store = self.open_db()

        with store.transaction():
            store.create_session(make_session())
            store.record_telemetry(**self.telemetry_kwargs())
            store.record_event("sesion-001", "inicio", BASE_MS + 100)

        self.assertEqual(store.get_session("sesion-001").id, "sesion-001")
        self.assertEqual(len(store.list_telemetry()), 1)
        self.assertEqual(len(store.list_events()), 1)
        store.close()

    def test_close_reports_busy_checkpoint_without_error(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        store.record_telemetry(**self.telemetry_kwargs())
        path = store.path

        reader = sqlite3.connect(str(path), isolation_level=None)
        try:
            reader.execute("BEGIN")
            reader.execute("SELECT * FROM telemetry").fetchall()
            connection = store._connection
            self.assertIsNotNone(connection)
            connection.execute("PRAGMA busy_timeout = 0")
            result = store.close()
        finally:
            reader.execute("ROLLBACK")
            reader.close()

        self.assertTrue(result.checkpoint_busy)
        self.assertTrue(result.connection_closed)
        self.assertEqual(result.errors, ())
        self.assertFalse(result.checkpoint_complete)

        reopened = self.open_db()
        self.assertEqual(len(reopened.list_telemetry()), 1)
        reopened.close()

    def test_close_reports_sqlite_errors_and_still_closes(self) -> None:
        store = self.open_db()
        real = store._connection
        self.assertIsNotNone(real)
        real.close()
        fake = _FakeConnection()
        store._connection = fake  # type: ignore[assignment]

        with self.assertRaises(StorageCloseError):
            store.close()

        self.assertTrue(fake.closed)
        self.assertIsNotNone(store.last_close_result)
        assert store.last_close_result is not None
        self.assertFalse(store.last_close_result.ok)
        self.assertTrue(store.last_close_result.errors)

    def test_close_can_be_retried_after_connection_close_fails(self) -> None:
        store = self.open_db()
        connection = store._connection
        assert connection is not None
        self.addCleanup(connection.close)

        with ThreadPoolExecutor(max_workers=1) as worker:
            with self.assertRaisesRegex(StorageCloseError, "close:"):
                worker.submit(store.close).result(timeout=10)

        failed = store.last_close_result
        assert failed is not None
        self.assertFalse(failed.already_closed)
        self.assertFalse(failed.connection_closed)
        self.assertFalse(failed.ok)
        self.assertEqual(connection.execute("SELECT 1").fetchone()[0], 1)

        retried = store.close()
        self.assertFalse(retried.already_closed)
        self.assertTrue(retried.connection_closed)
        self.assertTrue(retried.ok)
        with self.assertRaises(sqlite3.ProgrammingError):
            connection.execute("SELECT 1")

        again = store.close()
        self.assertTrue(again.already_closed)
        self.assertTrue(again.connection_closed)
        self.assertTrue(again.ok)

    def test_context_manager_preserves_original_error_when_close_fails(
        self,
    ) -> None:
        store = self.open_db()
        real = store._connection
        self.assertIsNotNone(real)
        real.close()
        fake = _FakeConnection()
        store._connection = fake  # type: ignore[assignment]

        with self.assertRaises(ValueError) as captured:
            with store:
                raise ValueError("error original")

        self.assertEqual(str(captured.exception), "error original")
        notes = getattr(captured.exception, "__notes__", [])
        self.assertTrue(any("cierre" in note for note in notes))
        self.assertTrue(fake.closed)

    def test_close_returns_result_and_is_idempotent(self) -> None:
        store = self.open_db()
        store.create_session(make_session())

        result = store.close()
        self.assertFalse(result.already_closed)
        self.assertTrue(result.checkpoint_attempted)
        self.assertFalse(result.checkpoint_busy)
        self.assertTrue(result.connection_closed)
        self.assertEqual(result.errors, ())
        self.assertTrue(result.ok)

        again = store.close()
        self.assertTrue(again.already_closed)
        self.assertTrue(again.ok)
        self.assertIs(store.last_close_result, again)

    def test_rejects_out_of_range_signed_integers(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        limit = 2**63

        for overrides in (
            {"published_at": limit},
            {"received_at": limit},
        ):
            with self.subTest(overrides=overrides), self.assertRaises(
                TelemetryValidationError
            ):
                store.record_telemetry(**self.telemetry_kwargs(**overrides))

        with self.assertRaises(EventValidationError):
            store.record_event("sesion-001", "prueba", limit)
        with self.assertRaises(SessionStorageError):
            store.close_session("sesion-001", limit)

        self.assertEqual(store.list_telemetry(), [])
        self.assertEqual(store.list_events(), [])
        store.close()

    def test_rejects_numeric_conversion_overflow(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        huge = 10**400

        for field in ("latitude", "longitude", "speed", "heading"):
            with self.subTest(field=field), self.assertRaises(
                TelemetryValidationError
            ):
                store.record_telemetry(
                    **self.telemetry_kwargs(**{field: huge})
                )

        self.assertEqual(store.list_telemetry(), [])
        store.close()

    def test_accepts_max_signed_integer_timestamps(self) -> None:
        store = self.open_db()
        store.create_session(make_session())
        maximum = 2**63 - 1

        self.assertTrue(
            store.record_telemetry(
                **self.telemetry_kwargs(
                    published_at=maximum,
                    received_at=maximum,
                )
            )
        )
        event_id = store.record_event("sesion-001", "prueba", maximum)
        self.assertGreater(event_id, 0)
        store.close_session("sesion-001", maximum)

        self.assertEqual(store.list_telemetry()[0].published_at, maximum)
        self.assertEqual(store.list_events()[0].timestamp, maximum)
        self.assertEqual(store.get_session("sesion-001").ended_at, maximum)
        store.close()

    def test_direct_sql_rejects_infinite_speed_but_accepts_large_finite(
        self,
    ) -> None:
        store = self.open_db()
        store.create_session(make_session())
        path = store.path
        store.close()

        connection = self.raw(path)
        with self.assertRaises(sqlite3.IntegrityError):
            self.insert_direct_telemetry(connection, speed=math.inf)
        with self.assertRaises(sqlite3.IntegrityError):
            connection.execute(
                """
                INSERT INTO telemetry (
                    session_id, bus_id, latitude, longitude, speed, heading,
                    published_at, received_at, is_active
                ) VALUES (?, ?, ?, ?, 9e999, ?, ?, ?, ?)
                """,
                (
                    "sesion-001",
                    "ABC-124",
                    -12.056,
                    -77.084,
                    90.0,
                    BASE_MS + 1000,
                    BASE_MS + 2000,
                    1,
                ),
            )
        self.insert_direct_telemetry(
            connection,
            bus_id="ABC-125",
            speed=1e308,
            published_at=BASE_MS + 3000,
        )
        self.assertEqual(
            len(connection.execute("SELECT * FROM telemetry").fetchall()), 1
        )

    def test_abrupt_termination_preserves_only_committed_writes(self) -> None:
        script = textwrap.dedent(
            """
            import os
            from datetime import datetime, timezone
            from pathlib import Path

            import crono.config as config
            config.DATA_DIR = Path(os.environ["CRONO_TEST_DATA_DIR"])

            from crono.config import (
                ExecutionMode,
                classification_for_mode,
                resolve_config,
                source_for_mode,
            )
            from crono.session import CollectionSession, ValidationStatus
            from storage import open_store

            BASE_MS = 1796472000000
            mode = ExecutionMode.OPERATIVO
            session = CollectionSession(
                session_id="sesion-001",
                mode=mode,
                source=source_for_mode(mode),
                started_at=datetime(
                    2026, 12, 5, 12, 0, tzinfo=timezone.utc
                ),
                classification=classification_for_mode(mode),
                validation_status=ValidationStatus.PENDIENTE,
            )
            store = open_store(resolve_config(mode))
            store.create_session(session)
            store.record_telemetry(
                session_id="sesion-001",
                bus_id="ABC-123",
                latitude=-12.056,
                longitude=-77.084,
                speed=0.0,
                heading=90.0,
                published_at=BASE_MS,
                received_at=BASE_MS + 1000,
                is_active=True,
            )
            store.record_event("sesion-001", "confirmado", BASE_MS + 100)
            with store.transaction():
                store.record_telemetry(
                    session_id="sesion-001",
                    bus_id="ABC-123",
                    latitude=-12.056,
                    longitude=-77.084,
                    speed=0.0,
                    heading=90.0,
                    published_at=BASE_MS + 5000,
                    received_at=BASE_MS + 6000,
                    is_active=True,
                )
                store.record_event("sesion-001", "pendiente", BASE_MS + 200)
                ended_at = BASE_MS + 7000
                store.close_session("sesion-001", ended_at)
                if store.get_session("sesion-001").ended_at != ended_at:
                    raise AssertionError("El cierre pendiente no es visible")
                os._exit(23)
            """
        )
        project_root = Path(__file__).resolve().parent.parent
        environment = os.environ.copy()
        environment["CRONO_TEST_DATA_DIR"] = str(self.data_dir)
        environment["PYTHONPATH"] = os.pathsep.join(
            [str(project_root), environment.get("PYTHONPATH", "")]
        ).strip(os.pathsep)

        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=str(project_root),
            env=environment,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(completed.returncode, 23, completed.stderr)

        reopened = self.open_db()
        session = reopened.get_session("sesion-001")
        self.assertIsNone(session.ended_at)
        self.assertIs(session.validation_status, ValidationStatus.PENDIENTE)
        self.assertFalse(
            reopened.is_session_eligible_for_training("sesion-001")
        )
        telemetry = reopened.list_telemetry()
        self.assertEqual(len(telemetry), 1)
        self.assertEqual(telemetry[0].published_at, BASE_MS)
        events = reopened.list_events()
        self.assertEqual([event.event_type for event in events], ["confirmado"])
        self.assertEqual(
            [open_session.id for open_session in reopened.list_open_sessions()],
            ["sesion-001"],
        )
        reopened.close()


if __name__ == "__main__":
    unittest.main()
