import ssl
import unittest
from unittest import mock

from collector.sse import (
    HTTPStatusError,
    HTTPSTransport,
    PermissionDeniedError,
    PermanentStreamError,
    RedirectNotAllowed,
    SSEDecoder,
    SSEMessageTooLarge,
    SSEMessageTimeout,
    SSEProtocolError,
    StreamCloseError,
    TransientStreamError,
    TLSValidationError,
    stream_url,
    validate_redirect_url,
)
from crono.config import resolve_config


class _FakeSock:
    def __init__(self) -> None:
        self.timeouts: list[float] = []

    def settimeout(self, value: float) -> None:
        self.timeouts.append(value)


class _FakeResponse:
    def __init__(self, status, headers=None, chunks=None) -> None:
        self.status = status
        self._headers = {
            key.lower(): value for key, value in (headers or {}).items()
        }
        self._chunks = list(chunks or [])
        self.closed = False

    def getheader(self, name):
        return self._headers.get(name.lower())

    def read1(self, size):
        if self._chunks:
            return self._chunks.pop(0)
        return b""

    def close(self) -> None:
        self.closed = True


class _FakeConnection:
    def __init__(self, response) -> None:
        self.response = response
        self.sock = _FakeSock()
        self.connected = False
        self.closed = False
        self.requests = []

    def connect(self) -> None:
        self.connected = True

    def request(self, method, target, headers=None) -> None:
        self.requests.append((method, target, dict(headers or {})))

    def getresponse(self):
        return self.response

    def close(self) -> None:
        self.closed = True


def _factory(connections):
    hosts = []

    def make(host, port, timeout, use_tls):
        hosts.append((host, port, timeout, use_tls))
        return connections.pop(0)

    return make, hosts


class StreamUrlTests(unittest.TestCase):
    def test_operational_url(self) -> None:
        self.assertEqual(
            stream_url(resolve_config("operativo")),
            "https://burritounmsm-default-rtdb.firebaseio.com"
            "/ubicacion_buses.json",
        )

    def test_experimental_url(self) -> None:
        self.assertEqual(
            stream_url(resolve_config("experimental")),
            "http://127.0.0.1:9000/ubicacion_buses.json"
            "?ns=demo-el-burrito-i03i04",
        )


class RedirectValidationTests(unittest.TestCase):
    def test_authorized_redirect_is_accepted(self) -> None:
        config = resolve_config("operativo")
        url = validate_redirect_url(
            config,
            "https://alt.firebaseio.com/ubicacion_buses.json",
            frozenset({"alt.firebaseio.com"}),
        )
        self.assertEqual(
            url, "https://alt.firebaseio.com/ubicacion_buses.json"
        )

    def test_unauthorized_host_is_rejected(self) -> None:
        config = resolve_config("operativo")
        with self.assertRaises(RedirectNotAllowed):
            validate_redirect_url(
                config,
                "https://evil.example.com/ubicacion_buses.json",
                frozenset({"alt.firebaseio.com"}),
            )

    def test_wrong_path_is_rejected(self) -> None:
        config = resolve_config("operativo")
        with self.assertRaises(RedirectNotAllowed):
            validate_redirect_url(
                config,
                "https://alt.firebaseio.com/otro.json",
                frozenset({"alt.firebaseio.com"}),
            )

    def test_query_change_is_rejected(self) -> None:
        config = resolve_config("operativo")
        with self.assertRaises(RedirectNotAllowed):
            validate_redirect_url(
                config,
                "https://alt.firebaseio.com/ubicacion_buses.json?ns=x",
                frozenset({"alt.firebaseio.com"}),
            )

    def test_relative_location_is_rejected(self) -> None:
        config = resolve_config("operativo")
        with self.assertRaises(RedirectNotAllowed):
            validate_redirect_url(
                config, "/ubicacion_buses.json", frozenset()
            )

    def test_credentials_are_rejected(self) -> None:
        config = resolve_config("operativo")
        with self.assertRaises(RedirectNotAllowed):
            validate_redirect_url(
                config,
                "https://user:pass@alt.firebaseio.com/ubicacion_buses.json",
                frozenset({"alt.firebaseio.com"}),
            )


class TransportTests(unittest.TestCase):
    def test_pre_response_cleanup_retains_transient_cause(self):
        connection = _FakeConnection(None)
        factory, hosts = _factory([connection])
        wire_error = OSError("lectura de cabeceras")
        close_error = OSError("cierre de conexión")
        with (mock.patch.object(connection, "getresponse", side_effect=wire_error),
              mock.patch.object(connection, "close", side_effect=close_error) as close,
              self.assertRaises(StreamCloseError) as caught):
            HTTPSTransport(connection_factory=factory).connect(resolve_config("experimental"))
        error = caught.exception
        self.assertIsInstance(error.original_error, TransientStreamError)
        self.assertIs(error.original_error.__cause__, wire_error)
        self.assertIs(error.__cause__, error.original_error)
        self.assertEqual(error.errors, (close_error,))
        close.assert_called_once()
        self.assertEqual(len(hosts), 1)

    def test_redirect_cleanup_preserves_each_failure_and_does_not_follow(self):
        config = resolve_config("operativo")
        host = "example.test"
        for valid in (False, True):
            with self.subTest(valid=valid):
                location = f"https://{host}/ubicacion_buses.json" if valid else "https://example.test/otra.json"
                response = _FakeResponse(307, {"Location": location})
                connection = _FakeConnection(response)
                factory, hosts = _factory([connection])
                response_error = OSError("cierre de respuesta")
                connection_error = OSError("cierre de conexión")
                with (mock.patch.object(response, "close", side_effect=response_error) as response_close,
                      mock.patch.object(connection, "close", side_effect=connection_error) as connection_close,
                      self.assertRaises(StreamCloseError) as caught):
                    HTTPSTransport(redirect_hosts=frozenset({host}), connection_factory=factory).connect(config)
                error = caught.exception
                self.assertEqual(error.errors, (response_error, connection_error))
                if valid:
                    self.assertIsNone(error.original_error)
                else:
                    self.assertIsInstance(error.original_error, RedirectNotAllowed)
                self.assertEqual(len(hosts), 1)
                response_close.assert_called_once()
                connection_close.assert_called_once()

    def test_experimental_redirect_rejected_even_with_allowed_host(self) -> None:
        config = resolve_config("experimental")
        location = stream_url(config).replace(":9000", "")
        first = _FakeConnection(_FakeResponse(307, {"Location": location}))
        factory, hosts = _factory([first])
        transport = HTTPSTransport(
            redirect_hosts=frozenset({"127.0.0.1"}), connection_factory=factory,
        )
        with self.assertRaises(RedirectNotAllowed):
            transport.connect(config)
        self.assertTrue(first.closed)
        self.assertEqual(len(hosts), 1)

    def test_certificate_verification_failure_is_permanent(self) -> None:
        class InvalidCertificate(_FakeConnection):
            def connect(self):
                raise ssl.SSLCertVerificationError("certificado inválido")

        connection = InvalidCertificate(None)
        factory, _ = _factory([connection])
        with self.assertRaises(TLSValidationError):
            HTTPSTransport(connection_factory=factory).connect(resolve_config("operativo"))
        self.assertTrue(connection.closed)

    def test_successful_stream(self) -> None:
        config = resolve_config("operativo")
        response = _FakeResponse(
            200,
            {"Content-Type": "text/event-stream"},
            [b"data: x\n\n"],
        )
        connection = _FakeConnection(response)
        factory, hosts = _factory([connection])
        transport = HTTPSTransport(connection_factory=factory)

        stream = transport.connect(config, connect_timeout=5)
        self.assertEqual(stream.read(5), b"data: x\n\n")
        self.assertIn(5, connection.sock.timeouts)
        self.assertEqual(hosts[0][0], "burritounmsm-default-rtdb.firebaseio.com")
        self.assertTrue(hosts[0][3])
        self.assertEqual(connection.requests[0][0], "GET")
        self.assertEqual(
            connection.requests[0][1], "/ubicacion_buses.json"
        )
        self.assertEqual(
            connection.requests[0][2]["Accept"], "text/event-stream"
        )
        stream.close()
        self.assertTrue(connection.closed)
        self.assertTrue(response.closed)

    def test_5xx_is_transient(self) -> None:
        config = resolve_config("operativo")
        factory, _ = _factory(
            [_FakeConnection(_FakeResponse(503))]
        )
        transport = HTTPSTransport(connection_factory=factory)
        with self.assertRaises(TransientStreamError):
            transport.connect(config)

    def test_403_is_permission(self) -> None:
        config = resolve_config("operativo")
        factory, _ = _factory(
            [_FakeConnection(_FakeResponse(403))]
        )
        transport = HTTPSTransport(connection_factory=factory)
        with self.assertRaises(PermissionDeniedError):
            transport.connect(config)

    def test_other_status_is_permanent(self) -> None:
        config = resolve_config("operativo")
        factory, _ = _factory(
            [_FakeConnection(_FakeResponse(301))]
        )
        transport = HTTPSTransport(connection_factory=factory)
        with self.assertRaises(HTTPStatusError):
            transport.connect(config)

    def test_wrong_content_type_is_rejected(self) -> None:
        config = resolve_config("operativo")
        factory, _ = _factory(
            [
                _FakeConnection(
                    _FakeResponse(
                        200, {"Content-Type": "application/json"}
                    )
                )
            ]
        )
        transport = HTTPSTransport(connection_factory=factory)
        with self.assertRaises(PermanentStreamError):
            transport.connect(config)

    def test_unauthorized_redirect_is_rejected(self) -> None:
        config = resolve_config("operativo")
        factory, _ = _factory(
            [
                _FakeConnection(
                    _FakeResponse(
                        307,
                        {
                            "Location": (
                                "https://evil.example.com"
                                "/ubicacion_buses.json"
                            )
                        },
                    )
                )
            ]
        )
        transport = HTTPSTransport(connection_factory=factory)
        with self.assertRaises(RedirectNotAllowed):
            transport.connect(config)

    def test_authorized_redirect_is_followed(self) -> None:
        config = resolve_config("operativo")
        first = _FakeConnection(
            _FakeResponse(
                307,
                {"Location": "https://alt.firebaseio.com/ubicacion_buses.json"},
            )
        )
        second = _FakeConnection(
            _FakeResponse(200, {"Content-Type": "text/event-stream"})
        )
        factory, hosts = _factory([first, second])
        transport = HTTPSTransport(
            redirect_hosts=frozenset({"alt.firebaseio.com"}),
            connection_factory=factory,
        )
        stream = transport.connect(config)
        self.assertEqual(hosts[1][0], "alt.firebaseio.com")
        stream.close()

    def test_too_many_redirects_are_rejected(self) -> None:
        config = resolve_config("operativo")
        location = "https://alt.firebaseio.com/ubicacion_buses.json"
        connections = [
            _FakeConnection(_FakeResponse(307, {"Location": location}))
            for _ in range(4)
        ]
        factory, _ = _factory(connections)
        transport = HTTPSTransport(
            redirect_hosts=frozenset({"alt.firebaseio.com"}),
            connection_factory=factory,
        )
        with self.assertRaises(RedirectNotAllowed):
            transport.connect(config)


class SSEDecoderTests(unittest.TestCase):
    def test_every_split_preserves_crlf_cr_and_lf_including_final_cr(self) -> None:
        payload = b"event: put\r\ndata: one\r\n\r\ndata: two\n\ndata: three\r\r"
        for split in range(len(payload) + 1):
            with self.subTest(split=split):
                decoder = SSEDecoder()
                events = decoder.feed(payload[:split]) + decoder.feed(payload[split:])
                self.assertEqual([(e.event, e.data) for e in events],
                                 [("put", "one"), ("message", "two"), ("message", "three")])
                self.assertFalse(decoder.has_partial_message)

    def test_size_counts_wire_bytes_across_lines_and_partial_buffer(self) -> None:
        line = "data: é\r\n".encode()
        decoder = SSEDecoder(max_event_bytes=len(line) * 2)
        self.assertEqual(decoder.feed(line + line[:-1]), [])
        self.assertEqual(decoder.feed(b"\n\r")[0].data, "é\né")
        decoder = SSEDecoder(max_event_bytes=len(line) * 2 - 1)
        decoder.feed(line + line[:-1])
        with self.assertRaises(SSEMessageTooLarge):
            decoder.feed(b"\n\r")
        decoder = SSEDecoder(max_event_bytes=len(line) + 2)
        decoder.feed(line)
        with self.assertRaises(SSEMessageTooLarge):
            decoder.feed(b"dat")

    def test_partial_first_line_times_out_even_if_next_chunk_completes_it(self) -> None:
        now = [0.0]
        decoder = SSEDecoder(clock=lambda: now[0])
        self.assertEqual(decoder.feed(b"da"), [])
        now[0] = 29.0
        self.assertEqual(decoder.feed(b"ta"), [])
        self.assertEqual(decoder.message_remaining(), 1.0)
        now[0] = 30.0
        with self.assertRaises(SSEMessageTimeout):
            decoder.feed(b": late\n\n")

    def test_parses_event(self) -> None:
        decoder = SSEDecoder()
        events = decoder.feed(b'event: put\ndata: {"a":1}\n\n')
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].event, "put")
        self.assertEqual(events[0].data, '{"a":1}')

    def test_joins_multiline_data(self) -> None:
        decoder = SSEDecoder()
        events = decoder.feed(b"event: patch\ndata: line1\ndata: line2\n\n")
        self.assertEqual(events[0].data, "line1\nline2")

    def test_ignores_comments(self) -> None:
        decoder = SSEDecoder()
        events = decoder.feed(b": comment\ndata: x\n\n")
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].data, "x")

    def test_handles_crlf_and_cr(self) -> None:
        decoder = SSEDecoder()
        events = decoder.feed(b"event: put\rdata: x\r\n\r\n")
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].event, "put")
        self.assertEqual(events[0].data, "x")

    def test_strips_utf8_bom(self) -> None:
        decoder = SSEDecoder()
        events = decoder.feed(b"\xef\xbb\xbfevent: put\ndata: x\n\n")
        self.assertEqual(events[0].event, "put")

    def test_handles_fragmentation(self) -> None:
        decoder = SSEDecoder()
        payload = b'event: put\ndata: {"a":1}\n\n'
        events = []
        for index in range(len(payload)):
            events.extend(decoder.feed(payload[index : index + 1]))
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].data, '{"a":1}')

    def test_handles_multiple_events_in_one_chunk(self) -> None:
        decoder = SSEDecoder()
        events = decoder.feed(b"data: a\n\ndata: b\n\n")
        self.assertEqual([event.data for event in events], ["a", "b"])

    def test_line_without_colon_is_empty_data(self) -> None:
        decoder = SSEDecoder()
        events = decoder.feed(b"data\n\n")
        self.assertEqual(events[0].data, "")

    def test_id_is_preserved(self) -> None:
        decoder = SSEDecoder()
        events = decoder.feed(b"id: 7\ndata: x\n\n")
        self.assertEqual(events[0].id, "7")

    def test_oversized_event_is_rejected(self) -> None:
        decoder = SSEDecoder(max_event_bytes=16)
        with self.assertRaises(SSEMessageTooLarge):
            decoder.feed(b"data: " + b"x" * 32 + b"\n\n")

    def test_invalid_utf8_is_rejected(self) -> None:
        decoder = SSEDecoder()
        with self.assertRaises(SSEProtocolError):
            decoder.feed(b"data: \xff\n\n")

    def test_message_timeout_is_tracked(self) -> None:
        now = [0.0]
        decoder = SSEDecoder(clock=lambda: now[0], message_timeout=30.0)
        decoder.feed(b'data: {"a":1}\n')
        self.assertTrue(decoder.has_partial_message)
        self.assertAlmostEqual(decoder.message_remaining(), 30.0)
        now[0] = 29.0
        self.assertAlmostEqual(decoder.message_remaining(), 1.0)
        now[0] = 31.0
        self.assertLess(decoder.message_remaining(), 0.0)


if __name__ == "__main__":
    unittest.main()
