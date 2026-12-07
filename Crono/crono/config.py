"""Configuración validada para separar sesiones operativas y experimentales."""

from __future__ import annotations

import enum
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Final

PROJECT_ROOT: Final[Path] = Path(__file__).resolve().parent.parent
DATA_DIR: Final[Path] = PROJECT_ROOT / "data"
TELEMETRY_PATH: Final[str] = "/ubicacion_buses"


class ConfigurationError(ValueError):
    """Configuración ausente, ambigua, contradictoria o inválida."""


class ExecutionMode(enum.StrEnum):
    OPERATIVO = "operativo"
    EXPERIMENTAL = "experimental"


class DataClassification(enum.StrEnum):
    OPERATIONAL = "operational"
    EXPERIMENTAL = "experimental"


class SourceKind(enum.StrEnum):
    PRODUCTION = "production"
    EXPERIMENTAL = "experimental"


@dataclass(frozen=True, slots=True)
class SourceIdentity:
    kind: SourceKind
    database_url: str
    namespace: str
    read_only: bool = True
    emulator_host: str | None = None
    emulator_port: int | None = None


# Endpoint productivo tomado de AdminWeb/README.md (PULSO_TRIP_SOURCE).
PRODUCTION_SOURCE: Final[SourceIdentity] = SourceIdentity(
    kind=SourceKind.PRODUCTION,
    database_url="https://burritounmsm-default-rtdb.firebaseio.com",
    namespace="burritounmsm-default-rtdb",
)

# Endpoint y namespace de FirebaseLab, verificados en
# FirebaseLab/firebase.json y Driver/android/app/build.gradle (pilotLab).
EXPERIMENTAL_SOURCE: Final[SourceIdentity] = SourceIdentity(
    kind=SourceKind.EXPERIMENTAL,
    database_url="https://demo-el-burrito-i03i04.firebaseio.com",
    namespace="demo-el-burrito-i03i04",
    emulator_host="127.0.0.1",
    emulator_port=9000,
)

_STORAGE_FILENAMES: Final[dict[ExecutionMode, str]] = {
    ExecutionMode.OPERATIVO: "operativo.db",
    ExecutionMode.EXPERIMENTAL: "experimental.db",
}

_CLASSIFICATIONS: Final[dict[ExecutionMode, DataClassification]] = {
    ExecutionMode.OPERATIVO: DataClassification.OPERATIONAL,
    ExecutionMode.EXPERIMENTAL: DataClassification.EXPERIMENTAL,
}

_SOURCES: Final[dict[ExecutionMode, SourceIdentity]] = {
    ExecutionMode.OPERATIVO: PRODUCTION_SOURCE,
    ExecutionMode.EXPERIMENTAL: EXPERIMENTAL_SOURCE,
}


def _coerce_mode(mode: ExecutionMode | str | None) -> ExecutionMode:
    if mode is None:
        raise ConfigurationError(
            "Falta el modo de ejecución. Elegí explícitamente 'operativo' o "
            "'experimental'; no existe un modo predeterminado."
        )
    if isinstance(mode, ExecutionMode):
        return mode
    if isinstance(mode, str):
        try:
            return ExecutionMode(mode)
        except ValueError as exc:
            raise ConfigurationError(
                f"Modo desconocido: {mode!r}. Valores permitidos: "
                "'operativo', 'experimental'."
            ) from exc
    raise ConfigurationError(
        f"Modo inválido: {mode!r}. Se esperaba 'operativo' o 'experimental'."
    )


def source_for_mode(mode: ExecutionMode) -> SourceIdentity:
    """Devuelve la única fuente admitida para el modo indicado."""
    if not isinstance(mode, ExecutionMode):
        raise ConfigurationError(f"Modo inválido: {mode!r}.")
    return _SOURCES[mode]


def classification_for_mode(mode: ExecutionMode) -> DataClassification:
    """Devuelve la clasificación de datos que corresponde al modo."""
    if not isinstance(mode, ExecutionMode):
        raise ConfigurationError(f"Modo inválido: {mode!r}.")
    return _CLASSIFICATIONS[mode]


def storage_path_for(mode: ExecutionMode) -> Path:
    """Resuelve el almacenamiento canónico sin depender del directorio actual.

    Se resuelve el directorio, pero no el nombre final del archivo. Así una base
    enlazada simbólicamente no puede ocultarse detrás de la ruta canónica.
    """
    if not isinstance(mode, ExecutionMode):
        raise ConfigurationError(f"Modo inválido: {mode!r}.")
    return DATA_DIR.resolve(strict=False) / _STORAGE_FILENAMES[mode]


def _normalized(path: Path) -> str:
    return os.path.normcase(os.path.abspath(str(path)))


def _validate_source(mode: ExecutionMode, source: object) -> SourceIdentity:
    expected = source_for_mode(mode)
    if not isinstance(source, SourceIdentity):
        raise ConfigurationError(
            "La fuente debe ser una identidad de fuente válida."
        )
    if source.kind is not expected.kind:
        raise ConfigurationError(
            f"El modo {mode.value} exige una fuente {expected.kind.value}; "
            f"se recibió {source.kind.value}."
        )
    if source.database_url != expected.database_url:
        raise ConfigurationError(
            f"URL de base de datos no autorizada para el modo {mode.value}: "
            f"{source.database_url!r}."
        )
    if source.namespace != expected.namespace:
        raise ConfigurationError(
            f"Namespace no autorizado para el modo {mode.value}: "
            f"{source.namespace!r}."
        )
    if source.read_only is not True:
        raise ConfigurationError(
            "Las futuras conexiones a Firebase deben ser de solo lectura."
        )
    if source.emulator_host != expected.emulator_host:
        raise ConfigurationError(
            f"Host de emulador no autorizado para el modo {mode.value}: "
            f"{source.emulator_host!r}."
        )
    if source.emulator_port != expected.emulator_port:
        raise ConfigurationError(
            f"Puerto de emulador no autorizado para el modo {mode.value}: "
            f"{source.emulator_port!r}."
        )
    return source


def _validate_storage(mode: ExecutionMode, storage_path: object) -> Path:
    expected = storage_path_for(mode)
    try:
        candidate = Path(storage_path).expanduser()
        if not candidate.is_absolute():
            raise ConfigurationError(
                "La ruta de almacenamiento debe ser absoluta para no depender "
                "del directorio de ejecución."
            )
        candidate = candidate.resolve(strict=False)
    except (OSError, RuntimeError, TypeError) as exc:
        raise ConfigurationError(
            f"Ruta de almacenamiento inválida para el modo {mode.value}: "
            f"{storage_path!r}."
        ) from exc
    if _normalized(candidate) != _normalized(expected):
        raise ConfigurationError(
            f"El almacenamiento del modo {mode.value} debe ser {expected}; "
            f"se recibió {candidate}."
        )
    return expected


@dataclass(frozen=True, slots=True)
class RunConfig:
    """Configuración inmutable de una futura sesión de recopilación."""

    mode: ExecutionMode
    source: SourceIdentity
    storage_path: Path
    classification: DataClassification
    read_path: str = TELEMETRY_PATH
    read_only: bool = True
    fallback_allowed: bool = False
    training_eligible_by_default: bool = False

    def __post_init__(self) -> None:
        if not isinstance(self.mode, ExecutionMode):
            raise ConfigurationError(f"Modo inválido: {self.mode!r}.")
        if not isinstance(self.source, SourceIdentity):
            raise ConfigurationError("La fuente configurada no es válida.")
        if self.source != source_for_mode(self.mode):
            raise ConfigurationError(
                f"La fuente configurada no corresponde al modo {self.mode.value}."
            )
        if self.classification is not classification_for_mode(self.mode):
            raise ConfigurationError(
                f"La clasificación de datos no corresponde al modo "
                f"{self.mode.value}."
            )
        if self.read_path != TELEMETRY_PATH:
            raise ConfigurationError(
                f"La única ruta de lectura autorizada es {TELEMETRY_PATH!r}."
            )
        if self.read_only is not True:
            raise ConfigurationError(
                "La configuración de recopilación debe ser de solo lectura."
            )
        if self.fallback_allowed is not False:
            raise ConfigurationError(
                "No se permite fallback automático entre entornos."
            )
        if self.training_eligible_by_default is not False:
            raise ConfigurationError(
                "Ninguna sesión es elegible para entrenamiento por defecto."
            )
        if not isinstance(self.storage_path, Path):
            raise ConfigurationError(
                "La ruta de almacenamiento debe ser un objeto Path."
            )
        if not self.storage_path.is_absolute():
            raise ConfigurationError(
                "La ruta de almacenamiento debe ser absoluta."
            )
        _validate_storage(self.mode, self.storage_path)


def resolve_config(
    mode: ExecutionMode | str | None,
    *,
    source: SourceIdentity | None = None,
    storage_path: str | Path | None = None,
) -> RunConfig:
    """Construye una configuración validada a partir de una selección explícita.

    No existe modo predeterminado. La fuente y el almacenamiento se derivan del
    modo; si se informan, deben coincidir exactamente con el destino canónico.
    """
    resolved_mode = _coerce_mode(mode)
    resolved_source = (
        source_for_mode(resolved_mode)
        if source is None
        else _validate_source(resolved_mode, source)
    )
    resolved_storage = (
        storage_path_for(resolved_mode)
        if storage_path is None
        else _validate_storage(resolved_mode, storage_path)
    )
    return RunConfig(
        mode=resolved_mode,
        source=resolved_source,
        storage_path=resolved_storage,
        classification=classification_for_mode(resolved_mode),
    )
