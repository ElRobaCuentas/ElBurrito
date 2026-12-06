import dataclasses
import os
import tempfile
import unittest
from pathlib import Path

from crono.config import (
    DATA_DIR,
    EXPERIMENTAL_SOURCE,
    PRODUCTION_SOURCE,
    TELEMETRY_PATH,
    ConfigurationError,
    DataClassification,
    ExecutionMode,
    RunConfig,
    SourceKind,
    resolve_config,
    storage_path_for,
)


class ConfigurationTests(unittest.TestCase):
    def test_operational_configuration_is_valid(self) -> None:
        config = resolve_config("operativo")

        self.assertIs(config.mode, ExecutionMode.OPERATIVO)
        self.assertEqual(config.source, PRODUCTION_SOURCE)
        self.assertEqual(config.source.namespace, "burritounmsm-default-rtdb")
        self.assertEqual(
            config.classification, DataClassification.OPERATIONAL
        )
        self.assertEqual(
            config.storage_path, storage_path_for(ExecutionMode.OPERATIVO)
        )
        self.assertEqual(config.storage_path.name, "operativo.db")
        self.assertEqual(config.read_path, TELEMETRY_PATH)
        self.assertTrue(config.read_only)
        self.assertFalse(config.fallback_allowed)
        self.assertFalse(config.training_eligible_by_default)

    def test_experimental_configuration_is_valid(self) -> None:
        config = resolve_config("experimental")

        self.assertIs(config.mode, ExecutionMode.EXPERIMENTAL)
        self.assertEqual(config.source, EXPERIMENTAL_SOURCE)
        self.assertEqual(config.source.namespace, "demo-el-burrito-i03i04")
        self.assertEqual(config.source.emulator_host, "127.0.0.1")
        self.assertEqual(config.source.emulator_port, 9000)
        self.assertEqual(
            config.classification, DataClassification.EXPERIMENTAL
        )
        self.assertEqual(
            config.storage_path, storage_path_for(ExecutionMode.EXPERIMENTAL)
        )
        self.assertEqual(config.storage_path.name, "experimental.db")
        self.assertIs(config.source.kind, SourceKind.EXPERIMENTAL)

    def test_missing_mode_is_rejected(self) -> None:
        with self.assertRaises(ConfigurationError):
            resolve_config(None)

    def test_unknown_mode_is_rejected(self) -> None:
        with self.assertRaises(ConfigurationError):
            resolve_config("otro")

    def test_operational_mode_rejects_experimental_source(self) -> None:
        with self.assertRaises(ConfigurationError):
            resolve_config("operativo", source=EXPERIMENTAL_SOURCE)

    def test_experimental_mode_rejects_production_source(self) -> None:
        with self.assertRaises(ConfigurationError):
            resolve_config("experimental", source=PRODUCTION_SOURCE)

    def test_experimental_namespace_is_validated(self) -> None:
        bad_source = dataclasses.replace(
            EXPERIMENTAL_SOURCE, namespace="otro-namespace"
        )
        with self.assertRaises(ConfigurationError):
            resolve_config("experimental", source=bad_source)

    def test_experimental_endpoint_is_validated(self) -> None:
        variants = (
            dataclasses.replace(EXPERIMENTAL_SOURCE, emulator_host="0.0.0.0"),
            dataclasses.replace(EXPERIMENTAL_SOURCE, emulator_port=9001),
            dataclasses.replace(
                EXPERIMENTAL_SOURCE,
                database_url="https://ejemplo-invalido.firebaseio.com",
            ),
        )
        for bad_source in variants:
            with self.subTest(source=bad_source), self.assertRaises(
                ConfigurationError
            ):
                resolve_config("experimental", source=bad_source)

    def test_production_endpoint_is_validated(self) -> None:
        bad_source = dataclasses.replace(
            PRODUCTION_SOURCE,
            database_url="https://ejemplo-invalido.firebaseio.com",
        )
        with self.assertRaises(ConfigurationError):
            resolve_config("operativo", source=bad_source)

    def test_read_only_contract_is_enforced(self) -> None:
        bad_source = dataclasses.replace(PRODUCTION_SOURCE, read_only=False)
        with self.assertRaises(ConfigurationError):
            resolve_config("operativo", source=bad_source)

    def test_crossed_storage_destinations_are_rejected(self) -> None:
        with self.assertRaises(ConfigurationError):
            resolve_config(
                "operativo",
                storage_path=storage_path_for(ExecutionMode.EXPERIMENTAL),
            )
        with self.assertRaises(ConfigurationError):
            resolve_config(
                "experimental",
                storage_path=storage_path_for(ExecutionMode.OPERATIVO),
            )

    def test_equivalent_paths_cannot_escape_storage_separation(self) -> None:
        escape = DATA_DIR / ".." / "data" / "experimental.db"
        with self.assertRaises(ConfigurationError):
            resolve_config("operativo", storage_path=escape)

        same_destination = DATA_DIR / "." / "operativo.db"
        config = resolve_config("operativo", storage_path=same_destination)
        self.assertEqual(
            config.storage_path, storage_path_for(ExecutionMode.OPERATIVO)
        )

        if os.name == "nt":
            case_variant = DATA_DIR / "OPERATIVO.DB"
            config = resolve_config("operativo", storage_path=case_variant)
            self.assertEqual(
                config.storage_path, storage_path_for(ExecutionMode.OPERATIVO)
            )

    def test_relative_storage_path_is_rejected(self) -> None:
        with self.assertRaises(ConfigurationError):
            resolve_config(
                "operativo", storage_path=Path("data") / "operativo.db"
            )

    def test_storage_path_is_independent_of_working_directory(self) -> None:
        expected = storage_path_for(ExecutionMode.OPERATIVO)
        with tempfile.TemporaryDirectory() as temporary:
            previous = os.getcwd()
            try:
                os.chdir(temporary)
                config = resolve_config("operativo")
            finally:
                os.chdir(previous)

        self.assertEqual(config.storage_path, expected)

    def test_validated_configuration_is_immutable(self) -> None:
        config = resolve_config("operativo")

        with self.assertRaises(dataclasses.FrozenInstanceError):
            config.mode = ExecutionMode.EXPERIMENTAL
        with self.assertRaises(dataclasses.FrozenInstanceError):
            config.source.namespace = "otro-namespace"

    def test_direct_run_config_is_also_validated(self) -> None:
        valid = RunConfig(
            mode=ExecutionMode.OPERATIVO,
            source=PRODUCTION_SOURCE,
            storage_path=storage_path_for(ExecutionMode.OPERATIVO),
            classification=DataClassification.OPERATIONAL,
        )
        self.assertEqual(valid, resolve_config("operativo"))

        with self.assertRaises(ConfigurationError):
            RunConfig(
                mode=ExecutionMode.OPERATIVO,
                source=EXPERIMENTAL_SOURCE,
                storage_path=storage_path_for(ExecutionMode.OPERATIVO),
                classification=DataClassification.OPERATIONAL,
            )

    def test_experimental_configuration_has_no_automatic_fallback(self) -> None:
        config = resolve_config("experimental")

        self.assertNotEqual(config.source, PRODUCTION_SOURCE)
        self.assertNotEqual(
            config.source.database_url, PRODUCTION_SOURCE.database_url
        )
        self.assertIs(config.source.kind, SourceKind.EXPERIMENTAL)
        self.assertFalse(config.fallback_allowed)
        with self.assertRaises(ConfigurationError):
            resolve_config("experimental", source=PRODUCTION_SOURCE)


if __name__ == "__main__":
    unittest.main()
