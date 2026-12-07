import contextlib
import io
import json
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import crono.config as config_module
from collector.run import _backoff_seconds, run_collector
from collector.sse import (
    PermissionDeniedError,
    StreamEnded,
    TransientStreamError,
)
from crono.session import CollectionSession
from crono.config import resolve_config
from storage import StorageError, open_store

BASE_TIME = datetime(2026, 12, 5, 12, 0, 0, tzinfo=timezone.utc)


def bus(
    *,
    ts: int = 1000,
    lat: float = -12.056,
    lon: float = -77.084,
    speed: float = 0.0,
    heading: float = 90.0,
    active: bool = True,
):
    return {
        "latitude": lat,
        "longitude": lon,
        "speed": speed,
        "heading": heading,
        "timestamp": ts,
        "isActive": active,
    }


def _sse(event: str, data) -> bytes:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n".encode("utf-8")


def put(path, data) -> bytes:
    return _sse("put", {"path": path, "data": data})


def patch(path, data) -> bytes:
    return _sse("patch", {"path": path, "data": data})


class ScriptedConnection:
    def __init__(
        self,
        chunks,
        *,
        error=None,
        interrupt=False,
        stop_on_exhaustion=True,
    ) -> None:
        self._chunks = list(chunks)
        self._error = error
        self._interrupt = interrupt
        self._stop_on_exhaustion = stop_on_exhaustion
        self.stop_event = None
        self.closed = False

    def read(self, timeout):
        if self._interrupt:
            raise KeyboardInterrupt
        if self._chunks:
            return self._chunks.pop(0)
        if self._error is not None:
            raise self._error
        if self._stop_on_exhaustion and self.stop_event is not None:
            self.stop_event.set()
        raise StreamEnded("fin de la secuencia")

    def close(self) -> None:
        self.closed = True


class ScriptedTransport:
    def __init__(self, connections) -> None:
        self._connections = list(connections)
        self.connected = 0

    def connect(self, config, *, connect_timeout):
        self.connected += 1
        if not self._connections:
            raise AssertionError("conexión inesperada")
        return self._connections.pop(0)


class CollectorRunTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.patcher = mock.patch.object(config_module, "DATA_DIR", Path(temporary.name))
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def _run(self, connections, mode="experimental"):
        stop = threading.Event()
        for connection in connections:
            connection.stop_event = stop
        transport = ScriptedTransport(connections)
        sleeps = []
        outputs = []
        summary = run_collector(
            resolve_config(mode),
            transport=transport,
            clock=lambda: BASE_TIME,
            sleep=sleeps.append,
            output=outputs.append,
            stop_event=stop,
        )
        return summary, sleeps, outputs

    def _telemetry(self, session_id):
        with open_store(resolve_config("experimental")) as store:
            return store.list_telemetry(session_id=session_id)

    def _events(self, session_id):
        with open_store(resolve_config("experimental")) as store:
            return store.list_events(session_id=session_id)

    def _session(self, session_id):
        with open_store(resolve_config("experimental")) as store:
            return store.get_session(session_id)

    def test_initial_snapshot_is_baseline_not_persisted(self) -> None:
        connection = ScriptedConnection(
            [put("/", {"A": bus(ts=1000)}), put("/", {"A": bus(ts=2000)})]
        )
        summary, sleeps, _ = self._run([connection])
        rows = self._telemetry(summary.session_id)
        self.assertEqual([row.published_at for row in rows], [2000])
        self.assertEqual(summary.telemetry_inserted, 1)
        self.assertEqual(summary.baselines, 1)
        self.assertEqual(summary.stopped_reason, "stopped")
        self.assertEqual(sleeps, [])
        self.assertIsNotNone(self._session(summary.session_id).ended_at)

    def test_patch_persists_merged_observation(self) -> None:
        connection = ScriptedConnection(
            [
                put("/", {"A": bus(ts=1000, active=True)}),
                patch("/A", {"isActive": False}),
            ]
        )
        summary, _, _ = self._run([connection])
        rows = self._telemetry(summary.session_id)
        self.assertEqual(len(rows), 1)
        self.assertFalse(rows[0].is_active)
        self.assertEqual(rows[0].published_at, 1000)
        self.assertAlmostEqual(rows[0].latitude, -12.056)

    def test_patch_at_root_multipath_persists_each_vehicle(self) -> None:
        connection = ScriptedConnection(
            [
                put("/", {"A": bus(ts=1000), "B": bus(ts=1000)}),
                patch("/", {"A/isActive": False, "B/speed": 5.5}),
            ]
        )
        summary, _, _ = self._run([connection])
        rows = {row.bus_id: row for row in self._telemetry(summary.session_id)}
        self.assertFalse(rows["A"].is_active)
        self.assertEqual(rows["B"].speed, 5.5)

    def test_reconnect_uses_new_baseline_and_records_events(self) -> None:
        first = ScriptedConnection(
            [put("/", {"A": bus(ts=1000)}), put("/", {"A": bus(ts=2000)})],
            error=TransientStreamError("corte"),
            stop_on_exhaustion=False,
        )
        second = ScriptedConnection(
            [put("/", {"A": bus(ts=3000)}), patch("/A", {"isActive": False})]
        )
        summary, sleeps, _ = self._run([first, second])
        rows = self._telemetry(summary.session_id)
        self.assertEqual(
            [(row.published_at, row.is_active) for row in rows],
            [(2000, True), (3000, False)],
        )
        self.assertEqual(sleeps, [1.0])
        self.assertEqual(summary.interruptions, 1)
        self.assertEqual(summary.resumed, 1)
        self.assertEqual(summary.baselines, 2)
        event_types = [event.event_type for event in self._events(summary.session_id)]
        self.assertIn("stream_interrupted", event_types)
        self.assertIn("snapshot_reconnect", event_types)
        self.assertIn("stream_resumed", event_types)

    def test_noop_patch_is_ignored_and_return_to_saved_state_is_deduplicated(self) -> None:
        connection = ScriptedConnection(
            [
                put("/", {"A": bus(ts=1000)}),
                patch("/A", bus(ts=1000)),
                put("/", {"A": bus(ts=2000)}),
                patch("/A", bus(ts=2000)),
                patch("/A", {"timestamp": 3000}),
                patch("/A", {"timestamp": 2000}),
            ]
        )
        summary, _, _ = self._run([connection])
        self.assertEqual([row.published_at for row in self._telemetry(summary.session_id)],
                         [2000, 3000])
        self.assertEqual(summary.duplicates, 1)
        self.assertEqual(summary.telemetry_inserted, 2)

    def test_invalid_observation_is_skipped(self) -> None:
        invalid = bus(ts=2000)
        invalid["latitude"] = 91.0
        connection = ScriptedConnection(
            [
                put("/", {"A": bus(ts=1000)}),
                put("/", {"A": invalid}),
                put("/", {"A": bus(ts=3000)}),
            ]
        )
        summary, _, _ = self._run([connection])
        rows = self._telemetry(summary.session_id)
        self.assertEqual([row.published_at for row in rows], [3000])
        self.assertEqual(summary.invalid, 1)
        events = [e.details for e in self._events(summary.session_id)
                  if e.event_type == "invalid_observations"]
        self.assertEqual(events, [{"count": 1, "reason": "invalid_vehicle_state"}])

    def test_recovery_is_committed_before_next_read_and_resets_backoff(self) -> None:
        first = ScriptedConnection([put("/A", bus(ts=1000))])
        second = ScriptedConnection([patch("/A", bus(ts=2000))])
        third = ScriptedConnection([put("/", {"B": bus(ts=3000)})],
                                   error=StreamEnded("corte tras recuperar"))
        fourth = ScriptedConnection([put("/", {})])
        for connection in (first, second):
            connection._stop_on_exhaustion = False
        read = third.read

        def check_recovery(timeout):
            if not third._chunks:
                with open_store(resolve_config("experimental")) as observer:
                    events = observer.list_events()
                    self.assertEqual([e.event_type for e in events], [
                        "session_started", "stream_interrupted", "snapshot_initial",
                        "stream_resumed",
                    ])
                    self.assertEqual(events[-1].details["attempt"], 2)
            return read(timeout)

        with mock.patch.object(third, "read", side_effect=check_recovery) as probe:
            summary, sleeps, _ = self._run([first, second, third, fourth])
        self.assertEqual(probe.call_count, 2)
        self.assertEqual(sleeps, [1.0, 2.0, 1.0])
        self.assertEqual((summary.interruptions, summary.resumed, summary.baselines), (2, 2, 2))
        self.assertEqual(self._telemetry(summary.session_id), [])

    def test_eof_does_not_publish_a_message_without_blank_line(self) -> None:
        first = ScriptedConnection([
            put("/", {"A": bus()}), put("/A", bus(ts=2000))[:-1],
        ], error=StreamEnded("EOF"))
        second = ScriptedConnection([
            put("/", {"A": bus()}), put("/A", bus(ts=3000)).replace(b"\n", b"\r"),
        ])
        summary, _, _ = self._run([first, second])
        self.assertEqual([r.published_at for r in self._telemetry(summary.session_id)], [3000])

    def test_new_session_leaves_previous_open_session_intact(self) -> None:
        config = resolve_config("experimental")
        previous = CollectionSession(
            session_id="anterior", mode=config.mode, source=config.source,
            started_at=BASE_TIME, classification=config.classification,
        )
        with open_store(config) as store:
            store.create_session(previous)
            before = store.get_session(previous.session_id)
        summary, _, output = self._run([ScriptedConnection([put("/", None)])])
        self.assertEqual(self._session(previous.session_id), before)
        self.assertIsNone(before.ended_at)
        self.assertNotEqual(summary.session_id, previous.session_id)
        self.assertIsNotNone(self._session(summary.session_id).ended_at)
        self.assertIn("http://127.0.0.1:9000/", output[0])
        self.assertIn(str(config.storage_path), output[0])

    def test_storage_error_stops_and_finalizes(self) -> None:
        connection = ScriptedConnection(
            [put("/", {}), put("/C", bus(ts=1000)),
             patch("/", {"A": bus(ts=2000), "B": bus(ts=2000), "C": {"latitude": 999}})]
        )
        stop = threading.Event()
        connection.stop_event = stop
        outputs = []
        real_open = open_store

        class FailingStore:
            def __init__(self, store) -> None:
                self._store = store

            def __getattr__(self, name):
                return getattr(self._store, name)

            def record_telemetry(self, *args, **kwargs):
                if kwargs["bus_id"] == "B":
                    self.assert_a_written_in_transaction()
                    raise StorageError("fallo simulado del segundo vehículo")
                return self._store.record_telemetry(*args, **kwargs)

            def assert_a_written_in_transaction(self):
                if not self._store.list_telemetry(bus_id="A"):
                    raise AssertionError("No se escribió A antes de forzar el fallo.")

        with mock.patch(
            "collector.run.open_store",
            lambda config: FailingStore(real_open(config)),
        ):
            with self.assertRaises(StorageError):
                run_collector(
                    resolve_config("experimental"),
                    transport=ScriptedTransport([connection]),
                    clock=lambda: BASE_TIME,
                    sleep=lambda seconds: None,
                    output=outputs.append,
                    stop_event=stop,
                )

        session_id = outputs[0].split()[1]
        session = self._session(session_id)
        self.assertIsNotNone(session.ended_at)
        self.assertEqual([r.bus_id for r in self._telemetry(session_id)], ["C"])
        events = self._events(session_id)
        event_types = [event.event_type for event in events]
        self.assertIn("session_closed", event_types)
        self.assertIn("session_summary", event_types)
        self.assertNotIn("invalid_observations", event_types)
        summary = next(event.details for event in events if event.event_type == "session_summary")
        self.assertEqual(summary["telemetry_inserted"], 1)
        self.assertEqual(summary["invalid"], 0)

    def test_cli_reports_closure_failures_without_claiming_success(self) -> None:
        from collector.__main__ import main

        for fail_event in (True, False):
            with self.subTest(fail_event=fail_event):
                store = open_store(resolve_config("experimental"))
                proxy = mock.Mock(wraps=store)

                def record_event(session_id, event_type, timestamp, details):
                    if fail_event and event_type == "session_summary":
                        raise StorageError("fallo del evento de cierre")
                    return store.record_event(session_id, event_type, timestamp, details)

                def close():
                    store.close()
                    if not fail_event:
                        raise StorageError("fallo al cerrar el almacenamiento")

                proxy.record_event.side_effect = record_event
                proxy.close.side_effect = close
                connection = ScriptedConnection([], interrupt=True)

                def execute(config):
                    return run_collector(config, transport=ScriptedTransport([connection]),
                                         clock=lambda: BASE_TIME)

                out, err = io.StringIO(), io.StringIO()
                with (mock.patch("collector.run.open_store", return_value=proxy),
                      mock.patch("collector.__main__.run_collector", side_effect=execute),
                      contextlib.redirect_stdout(out), contextlib.redirect_stderr(err)):
                    self.assertEqual(main(["collect", "--mode", "experimental"]), 1)
                session_id = out.getvalue().split()[1]
                self.assertNotIn("cerrada", out.getvalue())
                self.assertIn("Error de almacenamiento", err.getvalue())
                self.assertNotIn("se cerró", err.getvalue())
                self.assertEqual(self._session(session_id).ended_at is None, fail_event)
                self.assertEqual(
                    "session_closed" in [e.event_type for e in self._events(session_id)],
                    not fail_event,
                )

    def test_cancel_event_stops_as_permission(self) -> None:
        connection = ScriptedConnection([_sse("cancel", None)])
        summary, _, _ = self._run([connection])
        self.assertEqual(summary.stopped_reason, "permission")
        self.assertEqual(summary.telemetry_inserted, 0)

    def test_permission_transport_error_stops_as_permission(self) -> None:
        connection = ScriptedConnection([], error=PermissionDeniedError("403"))
        summary, _, _ = self._run([connection])
        self.assertEqual(summary.stopped_reason, "permission")

    def test_protocol_error_stops(self) -> None:
        connection = ScriptedConnection([b"event: put\ndata: {invalid}\n\n"])
        summary, _, _ = self._run([connection])
        self.assertEqual(summary.stopped_reason, "protocol")

    def test_keyboard_interrupt_finalizes_and_propagates(self) -> None:
        connection = ScriptedConnection([], interrupt=True)
        stop = threading.Event()
        connection.stop_event = stop
        outputs = []
        with self.assertRaises(KeyboardInterrupt):
            run_collector(
                resolve_config("experimental"),
                transport=ScriptedTransport([connection]),
                clock=lambda: BASE_TIME,
                sleep=lambda seconds: None,
                output=outputs.append,
                stop_event=stop,
            )
        session_id = outputs[0].split()[1]
        self.assertIsNotNone(self._session(session_id).ended_at)

    def test_keep_alive_is_counted(self) -> None:
        connection = ScriptedConnection(
            [put("/", {"A": bus(ts=1000)}), _sse("keep-alive", None)]
        )
        summary, _, _ = self._run([connection])
        self.assertEqual(summary.keepalives, 1)
        self.assertEqual(summary.telemetry_inserted, 0)

    def test_unknown_event_is_counted(self) -> None:
        connection = ScriptedConnection(
            [put("/", {"A": bus(ts=1000)}), _sse("otro", {"x": 1})]
        )
        summary, _, _ = self._run([connection])
        self.assertEqual(summary.unknown_events, 1)

    def test_backoff_is_progressive_and_capped(self) -> None:
        self.assertEqual(
            [_backoff_seconds(attempt) for attempt in range(1, 9)],
            [1.0, 2.0, 4.0, 8.0, 16.0, 32.0, 60.0, 60.0],
        )

    def test_cli_rejects_missing_or_invalid_mode(self) -> None:
        from collector.__main__ import main

        for argv in (["collect"], ["collect", "--mode", "otro"]):
            with self.subTest(argv=argv):
                with contextlib.redirect_stderr(io.StringIO()):
                    with self.assertRaises(SystemExit) as ctx:
                        main(argv)
                self.assertEqual(ctx.exception.code, 2)


class CollectorFixtureIsolationTests(unittest.TestCase):
    def test_fixture_preserves_simulated_persistent_database(self) -> None:
        with tempfile.TemporaryDirectory() as persistent:
            directory = Path(persistent)
            sentinel = directory / "experimental.db"
            content = b"datos centinela, no pertenecen al fixture"
            sentinel.write_bytes(content)
            with mock.patch.object(config_module, "DATA_DIR", directory):
                test = CollectorRunTests("test_initial_snapshot_is_baseline_not_persisted")
                result = test.run()
                self.assertIs(config_module.DATA_DIR, directory)
            self.assertTrue(result.wasSuccessful(), (result.errors, result.failures))
            self.assertEqual(sentinel.read_bytes(), content)
            self.assertEqual(list(directory.iterdir()), [sentinel])


if __name__ == "__main__":
    unittest.main()
