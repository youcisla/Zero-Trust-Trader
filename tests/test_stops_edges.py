"""Edge, refusal, locking and concurrency coverage for the trade->stop map."""

import io
import json
import os
import runpy
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

import process_lock
import stops

ROOT = Path(__file__).resolve().parents[1]


class StopMapCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "stops.json"
        self.lock = self.path.with_suffix(self.path.suffix + ".lock")


class TestLoad(StopMapCase):
    def test_absent_and_empty_maps(self):
        self.assertEqual(stops.load(self.path), {})
        self.path.write_text("{}", encoding="utf-8")
        self.assertEqual(stops.load(self.path), {})

    def test_values_round_trip_as_strings(self):
        self.path.write_text('{"12": 1.25, "13": "1.2500"}', encoding="utf-8")
        self.assertEqual(stops.load(self.path), {"12": "1.25", "13": "1.2500"})

    def test_malformed_json_is_refused(self):
        for text in ("", "{", "null", "[]", "42", '"x"', "[1, 2]"):
            with self.subTest(text=text):
                self.path.write_text(text, encoding="utf-8")
                with self.assertRaises(ValueError):
                    stops.load(self.path)

    def test_bad_tickets_and_stops_are_refused(self):
        cases = [("0", "1.25"), ("-1", "1.25"), ("abc", "1.25"), ("1.5", "1.25"),
                 ("1", "0"), ("1", "-1"), ("1", "nan"), ("1", "Infinity"),
                 ("1", "abc"), ("1", None)]
        for ticket, value in cases:
            with self.subTest(ticket=ticket, value=value):
                self.path.write_text(json.dumps({ticket: value}), encoding="utf-8")
                with self.assertRaises(ValueError):
                    stops.load(self.path)


class TestRecordRefusals(StopMapCase):
    def test_missing_or_zero_stop_is_not_recorded(self):
        for position in ({"ticket": 1}, {"ticket": 1, "sl": None},
                         {"ticket": 1, "sl": ""}, {"ticket": 1, "sl": 0},
                         {"ticket": 1, "sl": 0.0}, {"ticket": 1, "sl": "0"},
                         {"ticket": 1, "sl": "0.0"}, {"ticket": 1, "sl": "0.00000"}):
            with self.subTest(position=position):
                self.assertIsNone(stops.record(position, self.path))
        self.assertFalse(self.path.exists())
        self.assertFalse(self.lock.exists(), "a refusal must not take the lock")

    def test_unusable_stops_are_refused(self):
        for sl in ("NaN", "Infinity", "-Infinity", "-1", "abc", object()):
            with self.subTest(sl=sl), self.assertRaises(ValueError):
                stops.record({"ticket": 1, "sl": sl}, self.path)
        self.assertFalse(self.path.exists())

    def test_bad_tickets_are_refused(self):
        for ticket in (None, 0, -1, "", "abc", 1.5, True):
            with self.subTest(ticket=ticket), self.assertRaises(ValueError):
                stops.record({"ticket": ticket, "sl": "1.25"}, self.path)
        self.assertFalse(self.path.exists())


class TestRecordSuccess(StopMapCase):
    def test_replace_is_atomic_and_fsynced(self):
        with mock.patch.object(stops.os, "replace", wraps=os.replace) as replace, \
             mock.patch.object(stops.os, "fsync", wraps=os.fsync) as fsync:
            self.assertEqual(stops.record({"ticket": 7, "sl": "1.2500"}, self.path), "1.2500")
        fsync.assert_called_once()
        replace.assert_called_once()
        source, target = replace.call_args.args
        self.assertEqual(Path(target), self.path)
        self.assertEqual(Path(source).parent, self.path.parent)
        self.assertTrue(Path(source).name.startswith(".stops."))
        self.assertFalse(Path(source).exists())
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8")), {"7": "1.2500"})
        self.assertEqual(list(self.path.parent.glob(".stops.*.tmp")), [])

    def test_update_overwrites_not_duplicates(self):
        stops.record({"ticket": 7, "sl": "1.2500"}, self.path)
        stops.record({"ticket": 7, "sl": "1.3000"}, self.path)
        stops.record({"ticket": 8, "sl": 1.5}, self.path)
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8")),
                         {"7": "1.3000", "8": "1.5"})
        self.assertEqual(stops.load(self.path), {"7": "1.3000", "8": "1.5"})

    def test_a_broken_map_leaves_no_temp_and_releases_the_lock(self):
        self.path.write_text("not json", encoding="utf-8")
        with self.assertRaises(ValueError):
            stops.record({"ticket": 1, "sl": "1.25"}, self.path)
        self.assertEqual(self.path.read_text(encoding="utf-8"), "not json")
        self.assertEqual(list(self.path.parent.glob(".stops.*.tmp")), [])
        self.assertTrue(process_lock.acquire(self.lock, 0))
        process_lock.release(self.lock)


class TestLocking(StopMapCase):
    def test_timeout_raises_without_writing(self):
        with mock.patch.object(stops.process_lock, "acquire", return_value=False) as acquire, \
             mock.patch.object(stops.time, "monotonic", side_effect=[0.0, 5.0]) as clock, \
             mock.patch.object(stops.time, "sleep") as sleep:
            with self.assertRaises(RuntimeError):
                stops.record({"ticket": 1, "sl": "1.25"}, self.path)
        self.assertEqual(acquire.call_count, 1)
        self.assertEqual(clock.call_count, 2)
        sleep.assert_not_called()
        self.assertFalse(self.path.exists())

    def test_a_retry_can_still_win_the_lock(self):
        with mock.patch.object(stops.process_lock, "acquire", side_effect=[False, True]), \
             mock.patch.object(stops.time, "monotonic", side_effect=[0.0, 0.0]), \
             mock.patch.object(stops.time, "sleep") as sleep:
            self.assertEqual(stops.record({"ticket": 1, "sl": "1.25"}, self.path), "1.25")
        sleep.assert_called_once_with(0.01)
        self.assertEqual(stops.load(self.path), {"1": "1.25"})


class TestConcurrency(StopMapCase):
    def test_every_concurrent_ticket_survives(self):
        tickets = range(1, 13)
        errors = []

        def write(ticket):
            try:
                stops.record({"ticket": ticket, "sl": f"1.{ticket:04d}"}, self.path)
            except Exception as exc:  # noqa: BLE001 - reported by the assertion below
                errors.append(exc)

        threads = [threading.Thread(target=write, args=(t,)) for t in tickets]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        self.assertEqual(errors, [])
        self.assertEqual([t for t in threads if t.is_alive()], [])
        data = stops.load(self.path)
        self.assertEqual(set(data), {str(t) for t in tickets})
        self.assertEqual(data["7"], "1.0007")


class TestSelfCheck(unittest.TestCase):
    def test_main_self_check_passes(self):
        out = io.StringIO()
        with redirect_stdout(out):
            runpy.run_path(str(ROOT / "stops.py"), run_name="__main__")
        self.assertIn("stops.py self-check OK", out.getvalue())
