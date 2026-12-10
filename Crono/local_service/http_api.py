"""API JSON de loopback para el supervisor local de CRONO."""

import json
import re
import socket
from datetime import datetime, timezone
from enum import StrEnum
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import BoundedSemaphore, Timer
from time import monotonic
from typing import Callable
from urllib.parse import parse_qsl

from collector.run import ClosureStatus
from crono.config import ExecutionMode
from local_service.auth import AccessDenied, AuthorizationUnavailable, InvalidToken
from local_service.supervisor import CollectorSupervisor, StopResult, SupervisorConflict, SupervisorSnapshot
from storage import StorageError
from storage.history import DEFAULT_LIMIT, MAX_LIMIT, HistorySession, read_history

BASE = "/api/crono/v1"
_LOOPBACK = "127.0.0.1"
_ID = r"[0-9a-f]{32}"
_MAX_BODY = 1024
_MAX_TARGET = 512
_REQUEST_TIMEOUT = 3.0
_ACTIVE_STATES = frozenset({"starting", "running", "stopping"})
_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


class _Problem(Exception):
    def __init__(self, status: int, code: str, allow: str | None = None) -> None:
        self.status, self.code, self.allow = status, code, allow


def _epoch_ms(value: datetime | None) -> int | None:
    if value is None:
        return None
    delta = value - _EPOCH
    return (delta.days * 86400 + delta.seconds) * 1000 + delta.microseconds // 1000


def _status(snapshot: SupervisorSnapshot) -> dict:
    run = snapshot.run
    return {
        "controlVersion": snapshot.control_version,
        "sampledAt": _epoch_ms(datetime.now(timezone.utc)),
        "state": snapshot.state,
        "streamState": snapshot.stream_state,
        "external_busy": snapshot.external_busy,
        "run": None if run is None else {
            "runId": run.run_id, "mode": run.mode, "sessionId": run.session_id,
            "startedAt": _epoch_ms(run.started_at), "endedAt": _epoch_ms(run.ended_at),
            "durationMs": run.duration_ms, "telemetryInserted": run.telemetry_inserted,
            "interruptions": run.interruptions, "resumed": run.resumed,
            "retryInMs": run.retry_in_ms, "validationStatus": run.validation_status,
            "closure": run.closure, "failure": run.failure, "streamCloseFailed": run.stream_close_failed,
        },
    }


class HistoryClosure(StrEnum):
    """Cierre histórico; distinto de las sesiones activas que aún no finalizaron."""

    CONFIRMED = "confirmed"
    UNCONFIRMED = "unconfirmed"
    UNKNOWN = "unknown"
    OPEN = "open"


def _session(row: HistorySession, mode: ExecutionMode, snapshot: SupervisorSnapshot) -> dict:
    run = snapshot.run
    matching = run is not None and run.session_id == row.session_id and run.mode == mode
    # La fila persistida no distingue un cierre correcto de un cierre SQLite que
    # falló después del commit: en ambos casos quedan el mismo ended_at y los
    # mismos eventos. Solo el supervisor conserva evidencia positiva del cierre.
    if row.stream_close_failed:
        closure = HistoryClosure.UNCONFIRMED
    elif matching and run.closure is ClosureStatus.CONFIRMED:
        closure = HistoryClosure.CONFIRMED
    elif matching and run.closure is ClosureStatus.OPEN:
        closure = HistoryClosure.OPEN if snapshot.state in _ACTIVE_STATES else HistoryClosure.UNCONFIRMED
    elif matching and run.closure is ClosureStatus.UNCONFIRMED:
        closure = HistoryClosure.UNCONFIRMED
    elif row.ended_at is None:
        closure = HistoryClosure.UNCONFIRMED
    else:
        closure = HistoryClosure.UNKNOWN
    return {
        "sessionId": row.session_id, "mode": mode, "startedAt": row.started_at,
        "endedAt": row.ended_at, "durationMs": None if row.ended_at is None else row.ended_at - row.started_at,
        "validationStatus": row.validation_status, "telemetryInserted": row.telemetry_inserted,
        "interruptions": row.interruptions, "resumed": row.resumed,
        "closure": closure, "stoppedReason": row.stopped_reason,
        "streamCloseFailed": row.stream_close_failed or (matching and run.stream_close_failed),
    }


def _unique_object(pairs: list[tuple[str, object]]) -> dict:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("JSON con claves repetidas.")
    return obj


class _Handler(BaseHTTPRequestHandler):
    # Una única petición por conexión; no se negocia cuerpo en streaming.
    server: "CronoHTTPServer"

    def setup(self) -> None:
        self.request.settimeout(_REQUEST_TIMEOUT)
        super().setup()
        self._read_deadline = monotonic() + _REQUEST_TIMEOUT

    def handle(self) -> None:
        # El timeout por operación solo no limita un goteo de cabeceras/cuerpo.
        def stop_reading() -> None:
            try:
                self.request.shutdown(socket.SHUT_RD)
            except OSError:
                pass

        self._read_timer = Timer(_REQUEST_TIMEOUT, stop_reading)
        self._read_timer.daemon = True
        self._read_timer.start()
        try:
            super().handle()
        finally:
            self._read_timer.cancel()

    def log_message(self, *args) -> None:
        # Ni URL, cabeceras, tokens, errores de terceros ni rutas SQLite al log.
        pass

    def send_error(self, code, message=None, explain=None) -> None:
        # También cubre errores del parser. Nunca refleja texto del cliente.
        self._reply(code, {"error": "invalid_request"})

    def _reply(self, status: int, data: dict, *, allow: str | None = None) -> None:
        body = json.dumps(data, separators=(",", ":"), allow_nan=False).encode("utf-8")
        self.close_connection = True
        if self.request_version == "HTTP/0.9":
            self.request_version = "HTTP/1.0"
        self.send_response_only(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        if allow:
            self.send_header("Allow", allow)
        if status == 401:
            self.send_header("WWW-Authenticate", "Bearer")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def parse_request(self) -> bool:
        if not super().parse_request():
            return False
        # Usar un despacho único también para métodos no implementados por la stdlib.
        try:
            status, data = self._dispatch()
        except _Problem as exc:
            self._reply(exc.status, {"error": exc.code}, allow=exc.allow)
        except SupervisorConflict as exc:
            self._reply(409, {"error": exc.code})
        except Exception:
            self._reply(503, {"error": "service_unavailable"})
        else:
            self._reply(status, data)
        return False

    def _header(self, name: str) -> str | None:
        values = self.headers.get_all(name, [])
        if len(values) > 1:
            raise _Problem(400, "invalid_request")
        return values[0] if values else None

    def _boundary(self) -> None:
        if self.request_version not in ("HTTP/1.0", "HTTP/1.1") or self.headers.defects:
            raise _Problem(400, "invalid_request")
        if self._header("Host") != self.server.expected_host:
            raise _Problem(403, "host_denied")
        origin = self._header("Origin")
        if (origin is not None or self.command == "POST") and origin != self.server.central_origin:
            raise _Problem(403, "origin_denied")
        site = self._header("Sec-Fetch-Site")
        if site is not None and site != "same-origin":
            raise _Problem(403, "origin_denied")

    def _body(self) -> dict:
        if self._header("Transfer-Encoding") is not None or self._header("Expect") is not None:
            raise _Problem(400, "invalid_request")
        length = self._header("Content-Length")
        if length is not None and not re.fullmatch(r"[0-9]+", length):
            raise _Problem(400, "invalid_request")
        if self.command == "GET":
            if length not in (None, "0"):
                raise _Problem(400, "invalid_request")
            return {}
        content_type = self._header("Content-Type") or ""
        if not re.fullmatch(r"application/json(?:\s*;\s*charset\s*=\s*(?:utf-8|\"utf-8\"))?", content_type, re.I):
            raise _Problem(415, "unsupported_media_type")
        if length is None or len(length) > 9 or int(length) > _MAX_BODY:
            raise _Problem(400 if length is None else 413, "invalid_request" if length is None else "payload_too_large")
        size = int(length)
        try:
            raw = self.rfile.read(size)
            if len(raw) != size:
                raise ValueError
            value = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_object)
        except (ValueError, TimeoutError, RecursionError):
            raise _Problem(400, "invalid_body") from None
        if not isinstance(value, dict):
            raise _Problem(400, "invalid_body")
        return value

    def _authorize(self) -> None:
        header = self._header("Authorization")
        if header is None:
            raise _Problem(401, "authentication_required")
        match = re.fullmatch(r"Bearer ([A-Za-z0-9_.-]{1,8192})", header, re.I | re.ASCII)
        if match is None:
            raise _Problem(401, "invalid_token")
        try:
            if self.server.authorize(match[1]) is not True:
                raise AuthorizationUnavailable
        except InvalidToken:
            raise _Problem(401, "invalid_token") from None
        except AccessDenied:
            raise _Problem(403, "access_denied") from None
        except AuthorizationUnavailable:
            raise _Problem(503, "authorization_unavailable") from None

    def _dispatch(self) -> tuple[int, dict]:
        self._boundary()
        target = self.requestline.split()[1]
        if (len(target) > _MAX_TARGET or target != self.path or not target.isascii()
                or not target.startswith("/") or "#" in target):
            raise _Problem(400, "invalid_request")
        path, sep, query = target.partition("?")
        stop = re.fullmatch(fr"{BASE}/runs/({_ID})/stop", path)
        if path in (f"{BASE}/status", f"{BASE}/sessions"):
            allowed = "GET"
        elif path == f"{BASE}/runs" or stop:
            allowed = "POST"
        else:
            raise _Problem(404, "not_found")
        if self.command != allowed:
            raise _Problem(405, "method_not_allowed", allowed)
        if sep and path != f"{BASE}/sessions":
            raise _Problem(400, "invalid_query")
        body = self._body()
        if monotonic() >= self._read_deadline:
            raise _Problem(408, "request_timeout")
        self._read_timer.cancel()
        self._authorize()
        supervisor = self.server.supervisor
        if path == f"{BASE}/status":
            return 200, _status(supervisor.status())
        if path == f"{BASE}/runs":
            version = body.get("expectedControlVersion")
            mode = body.get("mode")
            if (body.keys() != {"mode", "expectedControlVersion"} or mode not in tuple(ExecutionMode)
                    or not isinstance(version, str) or not re.fullmatch(_ID, version)):
                raise _Problem(400, "invalid_body")
            return 202, _status(supervisor.start(mode, expected_control_version=version))
        if stop:
            if body:
                raise _Problem(400, "invalid_body")
            result = supervisor.request_stop(stop[1])
            return (200 if result is StopResult.ALREADY_CLOSED else 202), {"runId": stop[1], "result": result}
        return 200, self._history(query)

    def _history(self, query: str) -> dict:
        try:
            pairs = parse_qsl(query, keep_blank_values=True, strict_parsing=True, max_num_fields=2, errors="strict")
            parameters = dict(pairs)
            if len(pairs) != len(parameters) or parameters.keys() - {"mode", "limit"}:
                raise ValueError
            mode = ExecutionMode(parameters.get("mode"))
            raw_limit = parameters.get("limit", str(DEFAULT_LIMIT))
            if not re.fullmatch(r"[0-9]{1,2}", raw_limit) or not 1 <= int(raw_limit) <= MAX_LIMIT:
                raise ValueError
        except ValueError:
            raise _Problem(400, "invalid_query") from None
        try:
            rows = read_history(mode, int(raw_limit))
        except StorageError:
            raise _Problem(503, "history_unavailable") from None
        snapshot = self.server.supervisor.status()
        return {"mode": mode, "database": "missing" if rows is None else "available",
                "sessions": [_session(row, mode, snapshot) for row in rows or ()]}


_UNAVAILABLE = b'{"error":"service_busy"}'


class CronoHTTPServer(ThreadingHTTPServer):
    """Listener local; quien lo instancia conserva la propiedad del supervisor."""

    request_queue_size = 8
    daemon_threads = False

    def __init__(self, supervisor: CollectorSupervisor, *, authorize: Callable[[str], bool],
                 central_origin: str, port: int = 0, max_workers: int = 8) -> None:
        match = re.fullmatch(r"http://127\.0\.0\.1:([1-9][0-9]{0,4})", central_origin)
        if not match or int(match[1]) > 65535:
            raise ValueError("CENTRAL debe tener un origen HTTP explícito de loopback.")
        if not callable(authorize) or not 1 <= max_workers <= 8:
            raise ValueError("Se requiere un verificador y un límite de 1 a 8 solicitudes.")
        self.supervisor = supervisor
        self.authorize = authorize
        self.central_origin = central_origin
        self._slots = BoundedSemaphore(max_workers)
        super().__init__((_LOOPBACK, port), _Handler)
        self.expected_host = f"{_LOOPBACK}:{self.server_port}"

    def process_request(self, request, client_address) -> None:
        if not self._slots.acquire(blocking=False):
            try:
                request.settimeout(0.1)
                request.sendall(
                    b"HTTP/1.0 503 Service Unavailable\r\nContent-Type: application/json\r\n"
                    b"Cache-Control: no-store\r\nConnection: close\r\nContent-Length: "
                    + str(len(_UNAVAILABLE)).encode("ascii") + b"\r\n\r\n" + _UNAVAILABLE
                )
            except OSError:
                pass
            finally:
                self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._slots.release()
            raise

    def process_request_thread(self, request, client_address) -> None:
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()

    def handle_error(self, request, client_address) -> None:
        # El servidor estándar escribiría un traceback asociado a la solicitud.
        pass
