"""Stale is not quiet: the check must fail when a writer stops.

The scan expectation is windowed — outside 05:00-17:00 UTC a quiet ledger is
correct. The dashboard is always expected; the supervisor is not scheduled
until a real position opens, so an absent engine file is not a failure while a
present-but-stale one is.
"""
from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import tools.deadman as dm  # noqa: E402

# 2026-01-05 is a Monday.
NOW = datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc)
OUTSIDE = datetime(2026, 1, 5, 3, 0, tzinfo=timezone.utc)


def fresh(offset_s: int = 0) -> datetime:
    return NOW - timedelta(seconds=offset_s)


class TheDeadManCheck(unittest.TestCase):
    def test_everything_fresh_is_ok(self):
        doc = dm.evaluate(NOW, {"engine": fresh(30), "dashboard": fresh(5),
                                "scan": fresh(60)})
        self.assertEqual(doc["state"], "ok", doc["failing"])

    def test_a_stale_engine_fails(self):
        doc = dm.evaluate(NOW, {"engine": fresh(3600), "dashboard": fresh(5),
                                "scan": fresh(60)})
        self.assertEqual(doc["state"], "fail")
        self.assertIn("engine", doc["failing"])

    def test_a_missing_dashboard_heartbeat_fails(self):
        doc = dm.evaluate(NOW, {"engine": fresh(30), "dashboard": None,
                                "scan": fresh(60)})
        self.assertIn("dashboard", doc["failing"])

    def test_a_missing_scan_fails_inside_the_window(self):
        doc = dm.evaluate(NOW, {"engine": fresh(30), "dashboard": fresh(5),
                                "scan": None})
        self.assertIn("scan", doc["failing"])

    def test_a_quiet_ledger_outside_the_window_is_not_a_failure(self):
        doc = dm.evaluate(OUTSIDE, {"engine": fresh(30), "dashboard": fresh(5),
                                    "scan": None})
        self.assertEqual(doc["state"], "ok", doc["failing"])
        scan = next(c for c in doc["checks"] if c["name"] == "scan")
        self.assertEqual(scan["state"], "not_expected")

    def test_nothing_readable_is_unknown_and_exits_2(self):
        doc = dm.evaluate(NOW, {"engine": None, "dashboard": None, "scan": None})
        self.assertEqual(doc["state"], "unknown")
        from unittest import mock
        with mock.patch.object(dm, "collect",
                               return_value={"engine": None, "dashboard": None,
                                             "scan": None}):
            self.assertEqual(dm.main(["--check"]), 2)

    def test_an_absent_engine_file_is_not_a_failure(self):
        # The supervisor is unscheduled until a real position opens.
        doc = dm.evaluate(NOW, {"engine": None, "dashboard": fresh(5),
                                "scan": fresh(60)})
        self.assertEqual(doc["state"], "ok", doc["failing"])

    def test_a_present_but_stale_engine_is_a_failure(self):
        doc = dm.evaluate(NOW, {"engine": fresh(7200), "dashboard": fresh(5),
                                "scan": fresh(60)})
        self.assertIn("engine", doc["failing"])


class Collect(unittest.TestCase):
    def test_it_reads_the_three_written_formats(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            # The supervisor writes generations, not the fixed name.
            (root / "engine_state.1767600000000000000.json").write_text(
                json.dumps({"generated_utc": "2026-01-05T11:00:00Z"}), encoding="utf-8")
            (root / "dashboard_heartbeat.json").write_text(
                json.dumps({"ts": NOW.timestamp(), "pid": 1}), encoding="utf-8")
            (root / "funnel_history.log").write_text(
                "2026-01-05T11:30:00Z | total_tests=10 | STAND_DOWN\n", encoding="utf-8")
            facts = dm.collect(root)
        self.assertEqual(facts["engine"], datetime(2026, 1, 5, 11, tzinfo=timezone.utc))
        self.assertEqual(facts["dashboard"], NOW)
        self.assertEqual(facts["scan"], datetime(2026, 1, 5, 11, 30, tzinfo=timezone.utc))


if __name__ == "__main__":
    unittest.main()
