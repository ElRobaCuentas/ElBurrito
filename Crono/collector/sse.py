"""Cliente SSE y transporte HTTP de solo lectura para Firebase RTDB.

El transporte valida el destino contra la configuración aprobada y no acepta
redirecciones hacia hosts no autorizados. El decodificador implementa el
protocolo Server-Sent Events de forma incremental, con límites de tamaño y de
tiempo, sin depender de librerías externas.
"""

from __future__ import annotations

import http.client
import socket
import ssl
import time
from dataclasses import dataclass
from typing import Callable, Protocol
from urllib.parse import quote, urlsplit, urlunsplit

from crono.config import (
    EXPERIMENTAL_SOURCE,
    PRODUCTION_SOURCE,
    ExecutionMode,
    RunConfig,
    SourceIdentity,
)

CONNECT_TIMEOUT_SECONDS = 10.0
INACTIVITY_TIMEOUT_SECONDS = 60.0
MESSAGE_COMPLETION_TIMEOUT_SECONDS = 30.0
MAX_EVENT_BYTES = 1024 * 1024
MAX_REDIRECTS = 3
READ_CHUNK_BYTES = 64 * 1024
_UTF8_BOM = b"\xef\xbb\xbf"
_REDIRECT_STATUS = 307


class StreamError(Exception):
    """Error de la conexión de streaming."""


class TransientStreamError(StreamError):
    """Fallo recuperable: red, timeout o disponibilidad temporal."""


class PermanentStreamError(StreamError):
    """Fallo definitivo: permisos, protocolo o configuración."""


class StreamEnded(TransientStreamError):
    """La conexión terminó sin un cierre explícito."""


class StreamReadTimeout(TransientStreamError):
    """La lectura superó el tiempo asignado."""


class StreamInactivityTimeout(TransientStreamError):
    """No llegaron datos dentro del límite de inactividad."""


class SSEMessageTimeout(TransientStreamError):
    """Un mensaje SSE no se completó dentro del límite."""


class SSEMessageTooLarge(PermanentStreamError):
    """Un mensaje SSE superó el tamaño máximo."""


class SSEProtocolError(PermanentStreamError):
    """El flujo SSE no respeta el protocolo esperado."""


class PermissionDeniedError(PermanentStreamError):
    """La fuente rechazó la lectura por permisos."""


class StreamCancelled(PermanentStreamError):
    """Firebase canceló el stream por reglas de seguridad."""


class AuthRevoked(PermanentStreamError):
    """La credencial de autenticación dejó de ser válida."""


class RedirectNotAllowed(PermanentStreamError):
    """Redirección no autorizada o inválida."""


class TLSValidationError(PermanentStreamError):
    """No se pudo verificar el certificado del origen."""


class HTTPStatusError(PermanentStreamError):
    """Estado HTTP definitivo no esperado."""

    def __init__(self, status: int) -> None:
        super().__init__(f"HTTP {status}")
        self.status = status


@dataclass(frozen=True, slots=True)
class SSEEvent:
    """Evento SSE ya decodificado."""

    event: str
    data: str
    id: str | None = None


class SSEDecoder:
    """Decodificador incremental de Server-Sent Events.

    Acepta fragmentos arbitrarios, normaliza CRLF/CR/LF, descarta el BOM UTF-8,
    une varias líneas ``data`` y aplica un límite de tamaño por mensaje. El
    llamador usa ``message_remaining`` para acotar la siguiente lectura.
    """

    def __init__(
        self,
        *,
        max_event_bytes: int = MAX_EVENT_BYTES,
        message_timeout: float = MESSAGE_COMPLETION_TIMEOUT_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if max_event_bytes <= 0:
            raise ValueError("max_event_bytes debe ser positivo.")
        if message_timeout <= 0:
            raise ValueError("message_timeout debe ser positivo.")
        self._max_event_bytes = max_event_bytes
        self._message_timeout = message_timeout
        self._clock = clock
        self._buffer = bytearray()
        self._bom_checked = False
        self._event_type: str | None = None
        self._data: list[str] = []
        self._message_bytes = 0
        self._skip_lf = False
        self._count_skipped_lf = False
        self._last_id: str | None = None
        self._message_started_at: float | None = None

    @property
    def has_partial_message(self) -> bool:
        return self._message_started_at is not None

    def message_remaining(self, now: float | None = None) -> float:
        if self._message_started_at is None:
            return self._message_timeout
        current = self._clock() if now is None else now
        return self._message_timeout - (current - self._message_started_at)

    def feed(self, data: bytes) -> list[SSEEvent]:
        if not isinstance(data, (bytes, bytearray)):
            raise TypeError("data debe ser bytes.")
        now = self._clock()
        if self.has_partial_message and self.message_remaining(now) <= 0:
            raise SSEMessageTimeout("El mensaje SSE no se completó a tiempo.")
        self._buffer.extend(data)
        self._strip_bom()
        events: list[SSEEvent] = []
        while True:
            result = self._pop_line()
            if result is None:
                break
            line, wire_size = result
            if line:
                if self._message_started_at is None:
                    self._message_started_at = now
                self._message_bytes += wire_size
                self._check_size(self._message_bytes)
            self._process_line(line, events)
        if self._buffer and self._message_started_at is None:
            self._message_started_at = now
        elif not self._buffer and not self._message_bytes:
            self._message_started_at = None
        self._check_size(self._message_bytes + len(self._buffer))
        return events

    def _check_size(self, size: int) -> None:
        if size > self._max_event_bytes:
            raise SSEMessageTooLarge(
                "El mensaje SSE supera el tamaño máximo permitido."
            )

    def _strip_bom(self) -> None:
        if self._bom_checked:
            return
        buffer = self._buffer
        if len(buffer) >= 3:
            if buffer[:3] == _UTF8_BOM:
                del buffer[:3]
            self._bom_checked = True
        elif len(buffer) > 0 and not _UTF8_BOM.startswith(bytes(buffer)):
            self._bom_checked = True

    def _pop_line(self) -> tuple[bytes, int] | None:
        buffer = self._buffer
        if self._skip_lf and buffer:
            self._skip_lf = False
            if buffer[0] == 0x0A:
                del buffer[0]
                if self._count_skipped_lf:
                    self._message_bytes += 1
                    self._check_size(self._message_bytes)
        lf = buffer.find(b"\n")
        cr = buffer.find(b"\r")
        if lf == -1 and cr == -1:
            return None
        if cr == -1 or (lf != -1 and lf < cr):
            line = bytes(buffer[:lf])
            del buffer[: lf + 1]
            return line, lf + 1
        line = bytes(buffer[:cr])
        del buffer[: cr + 1]
        # CR ya termina la línea, incluso cuando sea el último byte recibido.
        self._skip_lf = True
        self._count_skipped_lf = bool(line)
        return line, cr + 1

    def _process_line(self, line: bytes, events: list[SSEEvent]) -> None:
        if not line:
            self._dispatch(events)
            return
        try:
            text = line.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise SSEProtocolError("Línea SSE con UTF-8 inválido.") from exc
        if text.startswith(":"):
            return
        if ":" in text:
            field, value = text.split(":", 1)
            if value.startswith(" "):
                value = value[1:]
        else:
            field, value = text, ""
        if field == "event":
            self._event_type = value
        elif field == "data":
            self._data.append(value)
        elif field == "id":
            if "\x00" not in value:
                self._last_id = value
        elif field == "retry":
            return

    def _dispatch(self, events: list[SSEEvent]) -> None:
        if not self._data:
            self._reset_message()
            return
        events.append(
            SSEEvent(
                event=self._event_type or "message",
                data="\n".join(self._data),
                id=self._last_id,
            )
        )
        self._reset_message()

    def _reset_message(self) -> None:
        self._event_type = None
        self._data.clear()
        self._message_bytes = 0
        self._message_started_at = None


class SSEConnection(Protocol):
    """Lectura incremental de un stream SSE."""

    def read(self, timeout: float) -> bytes: ...

    def close(self) -> None: ...


class Transport(Protocol):
    """Abre conexiones SSE hacia la fuente configurada."""

    def connect(
        self, config: RunConfig, *, connect_timeout: float
    ) -> SSEConnection: ...


def _require_source(source: SourceIdentity, expected: SourceIdentity) -> None:
    if source != expected:
        raise PermanentStreamError(
            "La fuente configurada no coincide con el destino autorizado."
        )


def stream_url(config: RunConfig) -> str:
    """Construye la URL de streaming a partir de la configuración validada."""
    if not isinstance(config, RunConfig):
        raise PermanentStreamError("Se requiere una RunConfig válida.")
    source = config.source
    path = f"{config.read_path}.json"
    if config.mode is ExecutionMode.EXPERIMENTAL:
        _require_source(source, EXPERIMENTAL_SOURCE)
        if source.emulator_host is None or source.emulator_port is None:
            raise PermanentStreamError("La fuente experimental está incompleta.")
        namespace = quote(source.namespace, safe="")
        return (
            f"http://{source.emulator_host}:{source.emulator_port}{path}"
            f"?ns={namespace}"
        )
    _require_source(source, PRODUCTION_SOURCE)
    return f"{source.database_url.rstrip('/')}{path}"


def _safe_port(parts) -> int | None:
    try:
        return parts.port
    except ValueError as exc:
        raise RedirectNotAllowed("Puerto de redirección inválido.") from exc


def validate_redirect_url(
    config: RunConfig,
    location: str,
    redirect_hosts: frozenset[str],
) -> str:
    """Valida una redirección 307 y devuelve la URL autorizada.

    Solo se admiten redirecciones al mismo esquema, host autorizado, puerto
    estándar y ruta de telemetría. No se permite cambiar la consulta ni el
    namespace.
    """
    if config.mode is ExecutionMode.EXPERIMENTAL:
        raise RedirectNotAllowed("El modo experimental no admite redirecciones.")
    if not isinstance(location, str) or not location.strip():
        raise RedirectNotAllowed("La redirección no incluye un Location válido.")
    try:
        parts = urlsplit(location)
    except ValueError as exc:
        raise RedirectNotAllowed("La redirección no es una URL válida.") from exc
    expected_scheme = "https"
    if parts.scheme != expected_scheme:
        raise RedirectNotAllowed(
            f"Esquema de redirección no autorizado: {parts.scheme!r}."
        )
    if parts.username is not None or parts.password is not None:
        raise RedirectNotAllowed("La redirección no puede incluir credenciales.")
    if parts.fragment:
        raise RedirectNotAllowed("La redirección no puede incluir fragmento.")
    host = parts.hostname
    if not host:
        raise RedirectNotAllowed("La redirección no incluye host.")
    host = host.lower()
    if host not in redirect_hosts:
        raise RedirectNotAllowed(f"Host de redirección no autorizado: {host}.")
    expected_port = 443
    port = _safe_port(parts)
    if port is not None and port != expected_port:
        raise RedirectNotAllowed(
            f"Puerto de redirección no autorizado: {port}."
        )
    expected_path = f"{config.read_path}.json"
    if parts.path != expected_path:
        raise RedirectNotAllowed(
            f"Ruta de redirección no autorizada: {parts.path!r}."
        )
    expected_query = ""
    if parts.query != expected_query:
        raise RedirectNotAllowed(
            "La redirección no puede cambiar el namespace ni la consulta."
        )
    return urlunsplit(
        (expected_scheme, parts.netloc, expected_path, expected_query, "")
    )


class StreamCloseError(RuntimeError):
    """La limpieza SSE no pudo confirmarse: conserva sus fallos y la causa previa."""

    def __init__(
        self, errors: tuple[BaseException, ...], *, original_error: BaseException | None = None,
    ) -> None:
        super().__init__("No se pudo confirmar el cierre de la conexión SSE.")
        self.errors = errors
        self.original_error = original_error


def _close_resources(
    connection: object, response: object | None, *, original_error: BaseException | None = None,
) -> None:
    errors: list[BaseException] = []
    for resource in (response, connection):
        if resource is not None:
            try:
                resource.close()  # type: ignore[attr-defined]
            except BaseException as exc:
                errors.append(exc)
    if errors:
        raise StreamCloseError(tuple(errors), original_error=original_error) from (original_error or errors[0])


class _HTTPSSEConnection:
    """Conexión SSE respaldada por ``http.client``."""

    def __init__(self, connection: object, response: object, sock: socket.socket | None) -> None:
        self._connection = connection
        self._response = response
        self._sock = sock

    def read(self, timeout: float) -> bytes:
        if timeout <= 0:
            raise StreamReadTimeout("Tiempo de lectura agotado.")
        sock = self._sock
        if sock is not None:
            try:
                sock.settimeout(timeout)
            except OSError as exc:
                raise TransientStreamError(
                    "No se pudo ajustar el tiempo de lectura."
                ) from exc
        try:
            chunk = self._response.read1(READ_CHUNK_BYTES)  # type: ignore[attr-defined]
        except (socket.timeout, TimeoutError) as exc:
            raise StreamReadTimeout("Tiempo de lectura agotado.") from exc
        except ssl.SSLCertVerificationError as exc:
            raise TLSValidationError("No se pudo verificar el certificado TLS.") from exc
        except (OSError, ssl.SSLError, http.client.HTTPException) as exc:
            raise TransientStreamError("Error al leer el stream.") from exc
        if not chunk:
            raise StreamEnded("La conexión de streaming terminó.")
        return chunk

    def close(self) -> None:
        _close_resources(self._connection, self._response)


class HTTPSTransport:
    """Transporte HTTP/HTTPS con validación estricta de destino."""

    def __init__(
        self,
        *,
        redirect_hosts: frozenset[str] = frozenset(),
        ssl_context: ssl.SSLContext | None = None,
        connection_factory: Callable[[str, int, float, bool], object] | None = None,
    ) -> None:
        self._redirect_hosts = frozenset(
            host.lower() for host in redirect_hosts
        )
        self._ssl_context = ssl_context or ssl.create_default_context()
        self._connection_factory = connection_factory

    def _new_connection(
        self, host: str, port: int, timeout: float, use_tls: bool
    ) -> object:
        if self._connection_factory is not None:
            return self._connection_factory(host, port, timeout, use_tls)
        if use_tls:
            return http.client.HTTPSConnection(
                host, port, timeout=timeout, context=self._ssl_context
            )
        return http.client.HTTPConnection(host, port, timeout=timeout)

    def connect(
        self,
        config: RunConfig,
        *,
        connect_timeout: float = CONNECT_TIMEOUT_SECONDS,
    ) -> SSEConnection:
        if connect_timeout <= 0:
            raise PermanentStreamError("connect_timeout debe ser positivo.")
        url = stream_url(config)
        redirects = 0
        while True:
            parts = urlsplit(url)
            scheme = parts.scheme
            if scheme not in ("http", "https"):
                raise PermanentStreamError(
                    f"Esquema no soportado: {scheme!r}."
                )
            host = parts.hostname
            if not host:
                raise PermanentStreamError("La URL no incluye host.")
            use_tls = scheme == "https"
            port = parts.port or (443 if use_tls else 80)
            target = parts.path or "/"
            if parts.query:
                target = f"{target}?{parts.query}"
            connection = self._new_connection(
                host, port, connect_timeout, use_tls
            )
            response = None
            try:
                try:
                    connection.connect()  # type: ignore[attr-defined]
                except ssl.SSLCertVerificationError as exc:
                    raise TLSValidationError("No se pudo verificar el certificado TLS.") from exc
                except (OSError, socket.timeout, ssl.SSLError) as exc:
                    raise TransientStreamError(
                        "No se pudo abrir la conexión de streaming."
                    ) from exc
                try:
                    connection.request(  # type: ignore[attr-defined]
                        "GET",
                        target,
                        headers={
                            "Accept": "text/event-stream",
                            "Cache-Control": "no-store",
                        },
                    )
                    sock = getattr(connection, "sock", None)
                    response = connection.getresponse()  # type: ignore[attr-defined]
                except ssl.SSLCertVerificationError as exc:
                    raise TLSValidationError("No se pudo verificar el certificado TLS.") from exc
                except (
                    OSError,
                    socket.timeout,
                    ssl.SSLError,
                    http.client.HTTPException,
                ) as exc:
                    raise TransientStreamError(
                        "No se pudo iniciar la lectura del stream."
                    ) from exc
                status = response.status  # type: ignore[attr-defined]
                if status == _REDIRECT_STATUS:
                    location = response.getheader("Location")  # type: ignore[attr-defined]
                    if redirects >= MAX_REDIRECTS:
                        raise RedirectNotAllowed(
                            "Se superó el máximo de redirecciones."
                        )
                    if not location:
                        raise RedirectNotAllowed(
                            "La redirección no incluye Location."
                        )
                    url = validate_redirect_url(
                        config, location, self._redirect_hosts
                    )
                elif status != 200:
                    if status in (408, 425, 429) or 500 <= status <= 599:
                        raise TransientStreamError(f"HTTP {status}.")
                    if status in (401, 403):
                        raise PermissionDeniedError(
                            f"Lectura rechazada por permisos (HTTP {status})."
                        )
                    raise HTTPStatusError(status)
                else:
                    content_type = response.getheader("Content-Type") or ""  # type: ignore[attr-defined]
                    if not content_type.lower().startswith("text/event-stream"):
                        raise PermanentStreamError(
                            "La respuesta no es text/event-stream."
                        )
                    return _HTTPSSEConnection(connection, response, sock)
            except BaseException as exc:
                _close_resources(connection, response, original_error=exc)
                raise
            # Un salto válido solo se sigue si el intento anterior se cerró sin errores.
            _close_resources(connection, response)
            redirects += 1
