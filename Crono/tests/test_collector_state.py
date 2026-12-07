import math
import unittest

from collector.state import SnapshotRequired, StateError, StateReplica


def bus(
    *,
    ts: int = 1000,
    lat: float = -12.056,
    lon: float = -77.084,
    speed: float = 0.0,
    heading: float = 90.0,
    active: bool = True,
):
    return {
        "latitude": lat,
        "longitude": lon,
        "speed": speed,
        "heading": heading,
        "timestamp": ts,
        "isActive": active,
    }


def put(path, data):
    return {"path": path, "data": data}


def patch(path, data):
    return {"path": path, "data": data}


class StateReplicaTests(unittest.TestCase):
    def test_initial_put_is_baseline(self) -> None:
        replica = StateReplica()
        result = replica.apply("put", put("/", {"A": bus(), "B": bus(ts=2000)}))
        self.assertTrue(result.baseline)
        self.assertEqual(result.affected, ())
        self.assertEqual(result.removed, ())
        self.assertEqual(result.vehicle_count, 2)
        self.assertIsNotNone(replica.observation("A"))
        self.assertTrue(replica.baseline_done)

    def test_second_put_emits_only_changed(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", {"A": bus(ts=1000), "B": bus(ts=2000)}))
        result = replica.apply(
            "put", put("/", {"A": bus(ts=3000), "B": bus(ts=2000)})
        )
        self.assertFalse(result.baseline)
        self.assertEqual(result.affected, ("A",))
        self.assertEqual(result.removed, ())

    def test_put_at_child_replaces_vehicle(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", {"A": bus(ts=1000)}))
        result = replica.apply("put", put("/A", bus(ts=2000)))
        self.assertEqual(result.affected, ("A",))
        observation = replica.observation("A")
        self.assertIsNotNone(observation)
        self.assertEqual(observation.published_at, 2000)

    def test_patch_merges_child_fields(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", {"A": bus(ts=1000, active=True)}))
        result = replica.apply("patch", patch("/A", {"isActive": False}))
        self.assertEqual(result.affected, ("A",))
        observation = replica.observation("A")
        self.assertIsNotNone(observation)
        self.assertFalse(observation.is_active)
        self.assertEqual(observation.published_at, 1000)
        self.assertAlmostEqual(observation.latitude, -12.056)

    def test_patch_at_root_multipath(self) -> None:
        replica = StateReplica()
        replica.apply(
            "put", put("/", {"A": bus(ts=1000), "B": bus(ts=1000)})
        )
        result = replica.apply(
            "patch", patch("/", {"A/isActive": False, "B/speed": 5.5})
        )
        self.assertEqual(result.affected, ("A", "B"))
        self.assertFalse(replica.observation("A").is_active)
        self.assertEqual(replica.observation("B").speed, 5.5)

    def test_patch_at_root_replaces_child_object(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", {"A": bus(ts=1000)}))
        result = replica.apply("patch", patch("/", {"A": bus(ts=2000)}))
        self.assertEqual(result.affected, ("A",))
        self.assertEqual(replica.observation("A").published_at, 2000)

    def test_patch_ignores_identical_state_and_unrelated_fields(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", {"A": bus(ts=1000)}))
        result = replica.apply("patch", patch("/A", {**bus(ts=1000), "other": 1}))
        self.assertEqual(result.affected, ())

    def test_put_null_removes_vehicle(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", {"A": bus(), "B": bus()}))
        result = replica.apply("put", put("/A", None))
        self.assertEqual(result.removed, ("A",))
        self.assertEqual(result.affected, ())
        self.assertIsNone(replica.observation("A"))
        self.assertEqual(result.vehicle_count, 1)

    def test_patch_null_removes_vehicle(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", {"A": bus(), "B": bus()}))
        result = replica.apply("patch", patch("/", {"A": None}))
        self.assertEqual(result.removed, ("A",))
        self.assertEqual(result.affected, ())
        self.assertEqual(result.vehicle_count, 1)

    def test_put_root_null_clears(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", {"A": bus(), "B": bus()}))
        result = replica.apply("put", put("/", None))
        self.assertEqual(result.removed, ("A", "B"))
        self.assertEqual(result.vehicle_count, 0)

    def test_delta_requires_root_put_without_mutating_state(self) -> None:
        replica = StateReplica()
        for event, payload in (("patch", patch("/", {"A": bus()})),
                               ("put", put("/A", bus()))):
            with self.subTest(event=event), self.assertRaises(SnapshotRequired):
                replica.apply(event, payload)
        with self.assertRaises(StateError):
            replica.apply("put", put("/", 42))
        self.assertFalse(replica.baseline_done)
        self.assertIsNone(replica.observation("A"))
        self.assertTrue(replica.apply("put", put("/", None)).baseline)

    def test_invalid_observations_are_rejected(self) -> None:
        cases = []

        missing_latitude = bus()
        del missing_latitude["latitude"]
        cases.append(missing_latitude)

        cases.append(bus(lat=91.0))
        cases.append(bus(lon=-181.0))
        cases.append(bus(ts=0))
        cases.append(bus(ts=1.5))

        missing_active = bus()
        del missing_active["isActive"]
        cases.append(missing_active)
        cases.append(bus(active="true"))
        cases.append(bus(speed=-1.0))
        cases.append(bus(heading=361.0))
        cases.append(bus(speed=math.nan))
        cases.append(bus(speed="5"))

        for invalid in cases:
            with self.subTest(vehicle=invalid):
                replica = StateReplica()
                replica.apply("put", put("/", {"A": bus(ts=1000)}))
                result = replica.apply("put", put("/", {"A": invalid}))
                self.assertEqual(result.affected, ("A",))
                self.assertIsNone(replica.observation("A"))

    def test_null_is_distinct_from_zero(self) -> None:
        replica = StateReplica()
        replica.apply(
            "put", put("/", {"A": bus(speed=0.0, heading=0.0)})
        )
        observation = replica.observation("A")
        self.assertEqual(observation.speed, 0.0)
        self.assertEqual(observation.heading, 0.0)

        replica.apply(
            "put",
            put("/A", {**bus(), "speed": None, "heading": None}),
        )
        observation = replica.observation("A")
        self.assertIsNone(observation.speed)
        self.assertIsNone(observation.heading)

    def test_invalid_envelopes_are_rejected(self) -> None:
        replica = StateReplica()
        for event, payload in (
            ("put", None),
            ("put", {"path": "/"}),
            ("put", {"path": 1, "data": {}}),
            ("patch", {"path": "/", "data": None}),
            ("keep-alive", {}),
        ):
            with self.subTest(event=event, payload=payload):
                with self.assertRaises(StateError):
                    replica.apply(event, payload)

    def test_path_traversal_is_rejected(self) -> None:
        replica = StateReplica()
        with self.assertRaises(StateError):
            replica.apply("put", put("../x", {}))

    def test_empty_patch_key_is_rejected(self) -> None:
        replica = StateReplica()
        replica.apply("put", put("/", None))
        with self.assertRaises(StateError):
            replica.apply("patch", patch("/", {"": 1}))


if __name__ == "__main__":
    unittest.main()
