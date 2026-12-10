"""Ciclo de vida local de CENTRAL; la ventana es la propietaria de los servicios."""

from __future__ import annotations

import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import sys
from contextlib import closing, contextmanager
from pathlib import Path
from queue import Empty, Queue
from threading import Thread

from collector.run import ClosureStatus
from local_service.auth import FirebaseAdminAuthorization
from local_service.http_api import BASE, CronoHTTPServer
from local_service.supervisor import CollectorState, CollectorSupervisor, ControlConflict, SupervisorConflict

HOST = "127.0.0.1"
WEB_PORT = 5175
DEFAULT_API_PORT = 8790
WEB_ROOT = Path(__file__).resolve().parents[2] / "AdminWeb"
ACTIVE_STATES = {CollectorState.STARTING, CollectorState.RUNNING, CollectorState.STOPPING}
INSTANCE = r"Local\ElBurrito.CENTRAL.CRONO"


class LaunchError(RuntimeError):
    pass


@contextmanager
def single_instance(name=INSTANCE):
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    create = kernel.CreateMutexW
    create.argtypes = (wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)
    create.restype = wintypes.HANDLE
    close = kernel.CloseHandle
    close.argtypes = (wintypes.HANDLE,)
    close.restype = wintypes.BOOL
    ctypes.set_last_error(0)
    handle = create(None, False, name)
    error = ctypes.get_last_error()
    if not handle:
        raise LaunchError("No se pudo reservar la instancia del lanzador en Windows.")
    try:
        if error == 183:  # ERROR_ALREADY_EXISTS
            raise LaunchError("CENTRAL local ya está abierto. Use la ventana del lanzador existente.")
        yield
    finally:
        close(handle)


def api_port_from(raw: str | None) -> int:
    if raw is None:
        return DEFAULT_API_PORT
    match = re.fullmatch(r"http://127\.0\.0\.1:([1-9][0-9]{0,4})/?", raw)
    if not match or int(match[1]) in (80, WEB_PORT) or int(match[1]) > 65535:
        raise LaunchError("CRONO_API_ORIGIN debe ser http://127.0.0.1:<puerto>, distinto de 80 y 5175.")
    return int(match[1])


def check_prerequisites(web_root: Path = WEB_ROOT) -> str:
    if sys.version_info < (3, 13):
        raise LaunchError("Se requiere Python 3.13 o posterior.")
    install = Path(sys.executable).parent
    if not (install / "python.exe").is_file() or not (install / "pythonw.exe").is_file():
        raise LaunchError("La instalación de Python debe incluir python.exe y pythonw.exe.")
    node = shutil.which("node.exe")
    if not node:
        raise LaunchError("No se encontró Node.js. Instálelo y verifique que node.exe esté en PATH.")
    try:
        version = subprocess.check_output([node, "--version"], timeout=5, stderr=subprocess.DEVNULL,
                                          creationflags=subprocess.CREATE_NO_WINDOW)
        match = re.fullmatch(rb"v([0-9]+)\.([0-9]+)\.[0-9]+\s*", version)
        release = tuple(map(int, match.groups())) if match else (0, 0)
        compatible = release >= (22, 12) or release[0] == 20 and release[1] >= 19
    except (OSError, subprocess.SubprocessError):
        compatible = False
    if not compatible:
        raise LaunchError("Vite requiere Node.js 20.19+ en la rama 20, o 22.12 o posterior.")
    if not (web_root / "vite.config.ts").is_file():
        raise LaunchError("No se encontró la configuración local de CENTRAL en AdminWeb.")
    packages = ("vite", "@vitejs/plugin-react", "react", "react-dom", "react-router-dom", "firebase", "zustand")
    if any(not (web_root / "node_modules" / name / "package.json").is_file() for name in packages):
        raise LaunchError("Faltan dependencias de CENTRAL. Instálelas en AdminWeb antes de usar el lanzador.")
    return node


def _exclusive(sock: socket.socket) -> None:
    if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)


def check_port(port: int, label: str) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        _exclusive(sock)
        try:
            sock.bind((HOST, port))
        except OSError:
            raise LaunchError(f"{label}: el puerto {port} está ocupado o reservado en Windows.") from None


class OwnedApi(CronoHTTPServer):
    allow_reuse_address = False
    allow_reuse_port = False

    def server_bind(self) -> None:
        _exclusive(self.socket)
        super().server_bind()


# Se ejecuta con AdminWeb como cwd para resolver su propia instalación de Vite.
# El canal stdout es privado: el único dato de configuración que cruza es la
# clave cliente ya pública en la SPA; no se imprime en consola ni se guarda.
VITE_SCRIPT = """
let server;
const eof = new Promise(resolve => {
  process.stdin.once('end', resolve);
  process.stdin.resume();
});
let problem = 'VITE_ERROR';
try {
  const { createServer } = await import('vite');
  server = await createServer({ mode: 'crono-local', logLevel: 'silent', server: { open: false, watch: null } });
  const env = server.config.env;
  const required = ['API_KEY', 'AUTH_DOMAIN', 'DATABASE_URL', 'PROJECT_ID', 'APP_ID'];
  if (required.some(key => !env['VITE_FIREBASE_' + key]?.trim()) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(env.VITE_FIREBASE_API_KEY)) {
    problem = 'FIREBASE_CONFIG';
    throw new Error();
  }
  await server.listen();
  const address = server.httpServer.address();
  if (!env.DEV || address.address !== '127.0.0.1' || address.port !== Number(process.argv[1])) {
    throw new Error();
  }
  process.stdout.write('CRONO_READY ' + env.VITE_FIREBASE_API_KEY + '\\n');
  await eof;
} catch (error) {
  process.stdout.write((error?.code === 'EADDRINUSE' ? 'PORT_BUSY' : problem) + '\\n');
  process.exitCode = 1;
} finally {
  process.stdin.pause();
  await server?.close();
}
"""


class ViteProcess:
    def __init__(self, node: str, web_root: Path, web_port: int, api_port: int):
        env = {**os.environ, "CRONO_API_ORIGIN": f"http://{HOST}:{api_port}", "NODE_ENV": "development"}
        try:
            self.process = subprocess.Popen(
                [node, "--input-type=module", "-e", VITE_SCRIPT, str(web_port)], cwd=web_root, env=env,
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except OSError:
            raise LaunchError("No se pudo ejecutar Node.js para iniciar CENTRAL.") from None
        self._reply = Queue(maxsize=1)
        self._reader = Thread(target=self._read_reply, daemon=True)
        self._reader.start()

    def _read_reply(self) -> None:
        assert self.process.stdout is not None
        reply = b""
        while chunk := self.process.stdout.readline(1024):
            if not reply and (chunk.startswith(b"CRONO_READY ") or chunk.strip() in
                              (b"FIREBASE_CONFIG", b"VITE_ERROR", b"PORT_BUSY")):
                reply = chunk.strip()
                self._reply.put(reply)
        if not reply:
            self._reply.put(b"VITE_ERROR")

    def ready(self) -> str:
        try:
            reply = self._reply.get(timeout=20)
        except Empty:
            raise LaunchError("CENTRAL no inició en 20 segundos. Revise la instalación local de Vite.") from None
        match = re.fullmatch(rb"CRONO_READY ([A-Za-z0-9_-]{1,128})", reply)
        if match and self.process.poll() is None:
            return match[1].decode("ascii")
        if reply == b"FIREBASE_CONFIG":
            raise LaunchError("Falta o es inválida la configuración cliente de Firebase para CENTRAL.")
        if reply == b"PORT_BUSY":
            raise LaunchError("El puerto de CENTRAL se ocupó durante el arranque.")
        raise LaunchError("No se pudo iniciar CENTRAL con Vite. Revise el perfil crono-local y sus dependencias.")

    def close(self) -> None:
        assert self.process.stdin is not None and self.process.stdout is not None
        try:
            self.process.stdin.close()  # EOF: Vite cierra su servidor y sus recursos.
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()  # Solo el hijo creado por este objeto, nunca por puerto/PID buscado.
                self.process.wait(timeout=5)
        finally:
            self._reader.join(timeout=2)
            self.process.stdout.close()


class LocalCentral:
    def __init__(self, node: str, *, api_port: int, web_root: Path = WEB_ROOT, web_port: int = WEB_PORT,
                 supervisor=None, authorization=FirebaseAdminAuthorization):
        self.node, self.web_root = node, web_root
        self.api_port, self.web_port = api_port, web_port
        self.origin = f"http://{HOST}:{web_port}"
        self.supervisor = supervisor if supervisor is not None else CollectorSupervisor()
        self.authorization = authorization
        self.vite = None
        self.api = None
        self.api_thread = None

    def start(self) -> None:
        check_port(self.web_port, "CENTRAL")
        check_port(self.api_port, "CRONO")
        try:
            self.vite = ViteProcess(self.node, self.web_root, self.web_port, self.api_port)
            key = self.vite.ready()
            try:
                self.api = OwnedApi(self.supervisor, authorize=self.authorization(key),
                                    central_origin=self.origin, port=self.api_port)
            except OSError:
                raise LaunchError(f"No se pudo abrir la API CRONO en {HOST}:{self.api_port}. Revise el puerto.") from None
            except ValueError:
                raise LaunchError("No se pudo configurar la autorización de la API CRONO.") from None
            self.api_thread = Thread(target=self.api.serve_forever, kwargs={"poll_interval": 0.1}, name="crono-http")
            self.api_thread.start()
            self._verify_ready()
        except BaseException:
            self.close()
            raise

    def _verify_ready(self) -> None:
        # Ni el 401 directo ni el proxificado llegan al verificador de Firebase.
        for port in (self.api_port, self.web_port):
            try:
                with closing(http.client.HTTPConnection(HOST, port, timeout=5)) as connection:
                    connection.request("GET", f"{BASE}/status", headers={"Origin": self.origin})
                    with connection.getresponse() as response:
                        if response.status == 401 and json.loads(response.read(512)) == {"error": "authentication_required"}:
                            continue
            except (OSError, http.client.HTTPException, ValueError):
                pass
            label = "La API CRONO" if port == self.api_port else "El proxy de CENTRAL"
            raise LaunchError(f"{label} no respondió correctamente en el puerto {port}.")
        try:
            with closing(http.client.HTTPConnection(HOST, self.web_port, timeout=5)) as connection:
                connection.request("GET", "/", headers={"Accept": "text/html"})
                with connection.getresponse() as response:
                    if response.status != 200 or "text/html" not in response.getheader("Content-Type", ""):
                        raise LaunchError("Vite inició, pero no pudo servir la página de CENTRAL.")
        except (OSError, http.client.HTTPException):
            raise LaunchError("No se pudo cargar la página de CENTRAL desde Vite.") from None
        if not self.available():
            raise LaunchError("Uno de los servicios se cerró antes de completar el arranque.")

    def available(self) -> bool:
        return bool(self.vite and self.vite.process.poll() is None and self.api_thread and self.api_thread.is_alive())

    def active(self) -> bool:
        return self.supervisor.status().state in ACTIVE_STATES

    def close(self) -> bool:
        """Drena peticiones antes de leer el último run; devuelve si su cierre no se confirmó."""
        try:
            if self.api is not None:
                if self.api_thread is not None and self.api_thread.is_alive():
                    self.api.shutdown()
                    self.api_thread.join()
                self.api.server_close()  # Espera a los handlers ya aceptados, incluso un POST en vuelo.
                self.api = None
            snapshot = self.supervisor.status()
            if snapshot.run is None:
                return False
            run_id = snapshot.run.run_id
            if snapshot.state in ACTIVE_STATES:
                try:
                    self.supervisor.request_stop(run_id)
                except SupervisorConflict as exc:
                    if exc.code is not ControlConflict.CLOSE_UNCONFIRMED:
                        raise
            self.supervisor.wait(run_id)
            run = self.supervisor.status().run
            return bool(run and (run.closure is ClosureStatus.UNCONFIRMED or run.stream_close_failed))
        finally:
            if self.vite is not None:
                self.vite.close()
                self.vite = None
