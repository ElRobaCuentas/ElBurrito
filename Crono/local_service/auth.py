"""Autorización administrativa para el control local, independiente de la fuente SSE."""

import base64
import binascii
import http.client
import json
import re
from contextlib import closing
from time import time
from typing import Callable
from urllib.parse import urlencode, quote, urlsplit

from crono.config import PRODUCTION_SOURCE

_PROJECT = "burritounmsm"
_RTDB_HOST = urlsplit(PRODUCTION_SOURCE.database_url).hostname
_AUTH_HOST = "identitytoolkit.googleapis.com"
_MAX_RESPONSE = 32 * 1024
_TIMEOUT = 2.5
_INVALID_CREDENTIALS = {"INVALID_ID_TOKEN", "TOKEN_EXPIRED", "USER_NOT_FOUND", "USER_DISABLED"}


class InvalidToken(Exception):
    pass


class AccessDenied(Exception):
    pass


class AuthorizationUnavailable(Exception):
    pass


def _reject_constant(value: str) -> None:
    raise ValueError("Constante ajena a JSON.")


def _safe_uid(uid: object) -> bool:
    return isinstance(uid, str) and bool(uid.strip()) and len(uid) <= 128 and not any(
        char in ".#$[]/" or ord(char) < 32 or ord(char) == 127 or 0xD800 <= ord(char) <= 0xDFFF
        for char in uid
    )


def _candidate(token: str, now: float) -> tuple[str, int]:
    # Filtro preliminar: estas afirmaciones no autentican a nadie.
    if len(token) > 8192 or not re.fullmatch(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", token):
        raise InvalidToken
    try:
        header, claims = [json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)),
                                     parse_constant=_reject_constant)
                          for part in token.split(".")[:2]]
        if not isinstance(header, dict) or not isinstance(claims, dict):
            raise InvalidToken
        uid = claims.get("sub")
        if (header.get("alg") != "RS256" or not isinstance(header.get("kid"), str) or not header["kid"]
                or claims.get("aud") != _PROJECT or claims.get("iss") != f"https://securetoken.google.com/{_PROJECT}"
                or not _safe_uid(uid)
                or any(type(claims.get(key)) is not int for key in ("exp", "iat", "auth_time"))
                or not 0 < claims["auth_time"] <= claims["iat"] <= now < claims["exp"]):
            raise InvalidToken
        return uid, claims["auth_time"]
    except (ValueError, binascii.Error, RecursionError):
        raise InvalidToken from None


class FirebaseAdminAuthorization:
    def __init__(self, api_key: str, *, connection_factory: Callable = http.client.HTTPSConnection,
                 clock: Callable[[], float] = time) -> None:
        if not isinstance(api_key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", api_key):
            raise ValueError("Se requiere la clave cliente del proyecto autorizado.")
        self._api_key = api_key
        self._connect = connection_factory
        self._clock = clock

    def _read_json(self, host: str, target: str, *, body: bytes | None = None) -> tuple[int, object]:
        headers = {"Accept": "application/json", "Connection": "close"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        try:
            # http.client no sigue redirecciones. Los destinos son constantes.
            with closing(self._connect(host, timeout=_TIMEOUT)) as connection:
                connection.request("POST" if body is not None else "GET", target, body, headers)
                with closing(connection.getresponse()) as response:
                    status = response.status
                    if status not in (200, 400, 401, 403):
                        raise AuthorizationUnavailable
                    if body is None and status in (401, 403):
                        return status, None
                    raw = response.read(_MAX_RESPONSE + 1)
                    if len(raw) > _MAX_RESPONSE:
                        raise AuthorizationUnavailable
                    return status, json.loads(raw, parse_constant=_reject_constant)
        except (OSError, http.client.HTTPException, ValueError, RecursionError):
            raise AuthorizationUnavailable from None

    def __call__(self, token: str) -> bool:
        uid, auth_time = _candidate(token, self._clock())
        # RTDB usa 401 tanto para token inválido como para denegación por reglas.
        # Firebase Auth valida primero el token completo y devuelve su identidad.
        status, account = self._read_json(
            _AUTH_HOST, "/v1/accounts:lookup?" + urlencode({"key": self._api_key}),
            body=json.dumps({"idToken": token}).encode("ascii"),
        )
        if status != 200:
            error = account.get("error") if isinstance(account, dict) else None
            code = error.get("message") if isinstance(error, dict) else None
            if isinstance(code, str) and code in _INVALID_CREDENTIALS:
                raise InvalidToken
            raise AuthorizationUnavailable
        users = account.get("users") if isinstance(account, dict) else None
        if not isinstance(users, list) or len(users) != 1 or not isinstance(users[0], dict):
            raise AuthorizationUnavailable
        user = users[0]
        if not _safe_uid(user.get("localId")):
            raise AuthorizationUnavailable
        if user["localId"] != uid or user.get("disabled") is True:
            raise InvalidToken
        valid_since = user.get("validSince")
        if valid_since is not None:
            if not isinstance(valid_since, str) or not re.fullmatch(r"[0-9]{1,16}", valid_since):
                raise AuthorizationUnavailable
            if auth_time < int(valid_since):
                raise InvalidToken

        status, admin = self._read_json(
            _RTDB_HOST, f"/administradores/{quote(uid, safe='')}.json?" +
            urlencode({"auth": token, "ns": PRODUCTION_SOURCE.namespace, "shallow": "true", "timeout": "2s"}),
        )
        if status in (401, 403) or (status == 200 and admin is None):
            raise AccessDenied
        if status != 200:
            raise AuthorizationUnavailable
        return True
