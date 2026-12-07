"""Edge coverage for manual_safety_smoke.py: the offline safety entry point.

The three real suites are never executed here: the loader and the runner are
replaced with mocks, and ``_mt5stub.install`` is a mock as well, so nothing in
this file can reach the terminal or place an order.

Pinned: the exact suite names and verbosity the script asks for, the exit code
for a green and a red run, the banner, and the ImportError that propagates when
the MT5 stub is missing.
"""

from __future__ import annotations

import contextlib
import io
import pathlib
import runpy
import sys
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import manual_safety_smoke  # noqa: E402

SCRIPT = ROOT / "manual_safety_smoke.py"
SUITES = ["test_safety", "test_position_manager", "test_supervisor_failures"]
BANNER = "Offline safety checks: MT5 is stubbed; no terminal or order calls."


class _SmokeCase(unittest.TestCase):
    """Replaces every dependency main() reaches for and restores sys.path."""

    def setUp(self):
        saved_path = list(sys.path)
        self.addCleanup(sys.path.__setitem__, slice(None), saved_path)

        self.install = mock.Mock(name="install")
        stub = mock.Mock(name="_mt5stub")
        stub.install = self.install
        patcher = mock.patch.dict(sys.modules, {"_mt5stub": stub})
        patcher.start()
        self.addCleanup(patcher.stop)

        self.loader = mock.Mock(name="loadTestsFromNames")
        patcher = mock.patch.object(
            unittest.defaultTestLoader, "loadTestsFromNames", self.loader
        )
        patcher.start()
        self.addCleanup(patcher.stop)

        self.result = mock.Mock(name="result")
        self.result.wasSuccessful.return_value = True
        self.runner = mock.Mock(name="TextTestRunner")
        self.runner.return_value.run.return_value = self.result
        patcher = mock.patch.object(unittest, "TextTestRunner", self.runner)
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_main(self) -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = manual_safety_smoke.main()
        return code, out.getvalue()


class Main(_SmokeCase):
    def test_success_returns_zero_after_running_the_declared_suites(self):
        code, out = self.run_main()
        self.assertEqual(code, 0)
        self.install.assert_called_once_with()
        self.loader.assert_called_once_with(SUITES)
        self.runner.assert_called_once_with(verbosity=2)
        self.runner.return_value.run.assert_called_once_with(self.loader.return_value)
        self.assertEqual(out, BANNER + "\n")
        self.assertEqual(sys.path[:2], [str(ROOT), str(ROOT / "tests")])

    def test_a_failed_check_returns_one(self):
        self.result.wasSuccessful.return_value = False
        self.assertEqual(self.run_main()[0], 1)

    def test_missing_mt5_stub_raises_before_anything_runs(self):
        out = io.StringIO()
        with (
            mock.patch.dict(sys.modules, {"_mt5stub": None}),
            contextlib.redirect_stdout(out),
            self.assertRaises(ImportError),
        ):
            manual_safety_smoke.main()
        self.loader.assert_not_called()
        self.runner.assert_not_called()
        self.assertEqual(out.getvalue(), "")


class EntryPoint(_SmokeCase):
    """The ``__main__`` guard, executed from the real file with mocked deps."""

    def run_script(self) -> int:
        with (
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(SystemExit) as cm,
        ):
            runpy.run_path(str(SCRIPT), run_name="__main__")
        return cm.exception.code

    def test_script_exits_zero_on_a_green_run(self):
        self.assertEqual(self.run_script(), 0)

    def test_script_exits_one_on_a_red_run(self):
        self.result.wasSuccessful.return_value = False
        self.assertEqual(self.run_script(), 1)


if __name__ == "__main__":
    unittest.main()
