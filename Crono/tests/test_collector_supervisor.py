import http.client
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stderr, redirect_stdout
from dataclasses import FrozenInstanceError
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

import crono.config as config_module
import crono.collector_lock as lock_module
from collector.__main__ import main as cli_main
from collector.run import ClosureStatus, StreamState, run_collector
from collector.sse import HTTPSTransport, PermissionDeniedError, StreamEnded, TransientStreamError
from crono.config import ConfigurationError, resolve_config
from crono.session import CollectionSession
from local_service.supervisor import (
    CollectorState, CollectorSupervisor, ControlConflict, RunFailure, StopResult, SupervisorConflict,
)
from storage import StorageError, open_store
from test_collector_run import ScriptedTransport, bus, put
from test_collector_sse import _FakeConnection, _FakeResponse

WAIT = 5


class GatedConnection:
    def __init__(self, *reads, close_error=None):
        self.reads = iter(reads)
        self.closed = False
        self.close_error = close_error

    def read(self, timeout):
        result = next(self.reads)
        return result() if callable(result) else result

    def close(self):
        self.closed = True
        if self.close_error:
            raise self.close_error


# Las dos entradas usan el mismo directorio temporal, en procesos distintos.
CLI_CHILD = """
import sys
from pathlib import Path
from unittest.mock import patch
import crono.config as config
from collector.__main__ import main
from collector.run import run_collector

directory = Path(sys.argv[1]).resolve()
assert directory != config.DATA_DIR.resolve()
config.DATA_DIR = directory

class Fixture:
    def connect(self, config, *, connect_timeout):
        assert config.storage_path.parent == directory
        return self
    def read(self, timeout):
        if sys.argv[3] == 'hold':
            (directory / 'cli-ready').touch()
            assert sys.stdin.readline().strip() == 'stop'
        raise KeyboardInterrupt
    def close(self):
        pass

with patch('collector.__main__.run_collector', lambda config: run_collector(config, transport=Fixture())):
    raise SystemExit(main(['collect', '--mode', sys.argv[2]]))
"""


class SupervisorTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name).resolve()
        self.assertNotEqual(self.directory, config_module.DATA_DIR.resolve())
        self.enterContext(mock.patch.object(config_module, "DATA_DIR", self.directory))
        self.enterContext(mock.patch(
            "collector.run.HTTPSTransport", side_effect=AssertionError("Se requiere transporte de prueba")
        ))

    def gate(self, result=b"", *, timeout=WAIT):
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def pause(*args, **kwargs):
            entered.set()
            if not release.wait(timeout):
                raise AssertionError("La prueba no liberó la operación a tiempo")
            if isinstance(result, Exception):
                raise result
            return result
        return entered, release, pause

    def start(self, supervisor, mode="experimental"):
        snapshot = supervisor.start(mode, expected_control_version=supervisor.status().control_version)
        self.assertEqual(snapshot.state, CollectorState.STARTING)
        self.addCleanup(self.clean_run, supervisor, snapshot.run.run_id)
        return snapshot.run.run_id

    def clean_run(self, supervisor, run_id):
        try:
            supervisor.request_stop(run_id)
        except SupervisorConflict as exc:
            if exc.code is ControlConflict.STALE_RUN:
                return
            if exc.code is not ControlConflict.CLOSE_UNCONFIRMED:
                raise
        self.assertTrue(supervisor.wait(run_id, WAIT))

    def wait_until(self, read, predicate):
        deadline = time.monotonic() + WAIT
        while True:
            value = read()
            if predicate(value):
                return value
            self.assertLess(time.monotonic(), deadline, value)
            time.sleep(0.005)

    def rows(self, statement, mode="experimental"):
        path = resolve_config(mode).storage_path
        self.assertEqual(path.parent, self.directory)
        with closing(sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)) as database:
            return database.execute(statement).fetchall()

    def assert_conflict(self, code, action):
        with self.assertRaises(SupervisorConflict) as failure:
            action()
        self.assertEqual(failure.exception.code, code)

    def test_normal_stop_preserves_previous_session_and_uses_immutable_snapshots(self):
        config = resolve_config("experimental")
        with open_store(config) as store:
            store.create_session(CollectionSession(
                "anterior", config.mode, config.source, datetime(2026, 1, 1, tzinfo=timezone.utc),
                config.classification,
            ))

        initial, baseline, deliver_baseline = self.gate(put("/", {}))
        reading, release, read = self.gate(put("/B", bus()))
        connection = GatedConnection(deliver_baseline, put("/A", bus()), read)
        supervisor = CollectorSupervisor(transport=ScriptedTransport([connection]))
        self.assertIsNone(supervisor.status().run)
        with self.assertRaises(ConfigurationError):
            self.start(supervisor, None)
        self.assertFalse((self.directory / ".collector.lock").exists())
        run_id = self.start(supervisor)
        self.assertTrue(initial.wait(WAIT))
        before = supervisor.status()
        self.assertEqual(before.stream_state, StreamState.SYNCHRONIZING)
        self.assertEqual(before.run.telemetry_inserted, 0)
        with self.assertRaises(FrozenInstanceError):
            before.run.session_id = "otro"
        baseline.set()
        self.assertTrue(reading.wait(WAIT))
        live = supervisor.status()
        self.assertEqual(live.state, CollectorState.RUNNING)
        self.assertEqual(live.stream_state, StreamState.CONNECTED)
        self.assertEqual(live.run.telemetry_inserted, 1)
        self.assertEqual(before.run.telemetry_inserted, 0)
        self.assertEqual(self.rows("SELECT COUNT(*) FROM telemetry"), [(1,)])
        self.assertEqual(supervisor.request_stop(run_id), StopResult.REQUESTED)
        self.assertEqual(supervisor.request_stop(run_id), StopResult.ALREADY_STOPPING)
        self.assertEqual(supervisor.status().state, CollectorState.STOPPING)
        self.assertFalse(supervisor.wait(run_id, 0))
        release.set()
        self.assertTrue(supervisor.wait(run_id, WAIT))
        done = supervisor.status()
        self.assertEqual((done.state, done.stream_state), (CollectorState.IDLE, StreamState.DISCONNECTED))
        self.assertEqual(done.run.closure, ClosureStatus.CONFIRMED)
        self.assertIsNotNone(done.run.ended_at)
        self.assertGreaterEqual(done.run.duration_ms, live.run.duration_ms)
        self.assertEqual(supervisor.status().run.duration_ms, done.run.duration_ms)
        self.assertEqual(done.run.validation_status.value, "pendiente")
        self.assertTrue(connection.closed)
        self.assertEqual(self.rows("SELECT bus_id FROM telemetry"), [("A",)])
        self.assertEqual(self.rows("SELECT ended_at FROM sessions WHERE id='anterior'"), [(None,)])
        self.assertEqual(self.rows("SELECT event_type FROM collection_events ORDER BY id")[-2:],
                         [("session_closed",), ("session_summary",)])
        self.assertEqual(supervisor.request_stop(run_id), StopResult.ALREADY_CLOSED)

    def test_simultaneous_start_and_stale_stop_protect_next_run(self):
        read_one, release_one, pause_one = self.gate(b"")
        read_two, release_two, pause_two = self.gate(b"")
        supervisor = CollectorSupervisor(transport=ScriptedTransport([
            GatedConnection(pause_one), GatedConnection(pause_two),
        ]))
        version = supervisor.status().control_version
        barrier = threading.Barrier(2)

        def attempt(mode):
            barrier.wait(WAIT)
            try:
                return supervisor.start(mode, expected_control_version=version).run.run_id
            except SupervisorConflict as exc:
                return exc.code

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(attempt, ["operativo", "experimental"]))
        self.assertIn(ControlConflict.STALE_VERSION, results)
        run_id = next(value for value in results if value is not ControlConflict.STALE_VERSION)
        self.addCleanup(self.clean_run, supervisor, run_id)
        self.assertTrue(read_one.wait(WAIT))
        self.assert_conflict(ControlConflict.BUSY, lambda: self.start(supervisor))
        supervisor.request_stop(run_id)
        release_one.set()
        self.assertTrue(supervisor.wait(run_id, WAIT))

        next_run = self.start(supervisor)
        self.assertTrue(read_two.wait(WAIT))
        self.assertNotEqual(next_run, run_id)
        self.assert_conflict(ControlConflict.STALE_RUN, lambda: supervisor.request_stop(run_id))
        self.assertEqual(supervisor.status().state, CollectorState.RUNNING)
        supervisor.request_stop(next_run)
        release_two.set()
        self.assertTrue(supervisor.wait(next_run, WAIT))

    def test_stop_during_open_creates_no_session_or_connection(self):
        opening, release, pause = self.gate()
        transport = ScriptedTransport([])
        supervisor = CollectorSupervisor(transport=transport)

        def blocked_open(config):
            pause()
            return open_store(config)

        with mock.patch("collector.run.open_store", side_effect=blocked_open):
            run_id = self.start(supervisor)
            self.assertTrue(opening.wait(WAIT))
            self.assertEqual(supervisor.request_stop(run_id), StopResult.REQUESTED)
            self.assertEqual(supervisor.status().state, CollectorState.STOPPING)
            release.set()
            self.assertTrue(supervisor.wait(run_id, WAIT))
        self.assertEqual(transport.connected, 0)
        self.assertEqual(self.rows("SELECT id FROM sessions"), [])
        self.assertEqual(supervisor.status().run.closure, ClosureStatus.NOT_CREATED)

    def test_stop_during_backoff_uses_event_instead_of_waiting_the_delay(self):
        cut = GatedConnection(put("/", {}), lambda: self.raise_error(StreamEnded("corte")))
        transport = ScriptedTransport([cut])
        supervisor = CollectorSupervisor(transport=transport)
        with mock.patch("collector.run._backoff_seconds", return_value=60):
            run_id = self.start(supervisor)
            state = self.wait_until(supervisor.status, lambda s: s.run.retry_in_ms is not None)
            self.assertEqual(state.run.interruptions, 1)
            started = time.monotonic()
            supervisor.request_stop(run_id)
            self.assertTrue(supervisor.wait(run_id, 2))
            print(f"\n[latencia backoff de 60 s simulado] {time.monotonic() - started:.3f} s", flush=True)
        self.assertEqual(transport.connected, 1)
        self.assertEqual(supervisor.status().run.closure, ClosureStatus.CONFIRMED)

    @staticmethod
    def raise_error(error):
        raise error

    def test_connection_failures_recover_only_after_baseline_and_record_permission_denial(self):
        waiting, release, read = self.gate(put("/", {}))
        connection = GatedConnection(read, lambda: self.raise_error(PermissionDeniedError("rechazado")))
        transport = mock.Mock()
        transport.connect.side_effect = [TransientStreamError("red"), connection]
        supervisor = CollectorSupervisor(transport=transport)
        with mock.patch("collector.run._backoff_seconds", return_value=0):
            run_id = self.start(supervisor)
            self.assertTrue(waiting.wait(WAIT))
            state = supervisor.status()
            self.assertEqual(state.stream_state, StreamState.SYNCHRONIZING)
            self.assertEqual((state.run.interruptions, state.run.resumed), (1, 0))
            release.set()
            self.assertTrue(supervisor.wait(run_id, WAIT))
        state = supervisor.status()
        self.assertEqual((state.state, state.stream_state), (CollectorState.FAILED, StreamState.FAILED))
        self.assertEqual(state.run.failure, RunFailure.PERMISSION)
        self.assertEqual((state.run.interruptions, state.run.resumed), (1, 1))
        self.assertEqual(state.run.closure, ClosureStatus.CONFIRMED)
        self.assertIn(("stream_resumed",), self.rows("SELECT event_type FROM collection_events"))

    def test_stop_during_storage_transaction_waits_for_commit_and_counts_it_once(self):
        started, release, pause = self.gate()
        connection = GatedConnection(put("/", {}), put("/A", bus()))
        supervisor = CollectorSupervisor(transport=ScriptedTransport([connection]))

        def instrument(config):
            store = open_store(config)
            record = store.record_telemetry

            def write(*args, **kwargs):
                result = record(*args, **kwargs)
                pause()
                return result

            store.record_telemetry = write
            return store

        with mock.patch("collector.run.open_store", side_effect=instrument):
            run_id = self.start(supervisor)
            self.assertTrue(started.wait(WAIT))
            self.assertEqual(supervisor.status().run.telemetry_inserted, 0)
            self.assertEqual(self.rows("SELECT COUNT(*) FROM telemetry"), [(0,)])
            supervisor.request_stop(run_id)
            release.set()
            self.assertTrue(supervisor.wait(run_id, WAIT))
        self.assertEqual(supervisor.status().run.telemetry_inserted, 1)
        self.assertEqual(self.rows("SELECT COUNT(*) FROM telemetry"), [(1,)])

    def test_storage_error_rolls_back_new_observations_and_closes_session(self):
        connection = GatedConnection(put("/", {}), put("/", {"A": bus(), "B": bus()}))
        supervisor = CollectorSupervisor(transport=ScriptedTransport([connection]))

        def instrument(config):
            store = open_store(config)
            record = store.record_telemetry

            def write(*args, **kwargs):
                result = record(*args, **kwargs)
                if kwargs["bus_id"] == "B":
                    raise StorageError("fallo simulado")
                return result

            store.record_telemetry = write
            return store

        with mock.patch("collector.run.open_store", side_effect=instrument):
            run_id = self.start(supervisor)
            self.assertTrue(supervisor.wait(run_id, WAIT))
        self.assertEqual(supervisor.status().run.failure, RunFailure.STORAGE)
        self.assertEqual(supervisor.status().run.telemetry_inserted, 0)
        self.assertEqual(supervisor.status().run.closure, ClosureStatus.CONFIRMED)
        self.assertEqual(self.rows("SELECT COUNT(*) FROM telemetry"), [(0,)])

    def test_failed_close_is_unconfirmed_and_releases_lock_after_finalizer(self):
        reading, release_read, read = self.gate(b"")
        closing_store, release_close, close = self.gate(StorageError("falló el cierre"))
        supervisor = CollectorSupervisor(transport=ScriptedTransport([GatedConnection(read)]))

        def instrument(config):
            store = open_store(config)
            original = store.close

            def fail_close():
                original()
                close()

            store.close = fail_close
            return store

        with mock.patch("collector.run.open_store", side_effect=instrument):
            run_id = self.start(supervisor)
            self.assertTrue(reading.wait(WAIT))
            supervisor.request_stop(run_id)
            release_read.set()
            self.assertTrue(closing_store.wait(WAIT))
            self.assertEqual(supervisor.status().state, CollectorState.STOPPING)
            other = CollectorSupervisor(transport=ScriptedTransport([]))
            self.assert_conflict(ControlConflict.EXTERNAL_BUSY, lambda: self.start(other, "operativo"))
            release_close.set()
            self.assertTrue(supervisor.wait(run_id, WAIT))
        state = supervisor.status()
        self.assertEqual(state.state, CollectorState.FAILED)
        self.assertEqual(state.run.failure, RunFailure.STORAGE)
        self.assertEqual(state.run.closure, ClosureStatus.UNCONFIRMED)
        self.assertIsNone(state.run.ended_at)
        self.assertIsNotNone(self.rows("SELECT ended_at FROM sessions")[0][0])
        self.assert_conflict(ControlConflict.CLOSE_UNCONFIRMED, lambda: supervisor.request_stop(run_id))
        with lock_module.collection_lock(resolve_config("operativo")):
            pass

    def test_finalization_rollback_remains_open_after_supervisor_restart(self):
        reading, release, read = self.gate(b"")
        supervisor = CollectorSupervisor(transport=ScriptedTransport([GatedConnection(read)]))

        def instrument(config):
            store = open_store(config)
            record = store.record_event

            def write(session_id, event_type, timestamp, details):
                if event_type == "session_summary":
                    raise StorageError("falló el resumen")
                return record(session_id, event_type, timestamp, details)

            store.record_event = write
            return store

        with mock.patch("collector.run.open_store", side_effect=instrument):
            run_id = self.start(supervisor)
            self.assertTrue(reading.wait(WAIT))
            supervisor.request_stop(run_id)
            release.set()
            self.assertTrue(supervisor.wait(run_id, WAIT))
        self.assertEqual(supervisor.status().state, CollectorState.FAILED)
        self.assertEqual(supervisor.status().run.closure, ClosureStatus.UNCONFIRMED)
        self.assertEqual(self.rows("SELECT ended_at FROM sessions"), [(None,)])
        self.assertEqual(self.rows("SELECT event_type FROM collection_events"), [("session_started",)])
        restarted = CollectorSupervisor(transport=ScriptedTransport([]))
        self.assertEqual(restarted.status().state, CollectorState.IDLE)
        self.assertIsNone(restarted.status().run)
        self.assertNotEqual(restarted.status().control_version, supervisor.status().control_version)
        self.assertEqual(self.rows("SELECT ended_at FROM sessions"), [(None,)])

    def test_failed_stream_close_does_not_claim_success(self):
        reading, release, read = self.gate(b"")
        connection = GatedConnection(read, close_error=OSError("falló cierre SSE"))
        supervisor = CollectorSupervisor(transport=ScriptedTransport([connection]))
        run_id = self.start(supervisor)
        self.assertTrue(reading.wait(WAIT))
        supervisor.request_stop(run_id)
        release.set()
        self.assertTrue(supervisor.wait(run_id, WAIT))
        state = supervisor.status()
        self.assertEqual((state.state, state.stream_state), (CollectorState.FAILED, StreamState.FAILED))
        self.assertEqual(state.run.closure, ClosureStatus.UNCONFIRMED)
        self.assertEqual(state.run.failure, RunFailure.STREAM_CLOSE)
        self.assertIsNotNone(self.rows("SELECT ended_at FROM sessions")[0][0])

    def check_permission_and_close_failure(self, response, detail):
        connection = _FakeConnection(response)
        with mock.patch.object(connection, "close", side_effect=OSError("cierre HTTP")) as close:
            transport = HTTPSTransport(connection_factory=lambda *_: connection)
            supervisor = CollectorSupervisor(transport=transport)
            run_id = self.start(supervisor)
            self.assertTrue(supervisor.wait(run_id, WAIT))
        state = supervisor.status()
        self.assertEqual(state.state, CollectorState.FAILED)
        with self.subTest(check="cierre"):
            self.assertEqual(state.run.closure, ClosureStatus.UNCONFIRMED)
            self.assertIsNone(state.run.ended_at)
        with self.subTest(check="stop repetido"):
            self.assert_conflict(ControlConflict.CLOSE_UNCONFIRMED, lambda: supervisor.request_stop(run_id))
        with self.subTest(check="diagnóstico visible"):
            self.assertEqual(state.run.failure, RunFailure.PERMISSION)
        with self.subTest(check="diagnóstico durable"):
            failures = self.rows("SELECT details FROM collection_events WHERE event_type='stream_failed'")
            self.assertEqual([json.loads(row[0]) for row in failures], [{"reason": "permission", "detail": detail}])
        self.assertTrue(state.run.stream_close_failed)
        [(summary,)] = self.rows("SELECT details FROM collection_events WHERE event_type='session_summary'")
        self.assertEqual(json.loads(summary)["stopped_reason"], "permission")
        self.assertIs(json.loads(summary)["stream_close_failed"], True)
        self.assertTrue(response.closed)
        close.assert_called_once()

    def test_http_403_with_failed_cleanup_is_not_confirmed(self):
        self.check_permission_and_close_failure(_FakeResponse(403), "PermissionDeniedError")

    def test_sse_cancel_with_failed_cleanup_preserves_permission_event(self):
        self.check_permission_and_close_failure(
            _FakeResponse(200, {"Content-Type": "text/event-stream"}, [b"event: cancel\ndata: null\n\n"]),
            "StreamCancelled",
        )

    def test_cli_reports_both_permission_and_cleanup_failure(self):
        connection = _FakeConnection(_FakeResponse(403))
        transport = HTTPSTransport(connection_factory=lambda *_: connection)
        stdout, stderr = io.StringIO(), io.StringIO()
        with (mock.patch.object(connection, "close", side_effect=OSError("cierre HTTP")),
              mock.patch("collector.__main__.run_collector", side_effect=lambda config: run_collector(
                  config, transport=transport,
              )), redirect_stdout(stdout), redirect_stderr(stderr)):
            self.assertEqual(cli_main(["collect", "--mode", "experimental"]), 1)
        self.assertIn("HTTP 403", stdout.getvalue())
        self.assertNotIn(" cerrada", stdout.getvalue())
        self.assertIn("No se pudo confirmar el cierre", stderr.getvalue())
        with lock_module.collection_lock(resolve_config("operativo")):
            pass

    def test_stop_during_failed_cleanup_keeps_original_connection_failure(self):
        for delivered in (False, True):
            for stopping in (False, True):
                with self.subTest(delivered=delivered, stopping=stopping):
                    entered, release, pause = self.gate()

                    def close():
                        pause()
                        raise OSError("cierre HTTP")

                    if delivered:
                        connection = GatedConnection(
                            lambda: self.raise_error(TransientStreamError("corte"))
                        )
                        attempts = []

                        def connect(config, *, connect_timeout):
                            attempts.append(config)
                            return connection

                        transport = mock.Mock()
                        transport.connect.side_effect = connect
                    else:
                        connection = _FakeConnection(_FakeResponse(503))
                        attempts = []

                        def factory(*_):
                            attempts.append(connection)
                            return connection

                        transport = HTTPSTransport(connection_factory=factory)
                    with mock.patch.object(connection, "close", side_effect=close) as close_mock:
                        supervisor = CollectorSupervisor(transport=transport)
                        run_id = self.start(supervisor)
                        self.assertTrue(entered.wait(WAIT))
                        if stopping:
                            self.assertIn(
                                supervisor.request_stop(run_id),
                                (StopResult.REQUESTED, StopResult.ALREADY_STOPPING),
                            )
                        release.set()
                        self.assertTrue(supervisor.wait(run_id, WAIT))

                    state = supervisor.status()
                    self.assertEqual(state.state, CollectorState.FAILED)
                    self.assertEqual(state.run.failure, RunFailure.CONNECTION)
                    self.assertEqual(state.run.closure, ClosureStatus.UNCONFIRMED)
                    self.assertTrue(state.run.stream_close_failed)
                    session_id = state.run.session_id
                    failures = [
                        json.loads(details)
                        for (details,) in self.rows(
                            "SELECT details FROM collection_events "
                            "WHERE event_type='stream_failed' "
                            f"AND session_id='{session_id}'"
                        )
                    ]
                    self.assertEqual(
                        failures,
                        [{"reason": "connection", "detail": "TransientStreamError"}],
                    )
                    [(summary,)] = self.rows(
                        "SELECT details FROM collection_events "
                        "WHERE event_type='session_summary' "
                        f"AND session_id='{session_id}'"
                    )
                    summary = json.loads(summary)
                    self.assertEqual(summary["stopped_reason"], "connection")
                    self.assertIs(summary["stream_close_failed"], True)
                    self.assertEqual(len(attempts), 1)
                    close_mock.assert_called_once()
                    self.assert_conflict(
                        ControlConflict.CLOSE_UNCONFIRMED,
                        lambda: supervisor.request_stop(run_id),
                    )

    def test_failed_thread_start_releases_reservation_and_keeps_version(self):
        supervisor = CollectorSupervisor(transport=ScriptedTransport([]))
        before = supervisor.status()
        with mock.patch("local_service.supervisor.Thread.start", side_effect=RuntimeError("sin hilo")):
            with self.assertRaisesRegex(RuntimeError, "sin hilo"):
                self.start(supervisor)
        self.assertEqual(supervisor.status(), before)
        self.assertFalse(resolve_config("experimental").storage_path.exists())

    @unittest.skipUnless(os.name == "nt", "evidencia de msvcrt en Windows")
    def test_windows_status_in_flight_does_not_block_legitimate_cli_start(self):
        with lock_module.collection_lock(resolve_config("experimental")):
            pass  # Deja el archivo auxiliar, sin dueño.
        supervisor = CollectorSupervisor(transport=ScriptedTransport([]))
        ready, release = threading.Event(), threading.Event()
        original_lock = lock_module._lock_file
        original_snapshot = supervisor._snapshot

        def pause_status():
            ready.set()
            if not release.wait(WAIT * 2):
                raise AssertionError("El proceso de prueba no completó su inicio")

        def watch_lock(descriptor):
            original_lock(descriptor)
            pause_status()  # Reproducción: si status reserva, pausa con el byte tomado.

        def watch_snapshot():
            snapshot = original_snapshot()
            if not ready.is_set():
                pause_status()  # Sin reserva, pausa antes de devolver el snapshot.
            return snapshot

        command = [sys.executable, "-B", "-c", CLI_CHILD, str(self.directory), "operativo", "try"]
        with (mock.patch.object(lock_module, "_lock_file", side_effect=watch_lock) as lock,
              mock.patch.object(supervisor, "_snapshot", side_effect=watch_snapshot),
              ThreadPoolExecutor(max_workers=1) as pool):
            pending = pool.submit(supervisor.status)
            try:
                self.assertTrue(ready.wait(WAIT))
                started = subprocess.run(command, cwd=Path(__file__).resolve().parents[1],
                                         capture_output=True, text=True, timeout=WAIT, check=False)
                self.assertEqual(started.returncode, 130, started.stderr)
            finally:
                release.set()
            self.assertIsNone(pending.result(WAIT).external_busy)
            lock.assert_not_called()
        self.assertEqual(self.rows("SELECT COUNT(*) FROM sessions WHERE ended_at IS NOT NULL", "operativo"), [(1,)])

    @unittest.skipUnless(os.name == "nt", "evidencia de msvcrt en Windows")
    def test_windows_cli_and_supervisor_exclude_each_other_in_both_directions(self):
        command = [sys.executable, "-B", "-c", CLI_CHILD, str(self.directory)]
        root = Path(__file__).resolve().parents[1]
        read_active, release, read = self.gate(b"", timeout=15)
        supervisor = CollectorSupervisor(transport=ScriptedTransport([GatedConnection(read)]))
        run_id = self.start(supervisor)
        self.assertTrue(read_active.wait(WAIT))
        rejected = subprocess.run([*command, "operativo", "try"], cwd=root, capture_output=True,
                                  text=True, timeout=WAIT, check=False)
        self.assertEqual(rejected.returncode, 1, rejected.stderr)
        self.assertIn("Ya se", rejected.stderr)
        self.assertFalse(resolve_config("operativo").storage_path.exists())
        supervisor.request_stop(run_id)
        release.set()
        self.assertTrue(supervisor.wait(run_id, WAIT))

        with subprocess.Popen([*command, "operativo", "hold"], cwd=root, stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as child:
            try:
                self.wait_until(lambda: (self.directory / "cli-ready").exists(), bool)
                self.assertIsNone(supervisor.status().external_busy)
                self.assert_conflict(ControlConflict.EXTERNAL_BUSY, lambda: self.start(supervisor))
            finally:
                output, errors = child.communicate("stop\n", timeout=WAIT)
        self.assertEqual(child.returncode, 130, (output, errors))
        self.assertIn("Recopilaci", errors)
        self.assertIn("interrumpida", errors)
        self.assertIsNone(supervisor.status().external_busy)
        with lock_module.collection_lock(resolve_config("experimental")):
            pass
        self.assertTrue((self.directory / ".collector.lock").exists())
        self.assertEqual(self.rows("SELECT COUNT(*) FROM sessions WHERE ended_at IS NOT NULL", "operativo"), [(1,)])
        self.assertEqual(self.rows("SELECT COUNT(*) FROM sessions"), [(1,)])

    def test_loopback_sse_stop_waits_for_inflight_tcp_read(self):
        silent_timeout = os.environ.get("CRONO_MEASURE_SILENT_STOP") == "1"
        entered, release = threading.Event(), threading.Event()

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                self.wfile.write(put("/", {}))
                if release.wait(70 if silent_timeout else WAIT):
                    try:
                        self.wfile.write(put("/A", bus()))
                    except OSError:
                        pass

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            server.timeout = WAIT
            worker = threading.Thread(target=server.handle_request)
            worker.start()
            seen_timeouts = []
            original_connect = HTTPSTransport.connect

            class ObservedTransport(HTTPSTransport):
                def connect(self, config, *, connect_timeout):
                    connection = original_connect(self, config, connect_timeout=connect_timeout)
                    read = connection.read

                    def observe(timeout):
                        seen_timeouts.append(timeout)
                        if len(seen_timeouts) == 2:
                            entered.set()
                        return read(timeout)

                    connection.read = observe
                    return connection

            def connect(host, port, timeout, use_tls):
                self.assertEqual((host, port, use_tls), ("127.0.0.1", 9000, False))
                return http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=timeout)

            supervisor = CollectorSupervisor(transport=ObservedTransport(connection_factory=connect))
            try:
                run_id = self.start(supervisor)
                self.assertTrue(entered.wait(WAIT))
                self.assertEqual(supervisor.status().stream_state, StreamState.CONNECTED)
                self.assertEqual(seen_timeouts, [60.0, 60.0])
                start = time.monotonic()
                supervisor.request_stop(run_id)
                self.assertFalse(supervisor.wait(run_id, 0.2))
                if not silent_timeout:
                    release.set()
                self.assertTrue(supervisor.wait(run_id, 67 if silent_timeout else WAIT))
                elapsed = time.monotonic() - start
                print(f"\n[latencia SSE TCP loopback, silencio={silent_timeout}] {elapsed:.3f} s", flush=True)
                self.assertEqual(supervisor.status().run.closure, ClosureStatus.CONFIRMED)
                self.assertEqual(self.rows("SELECT COUNT(*) FROM telemetry"), [(0,)])
            finally:
                release.set()
                worker.join(WAIT)
                self.assertFalse(worker.is_alive())
