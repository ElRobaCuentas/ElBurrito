"""Configuración y contrato de sesiones de CRONO."""

from crono.config import (
    DATA_DIR,
    EXPERIMENTAL_SOURCE,
    PRODUCTION_SOURCE,
    TELEMETRY_PATH,
    ConfigurationError,
    DataClassification,
    ExecutionMode,
    RunConfig,
    SourceIdentity,
    SourceKind,
    classification_for_mode,
    resolve_config,
    source_for_mode,
    storage_path_for,
)
from crono.session import (
    CollectionSession,
    SessionContractError,
    ValidationStatus,
)

__all__ = [
    "DATA_DIR",
    "EXPERIMENTAL_SOURCE",
    "PRODUCTION_SOURCE",
    "TELEMETRY_PATH",
    "CollectionSession",
    "ConfigurationError",
    "DataClassification",
    "ExecutionMode",
    "RunConfig",
    "SessionContractError",
    "SourceIdentity",
    "SourceKind",
    "ValidationStatus",
    "classification_for_mode",
    "resolve_config",
    "source_for_mode",
    "storage_path_for",
]
