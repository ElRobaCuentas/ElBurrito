import dataclasses
import unittest
from datetime import datetime, timezone

from crono.config import (
    PRODUCTION_SOURCE,
    DataClassification,
    ExecutionMode,
    classification_for_mode,
    source_for_mode,
)
from crono.session import (
    CollectionSession,
    SessionContractError,
    ValidationStatus,
)


def make_session(
    mode: ExecutionMode = ExecutionMode.OPERATIVO,
    status: ValidationStatus = ValidationStatus.PENDIENTE,
    **overrides: object,
) -> CollectionSession:
    values: dict[str, object] = {
        "session_id": "sesion-001",
        "mode": mode,
        "source": source_for_mode(mode),
        "started_at": datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc),
        "classification": classification_for_mode(mode),
        "validation_status": status,
    }
    values.update(overrides)
    return CollectionSession(**values)  # type: ignore[arg-type]


class SessionEligibilityTests(unittest.TestCase):
    def test_operational_pending_session_is_not_eligible(self) -> None:
        session = make_session(
            mode=ExecutionMode.OPERATIVO,
            status=ValidationStatus.PENDIENTE,
        )
        self.assertFalse(session.is_eligible_for_training())

    def test_operational_accepted_session_is_eligible(self) -> None:
        session = make_session(
            mode=ExecutionMode.OPERATIVO,
            status=ValidationStatus.ACEPTADA,
        )
        self.assertTrue(session.is_eligible_for_training())

    def test_operational_excluded_session_is_not_eligible(self) -> None:
        session = make_session(
            mode=ExecutionMode.OPERATIVO,
            status=ValidationStatus.EXCLUIDA,
        )
        self.assertFalse(session.is_eligible_for_training())

    def test_experimental_session_is_never_eligible(self) -> None:
        for status in ValidationStatus:
            with self.subTest(status=status):
                session = make_session(
                    mode=ExecutionMode.EXPERIMENTAL,
                    status=status,
                )
                self.assertFalse(session.is_eligible_for_training())

    def test_initial_status_is_pending(self) -> None:
        session = CollectionSession(
            session_id="sesion-002",
            mode=ExecutionMode.OPERATIVO,
            source=source_for_mode(ExecutionMode.OPERATIVO),
            started_at=datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc),
            classification=classification_for_mode(ExecutionMode.OPERATIVO),
        )
        self.assertIs(session.validation_status, ValidationStatus.PENDIENTE)


class SessionContractTests(unittest.TestCase):
    def test_session_source_must_match_mode(self) -> None:
        with self.assertRaises(SessionContractError):
            make_session(
                mode=ExecutionMode.EXPERIMENTAL,
                source=PRODUCTION_SOURCE,
            )

    def test_session_classification_must_match_mode(self) -> None:
        with self.assertRaises(SessionContractError):
            make_session(
                mode=ExecutionMode.EXPERIMENTAL,
                classification=DataClassification.OPERATIONAL,
            )

    def test_started_at_requires_timezone(self) -> None:
        with self.assertRaises(SessionContractError):
            make_session(started_at=datetime(2026, 12, 5, 12, 0))

    def test_session_identifier_must_not_be_empty(self) -> None:
        for value in ("", "   "):
            with self.subTest(value=value), self.assertRaises(
                SessionContractError
            ):
                make_session(session_id=value)

    def test_session_is_immutable(self) -> None:
        session = make_session()

        with self.assertRaises(dataclasses.FrozenInstanceError):
            session.session_id = "otro"
        with self.assertRaises(dataclasses.FrozenInstanceError):
            session.validation_status = ValidationStatus.ACEPTADA

    def test_validation_status_must_be_known(self) -> None:
        with self.assertRaises(SessionContractError):
            make_session(validation_status="aceptada")


if __name__ == "__main__":
    unittest.main()
