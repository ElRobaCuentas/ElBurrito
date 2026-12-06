"""Integración local T07; ejecutar únicamente dentro de emulators:exec aislado."""

import http.client
import json
import socket
import sqlite3
import sys
import tempfile
import threading
import time
from contextlib import closing
from pathlib import Path
from unittest import mock
from urllib.request import Request, build_opener, HTTPRedirectHandler

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import crono.config as config_module
from collector.run import run_collector
from collector.sse import HTTPSTransport, stream_url
from crono.config import resolve_config
from storage import open_store

PROJECT = "demo-el-burrito-i03i04"
ROOT = Path(__file__).resolve().parents[2]
RULES = ROOT / "FirebaseLab/rules/i03-i04-t03-r01-r03-r11-piloto-remote-stop.rules.json"
BASE = f"http://127.0.0.1:9000/{{}}.json?ns={PROJECT}"
BUS = "CRONO-T07-FICTICIO"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError("Redirección no permitida en laboratorio")


def request(path, method="GET", value=None, privileged=False):
    headers = {}
    data = None
    if value is not None:
        data = json.dumps(value).encode()
        headers["Content-Type"] = "application/json"
    if privileged:
        headers["Authorization"] = "Bearer owner"
    req = Request(BASE.format(path), data=data, headers=headers, method=method)
    with build_opener(NoRedirect).open(req, timeout=5) as response:
        assert response.status == 200, response.status
        return json.load(response)


def wait(label, predicate, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = predicate()
        if result:
            return result
        time.sleep(0.05)
    raise AssertionError(f"Tiempo agotado: {label}")


def main():
    # Solo el emulador propio iniciado por el runner debe proporcionar este valor.
    import os
    assert os.environ.get("FIREBASE_DATABASE_EMULATOR_HOST") == "127.0.0.1:9000"
    assert os.environ.get("GCLOUD_PROJECT") == PROJECT
    rules = json.loads(RULES.read_text(encoding="utf-8"))
    assert rules["rules"]["ubicacion_buses"][".read"] is True
    request(".settings/rules", "PUT", rules, privileged=True)
    assert request(".settings/rules", privileged=True)["rules"] == rules["rules"]

    initial = {"latitude": -12.05, "longitude": -77.05, "speed": 0,
               "heading": 90, "timestamp": 1800000000000, "isActive": True}
    path = f"ubicacion_buses/{BUS}"
    request(path, "PUT", initial, privileged=True)
    assert request(path) == initial

    sockets = []
    def factory(host, port, timeout, use_tls):
        assert (host, port, use_tls) == ("127.0.0.1", 9000, False)
        connection = http.client.HTTPConnection(host, port, timeout=timeout)
        original = connection.connect
        def connect():
            original()
            sockets.append(connection.sock)
        connection.connect = connect
        return connection

    stop = threading.Event()
    outputs = []
    result = []
    failures = []
    with tempfile.TemporaryDirectory(dir=r"C:\Users\matia\AppData\Local\Temp\opencode") as directory:
        temporary = Path(directory).resolve()
        assert temporary != (ROOT / "Crono/data").resolve()
        with mock.patch.object(config_module, "DATA_DIR", temporary):
            config = resolve_config("experimental")
            assert config.storage_path.parent == temporary
            assert stream_url(config) == BASE.format("ubicacion_buses")
            print(f"Endpoint: {stream_url(config)}; SQLite temporal: {config.storage_path}", flush=True)

            def collect():
                try:
                    result.append(run_collector(config, transport=HTTPSTransport(connection_factory=factory),
                                                stop_event=stop, output=outputs.append))
                except BaseException as exc:
                    failures.append(exc)

            thread = threading.Thread(target=collect)
            thread.start()
            try:
                def query(table):
                    if not config.storage_path.exists():
                        return []
                    with closing(sqlite3.connect(f"file:{config.storage_path.as_posix()}?mode=ro", uri=True)) as db:
                        if not db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (table,)).fetchone():
                            return []
                        return db.execute(f"SELECT * FROM {table} ORDER BY id").fetchall()

                def events():
                    return [row[2] for row in query("collection_events")]

                wait("snapshot inicial", lambda: "snapshot_initial" in events())
                assert query("telemetry") == []
                print("A: snapshot inicial sin telemetría: 0/0", flush=True)

                expected = []
                changes = [
                    {"latitude": -12.051, "longitude": -77.051, "speed": 4, "heading": 90, "timestamp": 1800000001000},
                    {"timestamp": 1800000002000},
                    {"speed": 0, "timestamp": 1800000003000},
                    {"heading": 180, "timestamp": 1800000004000},
                    {"latitude": -12.052, "longitude": -77.052, "timestamp": 1800000005000},
                    {"isActive": False},
                ]
                state = dict(initial)
                for change in changes:
                    state.update(change)
                    request(path, "PATCH", change, privileged=True)
                    expected.append(dict(state))
                    wait(f"observación {len(expected)}", lambda: len(query("telemetry")) >= len(expected))
                with closing(sqlite3.connect(f"file:{config.storage_path.as_posix()}?mode=ro", uri=True)) as db:
                    assert db.execute("SELECT ended_at FROM sessions").fetchone()[0] is None
                print("B–D: 6 publicaciones posteriores observadas; sesión abierta", flush=True)

                assert sockets
                sockets[-1].shutdown(socket.SHUT_RDWR)
                wait("interrupción", lambda: "stream_interrupted" in events())
                wait("recuperación", lambda: "stream_resumed" in events() and "snapshot_reconnect" in events())
                assert len(query("telemetry")) == len(expected)
                state.update({"isActive": True, "timestamp": 1800000006000})
                request(path, "PATCH", {"isActive": True, "timestamp": state["timestamp"]}, privileged=True)
                expected.append(dict(state))
                wait("publicación tras reconexión", lambda: len(query("telemetry")) >= len(expected))
                print(f"E: corte real del socket, conexiones={len(sockets)}, eventos={events()}", flush=True)
            finally:
                stop.set()
                if sockets:
                    try:
                        sockets[-1].shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass
                thread.join(15)
                assert not thread.is_alive(), "El recopilador no terminó"
            if failures:
                raise failures[0]
            summary = result[0]
            with open_store(config) as store:
                records = store.list_telemetry(session_id=summary.session_id)
                actual = [(r.latitude, r.longitude, r.speed, r.heading, r.published_at, r.is_active) for r in records]
                wanted = [(v["latitude"], v["longitude"], v["speed"], v["heading"], v["timestamp"], v["isActive"]) for v in expected]
                assert actual == wanted, (actual, wanted)
                session = store.get_session(summary.session_id)
                assert session.ended_at is not None and session.validation_status == "pendiente"
                assert not store.is_session_eligible_for_training(summary.session_id)
                types = [e.event_type for e in store.list_events(session_id=summary.session_id)]
                assert types.count("stream_interrupted") == 1 and types.count("stream_resumed") == 1
                assert "session_closed" in types and "session_summary" in types
                print(f"F: filas esperadas={len(wanted)}, obtenidas={len(actual)}; timestamps={[x[4] for x in actual]}; eventos={types}; pendiente y no elegible", flush=True)
                print(f"Resumen: {summary}", flush=True)


if __name__ == "__main__":
    main()
