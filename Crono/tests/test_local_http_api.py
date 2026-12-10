import http.client
import io
import json
import socket
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stderr
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock, patch

from collector.sse import PermissionDeniedError
from crono import config
from crono.collector_lock import collection_lock
from crono.session import CollectionSession
from local_service.auth import AccessDenied, AuthorizationUnavailable, FirebaseAdminAuthorization, InvalidToken
from local_service.http_api import BASE, CronoHTTPServer
from local_service.supervisor import CollectorSupervisor
from storage import StorageError, open_store
from test_collector_run import ScriptedTransport, bus, put
from test_collector_supervisor import GatedConnection
from test_local_auth import NOW, response, token

ORIGIN = "http://127.0.0.1:5175"
STARTED = datetime(2026, 1, 1, tzinfo=timezone.utc)
WAIT = 5


class LoopbackTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.assertNotEqual(self.directory, config.DATA_DIR.resolve())
        self.enterContext(patch.object(config, "DATA_DIR", self.directory))
        self.enterContext(patch("collector.run.HTTPSTransport", side_effect=AssertionError("Solo fuentes de prueba")))
        self.verify = Mock(return_value=True)
        self.transport = ScriptedTransport([])
        self.supervisor = CollectorSupervisor(transport=self.transport)

    def launch(self, *, authorize=None, max_workers=8):
        self.server = CronoHTTPServer(self.supervisor, authorize=authorize or self.verify,
                                      central_origin=ORIGIN, max_workers=max_workers)
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        self.addCleanup(thread.join, WAIT)
        self.addCleanup(self.server.shutdown)
        self.addCleanup(self.stop_active)

    def stop_active(self):
        run = self.supervisor.status().run
        if run and self.supervisor.status().state in ("starting", "running", "stopping"):
            self.supervisor.request_stop(run.run_id)
            self.assertTrue(self.supervisor.wait(run.run_id, WAIT))

    def request(self, path, *, method="GET", body=None, headers=None):
        common = {"Authorization": "Bearer request-token-fixture"}
        if method == "POST":
            common.update({"Origin": ORIGIN, "Content-Type": "application/json"})
        for key, value in (headers or {}).items():
            if value is None:
                common.pop(key, None)
            else:
                common[key] = value
        if isinstance(body, dict):
            body = json.dumps(body)
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=WAIT)) as client:
            client.request(method, BASE + path, body, common)
            with closing(client.getresponse()) as result:
                response_body = result.read()
                self.assertEqual(result.getheader("Cache-Control"), "no-store")
                self.assertIsNone(result.getheader("Access-Control-Allow-Origin"))
                return result.status, json.loads(response_body) if response_body else None

    def post(self, path, body):
        return self.request(path, method="POST", body=body)

    def status(self):
        code, snapshot = self.request("/status")
        self.assertEqual(code, 200)
        return snapshot

    def arm_stream(self, *, close_error=None):
        reading, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def hold_read():
            reading.set()
            if not release.wait(WAIT):
                raise AssertionError("La prueba no liberó la lectura")
            return b""

        self.transport._connections.append(GatedConnection(
            put("/", {}), put("/fixture-bus-private", bus()), hold_read, close_error=close_error,
        ))
        return reading, release

    def session(self, store, cfg, identifier):
        store.create_session(CollectionSession(identifier, cfg.mode, cfg.source, STARTED, cfg.classification),
                             notes="fixture-private-note")

    def test_status_is_read_only_and_reports_idle_with_unknown_external_busy(self):
        self.launch()
        status = self.status()
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        self.assertEqual((status["state"], status["streamState"]), ("idle", "disconnected"))
        self.assertIsNone(status["external_busy"])
        self.assertIsNone(status["run"])
        self.assertEqual(self.transport.connected, 0)
        self.assertEqual(list(self.directory.iterdir()), [])

    def test_authorization_missing_invalid_foreign_nonadmin_revoked_and_outage(self):
        identity = {"users": [{"localId": "fixture-user"}]}
        factory = Mock(side_effect=[response(400, {"error": {"message": "INVALID_ID_TOKEN"}}),
                                    response(200, identity), response(200, None),
                                    response(200, identity), response(200, {"private-profile": True}),
                                    response(200, identity), response(401, None), TimeoutError("private-outage")])
        verify = FirebaseAdminAuthorization("fixture-api-key", connection_factory=factory, clock=lambda: NOW)
        self.launch(authorize=verify)
        version = self.supervisor.status().control_version
        tests = [(None, 401, "authentication_required"), ("garbage", 401, "invalid_token"),
                 (token(project="demo-other"), 401, "invalid_token"), (token(), 401, "invalid_token"),
                 (token(), 403, "access_denied"), (token(), 200, None),
                 (token(), 403, "access_denied"), (token(), 503, "authorization_unavailable")]
        for credential, expected, error in tests:
            with self.subTest(expected=expected, error=error):
                header = {"Authorization": None if credential is None else f"Bearer {credential}"}
                actual, payload = self.request("/status", headers=header)
                self.assertEqual(actual, expected)
                if error:
                    self.assertEqual(payload, {"error": error})
                else:
                    self.assertEqual(payload["controlVersion"], version)
                    self.assertNotIn("private-profile", json.dumps(payload))
        self.assertEqual(factory.call_count, 8)
        self.assertEqual(list(self.directory.iterdir()), [])

    def test_all_four_routes_authorize_before_access_or_mutation(self):
        self.launch()
        version = self.supervisor.status().control_version
        for failure, status in ((InvalidToken, 401), (AccessDenied, 403), (AuthorizationUnavailable, 503)):
            self.verify.side_effect = failure
            for method, path, body in (
                ("GET", "/status", None), ("GET", "/sessions?mode=operativo", None),
                ("POST", "/runs", {"mode": "experimental", "expectedControlVersion": version}),
                ("POST", f"/runs/{'0' * 32}/stop", {}),
            ):
                self.assertEqual(self.request(path, method=method, body=body)[0], status)
        self.verify.side_effect = None
        self.verify.return_value = False
        self.assertEqual(self.request("/status")[0], 503)
        self.assertEqual(self.supervisor.status().control_version, version)
        self.assertEqual(list(self.directory.iterdir()), [])

    def test_host_origin_and_fetch_metadata_are_enforced_without_cors(self):
        self.launch()
        for headers, code in (
            ({"Host": "untrusted.test"}, "host_denied"),
            ({"Origin": "http://127.0.0.1:5176"}, "origin_denied"),
            ({"Origin": "null"}, "origin_denied"),
            ({"Sec-Fetch-Site": "cross-site"}, "origin_denied"),
            ({"Sec-Fetch-Site": "same-site"}, "origin_denied"),
            ({"Origin": None}, "origin_denied"),
        ):
            with self.subTest(headers=headers):
                self.assertEqual(self.request("/runs", method="POST", body={}, headers=headers), (403, {"error": code}))
        self.assertEqual(self.request("/status", headers={"Origin": "https://untrusted.test"})[0], 403)
        self.verify.assert_not_called()
        self.assertEqual(self.request("/status", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})[0], 200)
        for origin in ("http://localhost:5175", "https://127.0.0.1:5175", f"{ORIGIN}/", "http://127.0.0.1:99999"):
            with self.assertRaises(ValueError):
                CronoHTTPServer(self.supervisor, authorize=self.verify, central_origin=origin)

    def test_methods_and_invalid_http_bodies_never_start_collection(self):
        self.launch()
        version = self.status()["controlVersion"]
        for method in ("PUT", "DELETE", "OPTIONS", "HEAD", "PATCH", "CONNECT"):
            self.assertEqual(self.request("/runs", method=method)[0], 405)
        self.assertEqual(self.request("/unknown")[0], 404)
        for body, headers, expected in (
            ({}, {"Content-Type": "text/plain"}, 415),
            ("[]", {}, 400), ("{", {}, 400), ('{"mode":"experimental","mode":"operativo"}', {}, 400),
            (" " * 1025, {}, 413), ("{}", {"Transfer-Encoding": "chunked"}, 400),
            ("{}", {"Expect": "100-continue"}, 400), ("{}", {"Content-Length": "-1"}, 400),
        ):
            self.assertEqual(self.request("/runs", method="POST", body=body, headers=headers)[0], expected)
        self.assertEqual(self.request("/status", body="{}")[0], 400)
        self.assertEqual(self.post("/runs", {"expectedControlVersion": version})[0], 400)
        self.assertEqual(self.post("/runs", {"mode": "experimental"})[0], 400)
        self.assertEqual(self.post("/runs", {"mode": "experimental", "expectedControlVersion": version,
                                             "source": "ignored.invalid"})[0], 400)
        self.assertEqual(self.supervisor.status().control_version, version)
        self.assertEqual(list(self.directory.iterdir()), [])

    def test_duplicate_host_or_authorization_and_ambiguous_targets_are_rejected(self):
        self.launch()
        port = self.server.server_port
        for target, extra in ((BASE + "/status", f"Host: 127.0.0.1:{port}\r\n"),
                              (BASE + "/status", "Authorization: Bearer second-fixture\r\n"),
                              ("//" + BASE.lstrip("/") + "/status", ""),
                              (ORIGIN + BASE + "/status", "")):
            with closing(socket.create_connection(("127.0.0.1", port), timeout=WAIT)) as raw:
                raw.sendall((f"GET {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
                             f"Authorization: Bearer fixture\r\n{extra}\r\n").encode())
                with closing(http.client.HTTPResponse(raw)) as result:
                    result.begin()
                    self.assertEqual(result.status, 400)
                    self.assertEqual(json.loads(result.read()), {"error": "invalid_request"})
        self.verify.assert_not_called()

    def test_request_capacity_is_bounded_while_authorization_is_blocked(self):
        entered, release = threading.Event(), threading.Event()

        def verify(_):
            entered.set()
            return release.wait(WAIT)

        self.launch(authorize=verify, max_workers=1)
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.request, "/status")
            try:
                self.assertTrue(entered.wait(WAIT))
                self.assertEqual(self.request("/status"), (503, {"error": "service_busy"}))
            finally:
                release.set()
            self.assertEqual(first.result(WAIT)[0], 200)

    def test_incomplete_body_times_out_without_authorizing_or_mutating(self):
        with patch("local_service.http_api._REQUEST_TIMEOUT", 0.15):
            self.launch()
            port = self.server.server_port
            with closing(socket.create_connection(("127.0.0.1", port), timeout=WAIT)) as raw:
                raw.sendall((f"POST {BASE}/runs HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: {ORIGIN}\r\n"
                             "Content-Type: application/json\r\nContent-Length: 99\r\n"
                             "Authorization: Bearer fixture\r\n\r\n{").encode())
                with closing(http.client.HTTPResponse(raw)) as result:
                    result.begin()
                    self.assertIn(result.status, (400, 408))
        self.verify.assert_not_called()
        self.assertEqual(list(self.directory.iterdir()), [])

    def test_simultaneous_start_and_stop_responses_match_real_supervisor_states(self):
        self.launch()
        reading, release = self.arm_stream()
        version = self.status()["controlVersion"]
        barrier = threading.Barrier(2)

        def start():
            barrier.wait(WAIT)
            return self.post("/runs", {"mode": "experimental", "expectedControlVersion": version})

        with ThreadPoolExecutor(max_workers=2) as pool:
            try:
                calls = [pool.submit(start) for _ in range(2)]
                accepted, denied = sorted(future.result(WAIT) for future in calls)
                self.assertEqual(denied, (409, {"error": "stale_version"}))
                code, starting = accepted
                self.assertEqual((code, starting["state"], starting["run"]["sessionId"]), (202, "starting", None))
                run_id = starting["run"]["runId"]
                self.assertTrue(reading.wait(WAIT))
                live = self.status()
                self.assertEqual((live["state"], live["streamState"], live["run"]["telemetryInserted"]),
                                 ("running", "connected", 1))
                self.assertEqual(self.post("/runs", {"mode": "operativo", "expectedControlVersion": live["controlVersion"]}),
                                 (409, {"error": "busy"}))
                self.assertEqual(self.post(f"/runs/{'0' * 32}/stop", {}), (409, {"error": "stale_run"}))
                self.assertEqual(self.post(f"/runs/{run_id}/stop", {"mode": "experimental"})[0], 400)
                self.assertEqual(self.post(f"/runs/{run_id}/stop", {}), (202, {"runId": run_id, "result": "requested"}))
                self.assertEqual(self.post(f"/runs/{run_id}/stop", {})[1]["result"], "already_stopping")
                self.assertEqual(self.status()["state"], "stopping")
                payload = self.request("/sessions?mode=experimental")[1]
                self.assertEqual(payload["sessions"][0]["closure"], "open")
                self.assertEqual(payload["sessions"][0]["startedAt"], live["run"]["startedAt"])
                self.assertNotIn("fixture-bus-private", json.dumps(payload))
            finally:
                release.set()
        self.assertTrue(self.supervisor.wait(run_id, WAIT))
        self.assertEqual(self.status()["run"]["closure"], "confirmed")
        self.assertEqual(self.post(f"/runs/{run_id}/stop", {}), (200, {"runId": run_id, "result": "already_closed"}))

    def test_start_conflicting_with_real_lock_keeps_occupancy_unknown(self):
        self.launch()
        version = self.status()["controlVersion"]
        with collection_lock(config.resolve_config("operativo")):
            self.assertEqual(self.post("/runs", {"mode": "experimental", "expectedControlVersion": version}),
                             (409, {"error": "external_busy"}))
            self.assertIsNone(self.status()["external_busy"])
        self.assertEqual(self.supervisor.status().control_version, version)
        self.assertFalse(config.resolve_config("experimental").storage_path.exists())

    def test_unconfirmed_close_is_conflict_and_visible_in_history(self):
        self.launch()
        reading, release = self.arm_stream(close_error=OSError("private-local/path"))
        try:
            _, started = self.post("/runs", {"mode": "experimental", "expectedControlVersion": self.status()["controlVersion"]})
            run_id = started["run"]["runId"]
            self.assertTrue(reading.wait(WAIT))
            self.assertEqual(self.post(f"/runs/{run_id}/stop", {})[0], 202)
        finally:
            release.set()
        self.assertTrue(self.supervisor.wait(run_id, WAIT))
        snapshot = self.status()
        self.assertEqual((snapshot["state"], snapshot["run"]["closure"]), ("failed", "unconfirmed"))
        self.assertTrue(snapshot["run"]["streamCloseFailed"])
        self.assertEqual(self.post(f"/runs/{run_id}/stop", {}), (409, {"error": "close_unconfirmed"}))
        _, history = self.request("/sessions?mode=experimental")
        self.assertEqual(history["sessions"][0]["closure"], "unconfirmed")
        self.assertTrue(history["sessions"][0]["streamCloseFailed"])
        self.assertNotIn("private-local", json.dumps([snapshot, history]))
        # La evidencia persistida del fallo SSE sobrevive a la pérdida del supervisor.
        self.server.supervisor = self.supervisor = CollectorSupervisor(transport=ScriptedTransport([]))
        _, restored = self.request("/sessions?mode=experimental")
        self.assertEqual(restored["sessions"][0]["closure"], "unconfirmed")
        self.assertTrue(restored["sessions"][0]["streamCloseFailed"])

    def test_storage_close_failure_never_confirms_history_after_supervisor_loss(self):
        self.launch()
        real_open = open_store

        def faulting_open(run_config):
            store = real_open(run_config)
            close = store.close

            def fail_close():
                close()
                raise StorageError("fixture close failure after commit")

            store.close = fail_close
            return store

        reading, release = self.arm_stream()
        with patch("collector.run.open_store", side_effect=faulting_open):
            code, started = self.post("/runs", {"mode": "experimental",
                                                "expectedControlVersion": self.status()["controlVersion"]})
            self.assertEqual(code, 202)
            run_id = started["run"]["runId"]
            try:
                self.assertTrue(reading.wait(WAIT))
                self.assertEqual(self.post(f"/runs/{run_id}/stop", {})[0], 202)
            finally:
                release.set()
            self.assertTrue(self.supervisor.wait(run_id, WAIT))
        snapshot = self.status()
        self.assertEqual((snapshot["state"], snapshot["run"]["failure"], snapshot["run"]["closure"]),
                         ("failed", "storage", "unconfirmed"))
        self.assertEqual(self.post(f"/runs/{run_id}/stop", {}), (409, {"error": "close_unconfirmed"}))
        _, before = self.request("/sessions?mode=experimental")
        before_row = before["sessions"][0]
        self.assertEqual((before_row["closure"], before_row["streamCloseFailed"]), ("unconfirmed", False))
        self.assertIsNotNone(before_row["endedAt"])
        # Sin supervisor afín, la fila persistida no acredita un cierre correcto.
        self.server.supervisor = self.supervisor = CollectorSupervisor(transport=ScriptedTransport([]))
        _, after = self.request("/sessions?mode=experimental")
        after_row = after["sessions"][0]
        self.assertEqual((after_row["sessionId"], after_row["endedAt"]),
                         (before_row["sessionId"], before_row["endedAt"]))
        self.assertEqual(after_row["closure"], "unknown")
        self.assertNotIn("confirmed", {before_row["closure"], after_row["closure"]})

    def test_history_confirms_only_with_live_supervisor_evidence(self):
        self.launch()
        reading, release = self.arm_stream()
        _, started = self.post("/runs", {"mode": "experimental",
                                         "expectedControlVersion": self.status()["controlVersion"]})
        run_id = started["run"]["runId"]
        self.assertTrue(reading.wait(WAIT))
        self.assertEqual(self.post(f"/runs/{run_id}/stop", {})[0], 202)
        release.set()
        self.assertTrue(self.supervisor.wait(run_id, WAIT))
        _, live = self.request("/sessions?mode=experimental")
        self.assertEqual(live["sessions"][0]["closure"], "confirmed")
        self.server.supervisor = self.supervisor = CollectorSupervisor(transport=ScriptedTransport([]))
        _, restored = self.request("/sessions?mode=experimental")
        self.assertEqual(restored["sessions"][0]["closure"], "unknown")

    def test_historical_rows_without_live_evidence_are_unknown_or_unconfirmed(self):
        self.launch()
        cfg = config.resolve_config("experimental")
        with open_store(cfg) as store, store.transaction():
            self.session(store, cfg, "closed-without-evidence")
            store.close_session("closed-without-evidence", STARTED)
            self.session(store, cfg, "never-finalized")
        _, payload = self.request("/sessions?mode=experimental")
        rows = {row["sessionId"]: row for row in payload["sessions"]}
        self.assertEqual((rows["closed-without-evidence"]["closure"],
                          rows["closed-without-evidence"]["endedAt"] is not None), ("unknown", True))
        self.assertEqual((rows["never-finalized"]["closure"],
                          rows["never-finalized"]["endedAt"]), ("unconfirmed", None))

    def test_failed_run_and_unavailable_supervisor_never_announce_success(self):
        self.launch()
        version = self.status()["controlVersion"]
        with patch.object(self.supervisor, "start", side_effect=RuntimeError("sensitive-token-url")):
            self.assertEqual(self.post("/runs", {"mode": "experimental", "expectedControlVersion": version}),
                             (503, {"error": "service_unavailable"}))
        with patch.object(self.transport, "connect", side_effect=PermissionDeniedError("private-source")):
            code, started = self.post("/runs", {"mode": "experimental", "expectedControlVersion": version})
            self.assertEqual(code, 202)
            self.assertTrue(self.supervisor.wait(started["run"]["runId"], WAIT))
        status = self.status()
        self.assertEqual((status["state"], status["run"]["failure"]), ("failed", "permission"))
        self.assertEqual(status["run"]["closure"], "confirmed")
        self.assertNotIn("private-source", json.dumps(status))

    def test_absent_empty_and_invalid_history_queries(self):
        self.launch()
        self.assertEqual(self.request("/sessions?mode=operativo"),
                         (200, {"mode": "operativo", "database": "missing", "sessions": []}))
        self.assertEqual(list(self.directory.iterdir()), [])
        with open_store(config.resolve_config("operativo")):
            self.assertEqual(self.request("/sessions?mode=operativo")[1]["database"], "available")
            self.assertEqual(self.request("/sessions?mode=operativo")[1]["sessions"], [])
        for query in ("", "?mode=other", "?mode=operativo&mode=experimental", "?mode=operativo&limit=51",
                      "?mode=operativo&limit=0", "?mode=operativo&select=gps", "?mode=operativo&limit=none"):
            self.assertEqual(self.request("/sessions" + query)[0], 400)

    def test_history_rejects_wrong_identity_and_schema(self):
        self.launch()
        for mode, sql in (("operativo", "UPDATE store_metadata SET value='experimental' WHERE key='mode'"),
                          ("experimental", "CREATE TABLE foreign_content (id INTEGER)")):
            cfg = config.resolve_config(mode)
            with open_store(cfg):
                pass
            with closing(sqlite3.connect(cfg.storage_path)) as conn, conn:
                conn.execute(sql)
            self.assertEqual(self.request(f"/sessions?mode={mode}"), (503, {"error": "history_unavailable"}))

    def test_history_is_bounded_ordered_by_mode_and_only_projects_allowed_fields(self):
        self.launch()
        cfg = config.resolve_config("experimental")
        with open_store(cfg) as store:
            with store.transaction():
                for number in range(55):
                    self.session(store, cfg, f"historical-{number:02}")
                identifier = "historical-54"
                store.record_telemetry(identifier, "private-bus", 11.223344, -22.334455, 0, 0, 1, 2, True)
                store.record_event(identifier, "stream_interrupted", 1, {"private-marker": "private-detail"})
                store.record_event(identifier, "stream_resumed", 2)
                store.close_session(identifier, STARTED)
                store.record_event(identifier, "session_summary", 3, {"stopped_reason": "stopped"})
        with closing(sqlite3.connect(cfg.storage_path)) as conn, conn:
            conn.execute("UPDATE sessions SET validation_status='excluida' WHERE id=?", (identifier,))
        operative = config.resolve_config("operativo")
        with open_store(operative) as store:
            self.session(store, operative, "operative-only")
        _, exp = self.request("/sessions?mode=experimental")
        _, op = self.request("/sessions?mode=operativo&limit=50")
        self.assertEqual([row["sessionId"] for row in op["sessions"]], ["operative-only"])
        self.assertEqual(len(exp["sessions"]), 20)
        self.assertEqual(len(self.request("/sessions?mode=experimental&limit=50")[1]["sessions"]), 50)
        self.assertEqual([row["sessionId"] for row in exp["sessions"]],
                         [f"historical-{number:02}" for number in range(54, 34, -1)])
        first, second = exp["sessions"][:2]
        self.assertEqual((first["telemetryInserted"], first["interruptions"], first["resumed"]), (1, 1, 1))
        self.assertEqual((first["closure"], first["stoppedReason"], first["validationStatus"]),
                         ("unknown", "stopped", "excluida"))
        self.assertEqual((second["closure"], second["endedAt"]), ("unconfirmed", None))
        encoded = json.dumps(exp)
        for private in ("private-bus", "private-note", "private-detail", "11.223344", "-22.334455", "firebaseio"):
            self.assertNotIn(private, encoded)

    def test_history_reads_committed_snapshot_during_writer_transaction(self):
        self.launch()
        cfg = config.resolve_config("operativo")
        with open_store(cfg) as store:
            self.session(store, cfg, "wal-fixture")
            with store.transaction():
                store.record_telemetry("wal-fixture", "widget", 1, 2, None, None, 1, 2, True)
                self.assertEqual(self.request("/sessions?mode=operativo")[1]["sessions"][0]["telemetryInserted"], 0)
            self.assertEqual(self.request("/sessions?mode=operativo")[1]["sessions"][0]["telemetryInserted"], 1)

    def test_exceptions_and_bad_request_targets_do_not_leak_to_logs_or_json(self):
        with redirect_stderr(io.StringIO()) as log:
            self.launch()
            self.verify.side_effect = RuntimeError("private-credential-and-url")
            status, payload = self.request("/status")
            self.assertEqual((status, payload), (503, {"error": "service_unavailable"}))
            self.assertEqual(self.request("/ignored-private-credential")[0], 404)
        self.assertEqual(log.getvalue(), "")
