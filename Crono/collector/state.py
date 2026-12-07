"""Reconstrucción y validación del estado de vehículos de RTDB.

El estado replica el subárbol ``/ubicacion_buses``. Los eventos ``put`` y
``patch`` se aplican sobre un diccionario anidado y luego se determina qué
vehículos de primer nivel cambiaron. La validación de una observación ocurre
solo al momento de persistirla; un estado inválido no se reemplaza por datos de
una conexión anterior.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

_MAX_TIMESTAMP = 2**63 - 1
_INVALID = object()
_FIELDS = ("latitude", "longitude", "speed", "heading", "timestamp", "isActive")


class StateError(ValueError):
    """Estado de réplica inválido o evento no aplicable."""


class SnapshotRequired(StateError):
    """Se recibió un delta sin una línea de base de raíz."""


@dataclass(frozen=True, slots=True)
class VehicleState:
    """Observación de telemetría validada."""

    latitude: float
    longitude: float
    speed: float | None
    heading: float | None
    published_at: int
    is_active: bool


@dataclass(frozen=True, slots=True)
class ApplyResult:
    """Efecto de aplicar un evento sobre la réplica."""

    baseline: bool
    affected: tuple[str, ...]
    removed: tuple[str, ...]
    vehicle_count: int


class StateReplica:
    """Réplica en memoria del subárbol de ubicaciones."""

    def __init__(self) -> None:
        self._root: Any = None
        self._baseline_done = False

    @property
    def baseline_done(self) -> bool:
        return self._baseline_done

    @property
    def vehicle_count(self) -> int:
        return len(self._top_level())

    def apply(self, event: str, payload: Any) -> ApplyResult:
        if event not in ("put", "patch"):
            raise StateError(f"Evento de estado no soportado: {event!r}.")
        if not isinstance(payload, dict):
            raise StateError("El payload SSE debe ser un objeto.")
        if "path" not in payload or "data" not in payload:
            raise StateError("El payload SSE debe incluir path y data.")
        path = payload["path"]
        segments = _path_segments(path)
        data = payload["data"]
        if event == "patch" and not isinstance(data, dict):
            raise StateError("El payload de patch debe ser un objeto.")
        if not self._baseline_done:
            if event != "put" or path != "/":
                raise SnapshotRequired("Se esperaba un snapshot put de raíz.")
            if data is not None and not isinstance(data, dict):
                raise StateError("El snapshot de raíz debe ser un objeto o null.")
            self._root = data
            self._baseline_done = True
            return ApplyResult(True, (), (), self.vehicle_count)
        if event == "put":
            return self._apply_put(segments, data)
        return self._apply_patch(segments, data)

    def observation(self, bus_id: str) -> VehicleState | None:
        if not isinstance(bus_id, str) or not bus_id:
            return None
        return _coerce_vehicle(self._top_level().get(bus_id))

    def _apply_put(self, segments: tuple[str, ...], data: Any) -> ApplyResult:
        top = self._top_level()
        candidates = (segments[0],) if segments else top
        before = self._fingerprints(candidates)
        self._set_at(segments, data)
        touched = (
            {segments[0]} if segments else before.keys() | self._top_level().keys()
        )
        return self._changes(before, touched)

    def _apply_patch(self, segments: tuple[str, ...], data: Any) -> ApplyResult:
        updates = []
        for key, value in data.items():
            if not isinstance(key, str):
                raise StateError("Las claves de patch deben ser cadenas.")
            key_segments = _path_segments(key)
            if not key_segments:
                raise StateError("Las claves de patch no pueden ser vacías.")
            full = segments + key_segments
            updates.append((full, value))
        touched = {full[0] for full, _ in updates}
        before = self._fingerprints(touched)
        for full, value in updates:
            self._set_at(full, value)
        return self._changes(before, touched)

    def _fingerprints(self, candidates: Iterable[str]) -> dict[str, object]:
        top = self._top_level()
        return {key: _fingerprint(top[key]) for key in candidates if key in top}

    def _changes(self, before: dict[str, object], touched: set[str]) -> ApplyResult:
        after = self._top_level()
        removed = tuple(sorted(bus for bus in before if bus not in after))
        affected = tuple(sorted(
            bus for bus in touched if bus in after
            and (bus not in before or before[bus] != _fingerprint(after[bus]))
        ))
        return ApplyResult(
            baseline=False,
            affected=affected,
            removed=removed,
            vehicle_count=len(after),
        )

    def _top_level(self) -> dict[str, Any]:
        root = self._root
        return root if isinstance(root, dict) else {}

    def _set_at(self, segments: tuple[str, ...], value: Any) -> None:
        if not segments:
            self._root = value
            return
        if not isinstance(self._root, dict):
            self._root = {}
        node = self._root
        for segment in segments[:-1]:
            child = node.get(segment)
            if not isinstance(child, dict):
                if value is None:
                    return
                child = {}
                node[segment] = child
            node = child
        last = segments[-1]
        if value is None:
            node.pop(last, None)
        else:
            node[last] = value


def _path_segments(path: Any) -> tuple[str, ...]:
    if not isinstance(path, str):
        raise StateError("El campo path debe ser una cadena.")
    stripped = path.strip("/")
    if not stripped:
        return ()
    segments: list[str] = []
    for part in stripped.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            raise StateError("La ruta no puede contener '..'.")
        segments.append(part)
    return tuple(segments)


def _fingerprint(raw: Any) -> object:
    observation = _coerce_vehicle(raw)
    if observation is not None or not isinstance(raw, dict):
        return observation
    # Solo interesan los campos que intervienen en la observación.
    return tuple(raw.get(key) for key in _FIELDS)


def _finite_number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        number = float(value)
    except (OverflowError, ValueError, TypeError):
        return None
    if not math.isfinite(number):
        return None
    return number


def _optional_number(raw: dict[str, Any], key: str) -> Any:
    if key not in raw or raw[key] is None:
        return None
    number = _finite_number(raw[key])
    return _INVALID if number is None else number


def _coerce_vehicle(raw: Any) -> VehicleState | None:
    if not isinstance(raw, dict):
        return None
    latitude = _finite_number(raw.get("latitude"))
    longitude = _finite_number(raw.get("longitude"))
    if latitude is None or longitude is None:
        return None
    if not -90.0 <= latitude <= 90.0:
        return None
    if not -180.0 <= longitude <= 180.0:
        return None
    published_at = raw.get("timestamp")
    if isinstance(published_at, bool) or not isinstance(published_at, int):
        return None
    if published_at <= 0 or published_at > _MAX_TIMESTAMP:
        return None
    is_active = raw.get("isActive")
    if not isinstance(is_active, bool):
        return None
    speed = _optional_number(raw, "speed")
    if speed is _INVALID:
        return None
    heading = _optional_number(raw, "heading")
    if heading is _INVALID:
        return None
    if speed is not None and speed < 0.0:
        return None
    if heading is not None and not 0.0 <= heading <= 360.0:
        return None
    return VehicleState(
        latitude=latitude,
        longitude=longitude,
        speed=speed,
        heading=heading,
        published_at=published_at,
        is_active=is_active,
    )
