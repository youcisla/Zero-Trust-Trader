"""A CI failure must be readable from outside: annotations, not a log download.

The Linux-only failures on 2026-12-07 surfaced as "exit code 1" because the
log endpoint needs a token. These pin the annotation format GitHub reads.
"""

from __future__ import annotations

import pathlib
import sys
import unittest
from types import SimpleNamespace

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import run_tests as rt  # noqa: E402


class FakeTest:
    def id(self):
        return "test_mod.Class.test_case"


class Annotations(unittest.TestCase):
    def test_one_error_line_per_failure_with_the_last_traceback_line(self):
        result = SimpleNamespace(
            failures=[(FakeTest(), "Traceback...\nAssertionError: 1 != 2\n")],
            errors=[(FakeTest(), "Traceback...\nRuntimeError: boom\n")])
        lines = rt.error_annotations(result)
        self.assertEqual(len(lines), 2)
        self.assertTrue(lines[0].startswith("::error title=test_mod.Class.test_case::"))
        self.assertIn("AssertionError: 1 != 2", lines[0])
        self.assertIn("RuntimeError: boom", lines[1])

    def test_workflow_metacharacters_are_escaped(self):
        result = SimpleNamespace(
            failures=[(FakeTest(), "Traceback\nAssertionError: 50% done\n")], errors=[])
        line = rt.error_annotations(result)[0]
        self.assertIn("50%25", line)
        self.assertIn("50%25 done", line)
        self.assertNotIn("\n", line)

    def test_a_clean_run_annotates_nothing(self):
        self.assertEqual(rt.error_annotations(SimpleNamespace(failures=[], errors=[])), [])


if __name__ == "__main__":
    unittest.main()
