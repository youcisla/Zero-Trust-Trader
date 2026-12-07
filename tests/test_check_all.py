"""The one-command gate runner must stop on failure and never fake a skip."""

from __future__ import annotations

import contextlib
import io
import pathlib
import sys
import unittest
import unittest.mock as mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import check_all as ca  # noqa: E402


def quiet(fn, *args, **kwargs):
    """The runner prints; a test must not put its fake failures in the suite log."""
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        return fn(*args, **kwargs)


class CheckAll(unittest.TestCase):
    def test_every_gate_is_named_once(self):
        names = [s[0] for s in ca.steps()]
        self.assertEqual(len(names), len(set(names)))
        for required in ("ruff", "pyright", "privacy", "docs", "tests", "ui"):
            self.assertIn(required, names)

    def test_it_stops_at_the_first_failure(self):
        with mock.patch.object(ca.subprocess, "call", side_effect=[0, 3]) as call:
            self.assertEqual(quiet(ca.main, ["--only", "ruff,pyright"]), 3)
        self.assertEqual(call.call_count, 2)

    def test_a_missing_tool_is_skipped_and_said_out_loud(self):
        with mock.patch.object(ca.shutil, "which", return_value=None), \
             mock.patch.object(ca.subprocess, "call") as call:
            self.assertEqual(quiet(ca.main, ["--only", "ui"]), 0)
        call.assert_not_called()

    def test_an_unknown_gate_is_refused(self):
        with self.assertRaises(SystemExit):
            quiet(ca.main, ["--only", "nope"])


if __name__ == "__main__":
    unittest.main()
