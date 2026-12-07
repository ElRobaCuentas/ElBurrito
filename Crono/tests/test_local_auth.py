import base64
import json
import unittest
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

from local_service.auth import AccessDenied, AuthorizationUnavailable, FirebaseAdminAuthorization, InvalidToken

NOW = 1800000000
PROJECT = "burritounmsm"


def token(*, project=PROJECT, alg="RS256", **changes):
    claims = dict(sub="fixture-user", aud=project, iss=f"https://securetoken.google.com/{project}",
                  iat=NOW - 1, auth_time=NOW - 10, exp=NOW + 600)
    claims.update(changes)

    def part(value):
        return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")

    return f"{part({'alg': alg, 'kid': 'fixture'})}.{part(claims)}.fixture"


def response(status, value):
    http = Mock()
    http.status = status
    http.read.return_value = json.dumps(value).encode()
    connection = Mock()
    connection.getresponse.return_value = http
    return connection


class FirebaseAuthorizationTests(unittest.TestCase):
    def verifier(self, *responses):
        factory = Mock(side_effect=list(responses))
        return FirebaseAdminAuthorization("fixture-key", connection_factory=factory, clock=lambda: NOW), factory

    def test_rejects_malformed_expired_foreign_and_unsafe_uid_before_network(self):
        verify, factory = self.verifier()
        for credential in ("bad", token(exp=NOW), token(project="demo-other"), token(alg="none"), token(sub="../x")):
            with self.subTest(credential_kind=credential[:8]), self.assertRaises(InvalidToken):
                verify(credential)
        factory.assert_not_called()

    def test_cloud_validation_then_fresh_private_rtdb_read_for_each_request(self):
        identity = {"users": [{"localId": "fixture-user"}]}
        lookup, node, next_lookup, deleted = (
            response(200, identity), response(200, {"fixture": True}), response(200, identity), response(401, None),
        )
        verify, factory = self.verifier(lookup, node, next_lookup, deleted)
        credential = token()
        self.assertIs(verify(credential), True)
        with self.assertRaises(AccessDenied):
            verify(credential)
        self.assertEqual(factory.call_count, 4)
        self.assertEqual(factory.call_args_list[0].args, ("identitytoolkit.googleapis.com",))
        self.assertEqual(factory.call_args_list[1].args, ("burritounmsm-default-rtdb.firebaseio.com",))
        method, target, payload, _ = lookup.request.call_args.args
        self.assertEqual((method, urlsplit(target).path), ("POST", "/v1/accounts:lookup"))
        self.assertEqual(json.loads(payload), {"idToken": credential})
        method, target, payload, _ = node.request.call_args.args
        self.assertEqual((method, urlsplit(target).path, payload), ("GET", "/administradores/fixture-user.json", None))
        self.assertEqual(parse_qs(urlsplit(target).query)["auth"], [credential])
        for conn in (lookup, node, next_lookup, deleted):
            conn.close.assert_called_once()
            conn.getresponse.return_value.close.assert_called_once()

    def test_identity_lookup_rejects_invalid_disabled_revoked_and_uid_mismatch(self):
        for status, value in (
            (400, {"error": {"message": "INVALID_ID_TOKEN"}}),
            (200, {"users": [{"localId": "fixture-user", "disabled": True}]}),
            (200, {"users": [{"localId": "fixture-user", "validSince": str(NOW - 5)}]}),
            (200, {"users": [{"localId": "someone-else"}]}),
        ):
            with self.subTest(status=status, value=value):
                verify, factory = self.verifier(response(status, value))
                with self.assertRaises(InvalidToken):
                    verify(token())
                self.assertEqual(factory.call_count, 1)

    def test_no_role_returns_denied_for_null_and_rules_rejection(self):
        identity = {"users": [{"localId": "fixture-user"}]}
        for status in (200, 401, 403):
            with self.subTest(status=status):
                verify, _ = self.verifier(response(200, identity), response(status, None))
                with self.assertRaises(AccessDenied):
                    verify(token())

    def test_unavailable_redirect_malformed_and_oversize_never_pass(self):
        identity = {"users": [{"localId": "fixture-user"}]}
        oversized = response(200, {})
        oversized.getresponse.return_value.read.return_value = b" " * 40000
        for upstream in (response(307, {}), response(503, {}), response(200, {}), oversized):
            with self.subTest(status=upstream.getresponse.return_value.status):
                verify, factory = self.verifier(upstream)
                with self.assertRaises(AuthorizationUnavailable):
                    verify(token())
                self.assertEqual(factory.call_count, 1)
        verify, factory = self.verifier(response(200, identity), response(302, {}))
        with self.assertRaises(AuthorizationUnavailable):
            verify(token())
        self.assertEqual(factory.call_count, 2)
        malformed = response(200, None)
        malformed.getresponse.return_value.read.return_value = b"NaN"
        verify, _ = self.verifier(response(200, identity), malformed)
        with self.assertRaises(AuthorizationUnavailable):
            verify(token())

    def test_timeout_is_sanitized(self):
        verify, factory = self.verifier(TimeoutError("sensitive-fixture"))
        with self.assertRaises(AuthorizationUnavailable) as exc:
            verify(token())
        self.assertNotIn("sensitive-fixture", str(exc.exception))
        self.assertGreater(factory.call_args.kwargs["timeout"], 0)
