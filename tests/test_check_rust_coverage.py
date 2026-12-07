"""A per-module floor is only a floor if a missing module fails too.

llvm-cov's JSON carries one summary per source file; these pin the parsing
(Windows and POSIX paths), the floor comparison, and the rule that a file that
disappears from the report is a failure rather than a silent skip.
"""

from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest
import unittest.mock as mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import check_rust_coverage as crc  # noqa: E402


def report(files: dict[str, float], total: float = 90.0, sep: str = "/") -> dict:
    root = "C:" + sep + "tree" + sep + "dashboard" if sep == "\\" else "/tree/dashboard"
    return {"data": [{
        "files": [{"filename": root + sep + name.replace("/", sep),
                   "summary": {"lines": {"percent": pct}}}
                  for name, pct in files.items()],
        "totals": {"lines": {"percent": total}},
    }]}


GOOD = {"src/main.rs": 81.0, "src/ledger.rs": 96.0, "src/health.rs": 93.0,
        "src/collector.rs": 88.0}
# Explicit, so tuning the module table never rewrites these tests.
FIXTURE_FLOORS = {"src/main.rs": 80.0, "src/ledger.rs": 95.0, "src/health.rs": 90.0,
                  "src/collector.rs": 85.0}


class TheChecker(unittest.TestCase):
    def test_a_report_above_every_floor_has_no_problems(self):
        self.assertEqual(crc.problems(report(GOOD), FIXTURE_FLOORS, total_floor=82.0), [])

    def test_a_module_below_its_floor_is_named(self):
        doc = report({**GOOD, "src/ledger.rs": 90.0})
        self.assertEqual(crc.problems(doc, FIXTURE_FLOORS, total_floor=0.0),
                         ["src/ledger.rs: 90.00% < 95.0% floor"])

    def test_a_module_missing_from_the_report_fails_instead_of_skipping(self):
        doc = report({k: v for k, v in GOOD.items() if k != "src/health.rs"})
        problems = crc.problems(doc, FIXTURE_FLOORS, total_floor=0.0)
        self.assertEqual(len(problems), 1)
        self.assertIn("src/health.rs: no coverage entry", problems[0])

    def test_the_total_floor_is_checked_too(self):
        self.assertEqual(crc.problems(report(GOOD, total=70.0), FIXTURE_FLOORS, total_floor=82.0),
                         ["total: 70.00% < 82.0% floor"])

    def test_windows_paths_match_by_suffix(self):
        doc = report({"src/main.rs": 85.0}, sep="\\")
        self.assertEqual(crc.coverage_by_file(doc), {"src/main.rs": 85.0})

    def test_an_unreadable_report_is_an_error_not_a_pass(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "cov.json"
            path.write_text("{not json", encoding="utf-8")
            self.assertEqual(crc.main([str(path)]), 2)

    def test_the_cli_exit_code_follows_the_problems(self):
        with tempfile.TemporaryDirectory() as d, \
                mock.patch.object(crc, "FLOORS", FIXTURE_FLOORS), \
                mock.patch.object(crc, "TOTAL_FLOOR", 82.0):
            path = pathlib.Path(d) / "cov.json"
            path.write_text(json.dumps(report(GOOD, total=90.0)), encoding="utf-8")
            self.assertEqual(crc.main([str(path)]), 0)
            path.write_text(json.dumps(report({**GOOD, "src/main.rs": 10.0})), encoding="utf-8")
            self.assertEqual(crc.main([str(path)]), 1)


if __name__ == "__main__":
    unittest.main()
