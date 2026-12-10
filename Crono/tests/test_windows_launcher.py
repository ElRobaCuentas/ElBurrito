import http.client
import json
import os
import runpy
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Event
from unittest.mock import patch
from uuid import uuid4

import crono.config as config
from collector.run import ClosureStatus
from local_service import launcher
from local_service.supervisor import CollectorState, CollectorSupervisor
from test_collector_run import ScriptedTransport, put
from test_collector_supervisor import GatedConnection


@unittest.skipUnless(sys.platform == "win32", "Lanzador de Windows")
class WindowsLauncherTests(unittest.TestCase):
    def setUp(self):
        temporary = self.enterContext(tempfile.TemporaryDirectory())
        self.directory = Path(temporary).resolve()
        self.web = self.directory / "web"
        self.web.mkdir()
        (self.web / "index.html").write_text("<!doctype html><title>CENTRAL de prueba</title>", encoding="utf-8")
        self.data = self.directory / "data"
        self.enterContext(patch.object(config, "DATA_DIR", self.data))
        self.enterContext(patch("collector.run.HTTPSTransport", side_effect=AssertionError("Sin red externa")))
        self.enterContext(patch.dict(os.environ, {
            "VITE_FIREBASE_API_KEY": "fake-client-key",
            "VITE_FIREBASE_AUTH_DOMAIN": "invalid.test",
            "VITE_FIREBASE_DATABASE_URL": "https://invalid.test",
            "VITE_FIREBASE_PROJECT_ID": "fake-project",
            "VITE_FIREBASE_APP_ID": "fake-app",
        }))
        with closing(self.bound()) as first, closing(self.bound()) as second:
            self.web_port = first.getsockname()[1]
            self.api_port = second.getsockname()[1]

    @staticmethod
    def bound():
        listener = socket.socket()
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        listener.bind((launcher.HOST, 0))
        listener.listen()
        return listener

    def central(self, *, web_port=None, api_port=None, supervisor=None):
        node = shutil.which("node.exe")
        if not node or not (launcher.WEB_ROOT / "node_modules" / "vite").is_dir():
            self.skipTest("Requiere Node y las dependencias locales de AdminWeb")
        web_port = web_port or self.web_port
        api_port = api_port or self.api_port
        # Perfil real, raíz y caché temporales, y sin cargar ningún archivo .env.
        options = {
            "root": str(self.web), "cacheDir": str(self.directory / "cache"), "envDir": False,
            "configFile": str(launcher.WEB_ROOT / "vite.config.ts"),
        }
        script = launcher.VITE_SCRIPT.replace("{ mode: 'crono-local'", "{ ..." + json.dumps(options) +
                                            ", mode: 'crono-local'").replace(
            "open: false, watch: null", f"open: false, watch: null, port: {web_port}")
        self.enterContext(patch.object(launcher, "VITE_SCRIPT", script))
        authorize = lambda key: lambda token: key == "fake-client-key" and token == "fixture-token"
        central = launcher.LocalCentral(node, web_port=web_port, api_port=api_port,
                                       supervisor=supervisor, authorization=authorize)
        self.addCleanup(central.close)
        return central

    def request(self, central, path, *, body=None):
        headers = {"Origin": central.origin, "Authorization": "Bearer fixture-token"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        with closing(http.client.HTTPConnection(launcher.HOST, central.web_port, timeout=5)) as connection:
            connection.request("GET" if body is None else "POST", launcher.BASE + path, body, headers)
            with connection.getresponse() as response:
                return response.status, json.load(response)

    def test_vite_and_api_ready_idle_and_independent_of_client_process(self):
        central = self.central()
        central.start()
        vite, api_thread = central.vite.process, central.api_thread
        # Cliente en otro proceso: una vez que sale, ambos servicios siguen funcionando.
        client = "import sys, urllib.request; assert urllib.request.urlopen(sys.argv[1], timeout=5).status == 200"
        subprocess.run([sys.executable, "-I", "-c", client, central.origin], check=True, timeout=10)
        status, body = self.request(central, "/status")
        self.assertEqual((status, body["state"], body["run"]), (200, "idle", None))
        self.assertFalse(self.data.exists())
        self.assertTrue(central.available())
        self.assertFalse(central.close())
        self.assertEqual(vite.returncode, 0)
        self.assertFalse(api_thread.is_alive())
        for port in (central.web_port, central.api_port):
            with closing(socket.socket()) as client:
                client.settimeout(1)
                self.assertNotEqual(client.connect_ex((launcher.HOST, port)), 0)
        central.start()
        self.assertTrue(central.available())
        self.assertFalse(central.close())

    def test_browser_exit_leaves_both_owned_services_running(self):
        candidates = (os.environ.get("PULSO_CHROME"),
                      "C:/Program Files/Google/Chrome/Application/chrome.exe",
                      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")
        browser = next((name for name in candidates if name and Path(name).is_file()), None)
        if browser is None:
            self.skipTest("Requiere Chrome o Edge instalado para comprobar la salida del navegador")
        central = self.central()
        central.start()
        result = subprocess.run([
            browser, "--headless", "--disable-background-networking", "--disable-component-update",
            "--no-first-run", "--disable-sync", "--disable-default-apps",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--dump-dom",
            f"--user-data-dir={self.directory / 'browser'}", central.origin,
        ], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True, timeout=20)
        self.assertIn(b"<title>CENTRAL de prueba</title>", result.stdout)
        self.assertTrue(central.available())
        self.assertEqual(self.request(central, "/status")[1]["state"], "idle")

    def test_mutex_excludes_another_windows_process_and_releases(self):
        name = f"Local\\CronoTest-{uuid4()}"
        child = "from local_service.launcher import single_instance, LaunchError\nimport sys\n" \
                "try:\n with single_instance(sys.argv[1]): pass\nexcept LaunchError:\n sys.exit(7)"
        command = [sys.executable, "-c", child, name]
        with launcher.single_instance(name):
            self.assertEqual(subprocess.run(command, timeout=10).returncode, 7)
        self.assertEqual(subprocess.run(command, timeout=10).returncode, 0)

    def test_occupied_ports_are_not_adopted_or_closed(self):
        with closing(self.bound()) as foreign:
            port = foreign.getsockname()[1]
            for field, name in (("web_port", "CENTRAL"), ("api_port", "CRONO")):
                with self.subTest(field=field), patch.object(launcher, "ViteProcess") as start:
                    args = {"api_port": self.api_port, "web_port": self.web_port, field: port}
                    central = launcher.LocalCentral("unused", **args)
                    with self.assertRaisesRegex(launcher.LaunchError, rf"{name}.*{port}.*ocupado"):
                        central.start()
                    start.assert_not_called()
                with closing(socket.create_connection((launcher.HOST, port), timeout=2)) as client:
                    connection, _ = foreign.accept()
                    with connection:
                        client.sendall(b"still-owned")
                        self.assertEqual(connection.recv(32), b"still-owned")

    def test_vite_start_failure_reaps_child_without_starting_api(self):
        central = self.central()
        with patch.object(launcher, "VITE_SCRIPT", "throw new Error('falla de prueba')"), \
             patch.object(launcher, "OwnedApi") as api, \
             patch.object(launcher.ViteProcess, "close", autospec=True, side_effect=launcher.ViteProcess.close) as close:
            with self.assertRaisesRegex(launcher.LaunchError, "No se pudo iniciar CENTRAL con Vite"):
                central.start()
            api.assert_not_called()
            self.assertIsNotNone(close.call_args.args[0].process.poll())

    def test_api_bind_race_reaps_vite_and_preserves_foreign_listener(self):
        central = self.central()
        api_factory = launcher.OwnedApi
        foreign = self.enterContext(closing(socket.socket()))
        foreign.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)

        def take_port(*args, **kwargs):
            foreign.bind((launcher.HOST, central.api_port))
            foreign.listen()
            return api_factory(*args, **kwargs)

        with patch.object(launcher, "OwnedApi", side_effect=take_port), \
             patch.object(launcher.ViteProcess, "close", autospec=True, side_effect=launcher.ViteProcess.close) as close:
            with self.assertRaisesRegex(launcher.LaunchError, "No se pudo abrir la API CRONO"):
                central.start()
            self.assertEqual(close.call_args.args[0].process.returncode, 0)
        with closing(socket.create_connection((launcher.HOST, central.api_port), timeout=2)):
            connection, _ = foreign.accept()
            connection.close()

    def test_shutdown_stops_own_run_and_confirms_temporary_session(self):
        reading, release, stopping = Event(), Event(), Event()

        def gated_read():
            reading.set()
            if not release.wait(10):
                raise AssertionError("El cierre no liberó el transporte de prueba")
            return b""

        connection = GatedConnection(put("/", {}), gated_read)
        supervisor = CollectorSupervisor(transport=ScriptedTransport([connection]))
        central = self.central(supervisor=supervisor)
        central.start()
        status, body = self.request(central, "/runs", body=json.dumps({
            "mode": "experimental", "expectedControlVersion": supervisor.status().control_version,
        }))
        self.assertEqual(status, 202)
        self.assertTrue(reading.wait(5))
        self.assertTrue(central.active())
        original_stop = supervisor.request_stop

        def observed_stop(run_id):
            result = original_stop(run_id)
            stopping.set()
            return result

        with patch.object(supervisor, "request_stop", side_effect=observed_stop) as stop, ThreadPoolExecutor(1) as worker:
            future = worker.submit(central.close)
            try:
                self.assertTrue(stopping.wait(5))
                self.assertEqual(supervisor.status().state, CollectorState.STOPPING)
                self.assertFalse(future.done())
            finally:
                release.set()
            self.assertFalse(future.result(10))
            stop.assert_called_once_with(body["run"]["runId"])
        self.assertTrue(connection.closed)
        self.assertEqual(supervisor.status().run.closure, ClosureStatus.CONFIRMED)
        self.assertTrue(config.storage_path_for(config.ExecutionMode.EXPERIMENTAL).is_file())

    def test_shortcut_targets_pythonw_with_quoted_launcher(self):
        script = launcher.WEB_ROOT.parent / "Crono" / "create_central_shortcut.ps1"
        link = self.directory / "CENTRAL fixture.lnk"
        command = (
            "& '" + str(script).replace("'", "''") + "' -ShortcutPath '" + str(link).replace("'", "''") + "' | Out-Null; "
            "$link = (New-Object -ComObject WScript.Shell).CreateShortcut('" + str(link).replace("'", "''") + "'); "
            "[Console]::OutputEncoding = [Text.Encoding]::UTF8; "
            "@{Target=$link.TargetPath; Args=$link.Arguments; Cwd=$link.WorkingDirectory} | ConvertTo-Json -Compress"
        )
        output = subprocess.check_output(["powershell.exe", "-NoProfile", "-Command", command], timeout=15)
        result = json.loads(output.decode("utf-8"))
        self.assertTrue(link.is_file())
        self.assertEqual(Path(result["Target"]).name.lower(), "pythonw.exe")
        self.assertEqual(result["Args"], f'"{script.with_name("launch_central.pyw")}"')
        self.assertEqual(Path(result["Cwd"]), script.parent)

    def test_missing_tk_has_a_visible_error_before_startup(self):
        entry = launcher.WEB_ROOT.parent / "Crono" / "launch_central.pyw"
        main = runpy.run_path(str(entry))["main"]
        with patch.dict(sys.modules, {"tkinter": None}), patch.dict(main.__globals__) as globals_:
            errors = []
            globals_["native_error"] = errors.append
            self.assertEqual(main(), 1)
            self.assertIn("Tkinter", errors[0])

    def test_missing_prerequisites_are_reported(self):
        with patch.object(launcher.shutil, "which", return_value=None):
            with self.assertRaisesRegex(launcher.LaunchError, "No se encontró Node"):
                launcher.check_prerequisites()
        with patch.object(launcher.sys, "version_info", (3, 12)):
            with self.assertRaisesRegex(launcher.LaunchError, "Python 3.13"):
                launcher.check_prerequisites()
        with patch.object(launcher.sys, "executable", str(self.directory / "python.exe")):
            with self.assertRaisesRegex(launcher.LaunchError, "pythonw.exe"):
                launcher.check_prerequisites()
        with patch.object(launcher.shutil, "which", return_value="node.exe"), \
             patch.object(launcher.subprocess, "check_output", return_value=b"v21.99.0"):
            with self.assertRaisesRegex(launcher.LaunchError, "Vite requiere Node"):
                launcher.check_prerequisites()
        (self.web / "vite.config.ts").touch()
        with patch.object(launcher.shutil, "which", return_value="node.exe"), \
             patch.object(launcher.subprocess, "check_output", return_value=b"v22.12.0"):
            with self.assertRaisesRegex(launcher.LaunchError, "Faltan dependencias"):
                launcher.check_prerequisites(self.web)

    def test_origin_is_consistent_with_existing_proxy_contract(self):
        self.assertEqual(launcher.api_port_from(None), 8790)
        self.assertEqual(launcher.api_port_from("http://127.0.0.1:9999/"), 9999)
        for raw in ("http://localhost:8790", "http://[::1]:8790", "http://127.0.0.1:80",
                    "http://127.0.0.1:5175", "http://127.0.0.1:65536", "http://127.0.0.1:8790/path"):
            with self.subTest(raw=raw), self.assertRaisesRegex(launcher.LaunchError, "CRONO_API_ORIGIN"):
                launcher.api_port_from(raw)
