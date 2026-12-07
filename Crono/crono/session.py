"""Contrato mínimo de sesiones y elegibilidad para entrenamiento."""

from __future__ import annotations

import enum
from dataclasses import dataclass
from datetime import datetime

from crono.config import (
    DataClassification,
    ExecutionMode,
    SourceIdentity,
    classification_for_mode,
    source_for_mode,
)


class SessionContractError(ValueError):
    """Sesión ausente, ambigua o inválida."""


class ValidationStatus(enum.StrEnum):
    PENDIENTE = "pendiente"
    ACEPTADA = "aceptada"
    EXCLUIDA = "excluida"


@dataclass(frozen=True, slots=True)
class CollectionSession:
    """Identidad y estado de validación de una futura sesión de recopilación."""

    session_id: str
    mode: ExecutionMode
    source: SourceIdentity
    started_at: datetime
    classification: DataClassification
    validation_status: ValidationStatus = ValidationStatus.PENDIENTE

    def __post_init__(self) -> None:
        if not isinstance(self.session_id, str) or not self.session_id.strip():
            raise SessionContractError(
                "El identificador de sesión debe ser una cadena no vacía."
            )
        if not isinstance(self.mode, ExecutionMode):
            raise SessionContractError(f"Modo inválido: {self.mode!r}.")
        if not isinstance(self.source, SourceIdentity):
            raise SessionContractError("La identidad de la fuente no es válida.")
        if self.source != source_for_mode(self.mode):
            raise SessionContractError(
                f"La fuente no corresponde al modo {self.mode.value}."
            )
        if self.classification is not classification_for_mode(self.mode):
            raise SessionContractError(
                f"La clasificación no corresponde al modo {self.mode.value}."
            )
        if not isinstance(self.started_at, datetime):
            raise SessionContractError(
                "La fecha y hora de inicio deben ser un datetime."
            )
        if (
            self.started_at.tzinfo is None
            or self.started_at.utcoffset() is None
        ):
            raise SessionContractError(
                "La fecha y hora de inicio deben incluir zona horaria."
            )
        if not isinstance(self.validation_status, ValidationStatus):
            raise SessionContractError(
                f"Estado de validación inválido: {self.validation_status!r}."
            )

    def is_eligible_for_training(self) -> bool:
        """Predicado preliminar en memoria; no consulta la base.

        Solo indica que la sesión, tal como se construyó, cumple modo,
        clasificación y estado. El criterio obligatorio para entrenamiento es
        ``TelemetryStore.is_session_eligible_for_training()``, que además exige
        que la sesión esté cerrada (``ended_at`` no nulo) y persistida.
        """
        return (
            self.mode is ExecutionMode.OPERATIVO
            and self.classification is DataClassification.OPERATIONAL
            and self.validation_status is ValidationStatus.ACEPTADA
        )
