"""The anti-sleep guard, with the platform pinned in both directions.

keep_awake.py no-ops off Windows and calls SetThreadExecutionState on it, so a
test that trusted the host platform would cover one half on Windows and the
other on Linux CI - and could only ever exercise the real ctypes call on a
Windows box. Every test here patches keep_awake.WINDOWS and, when it claims
Windows, keep_awake.ctypes with a fake that records the flags it was handed.
Nothing in this file can touch the host's execution state.

The contract being pinned: `_set` returns the previous state (0 on failure,
None off Windows or on an exception), `_KeepAwake.active` is true only after a
non-zero answer, `__exit__` always clears with ES_CONTINUOUS, and `main`
reports a rejected call as exit 1 rather than pretending to hold the machine
awake.
"""

from __future__ import annotations

import contextlib
import io
import runpy
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import keep_awake  # noqa: E402


def fake_ctypes(return_value=0, error=None):
    """A ctypes stand-in whose SetThreadExecutionState records its calls."""
    set_state = mock.Mock(return_value=return_value)
    if error is not None:
        set_state.side_effect = error
    api = SimpleNamespace(
        windll=SimpleNamespace(
            kernel32=SimpleNamespace(SetThreadExecutionState=set_state)
        )
    )
    return api, set_state


class SetTests(unittest.TestCase):
    """_set is the only place the platform and ctypes are consulted."""

    def test_off_windows_returns_none_and_touches_nothing(self):
        api, set_state = fake_ctypes(return_value=1)
        with (
            mock.patch.object(keep_awake, "WINDOWS", False),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            self.assertIsNone(keep_awake._set(keep_awake.ES_CONTINUOUS))
        set_state.assert_not_called()

    def test_windows_returns_the_previous_state(self):
        api, set_state = fake_ctypes(return_value=0x80000001)
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            self.assertEqual(keep_awake._set(keep_awake.ES_SYSTEM_REQUIRED), 0x80000001)
        set_state.assert_called_once_with(keep_awake.ES_SYSTEM_REQUIRED)

    def test_windows_zero_is_returned_verbatim(self):
        # 0 is the documented failure answer; _set must not mask it as None,
        # because __enter__ distinguishes "rejected" from "not Windows".
        api, _ = fake_ctypes(return_value=0)
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            self.assertEqual(keep_awake._set(keep_awake.ES_CONTINUOUS), 0)

    def test_windows_exception_becomes_none(self):
        api, _ = fake_ctypes(error=OSError("kernel32 unavailable"))
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            self.assertIsNone(keep_awake._set(keep_awake.ES_CONTINUOUS))


class KeepAwakeContextTests(unittest.TestCase):
    """active means "the OS accepted the request", and exit always clears."""

    def test_off_windows_is_inactive_but_usable(self):
        with mock.patch.object(keep_awake, "WINDOWS", False):
            k = keep_awake.keep_awake()
            self.assertFalse(k.active)
            with k as entered:
                self.assertIs(entered, k)
                self.assertFalse(k.active)
            self.assertFalse(k.active)

    def test_windows_success_marks_active_and_exit_clears(self):
        api, set_state = fake_ctypes(return_value=0x80000000)
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            k = keep_awake.keep_awake()
            with k:
                self.assertTrue(k.active)
            self.assertFalse(k.active)
        self.assertEqual(
            [call.args[0] for call in set_state.call_args_list],
            [
                keep_awake.ES_CONTINUOUS | keep_awake.ES_SYSTEM_REQUIRED,
                keep_awake.ES_CONTINUOUS,
            ],
        )

    def test_windows_rejected_call_is_inactive(self):
        api, _ = fake_ctypes(return_value=0)
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            with keep_awake.keep_awake() as k:
                self.assertFalse(k.active)

    def test_windows_exception_is_inactive(self):
        api, _ = fake_ctypes(error=OSError("kernel32 unavailable"))
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            with keep_awake.keep_awake() as k:
                self.assertFalse(k.active)

    def test_exit_twice_is_safe_and_stays_cleared(self):
        api, set_state = fake_ctypes(return_value=1)
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            k = keep_awake.keep_awake()
            k.__enter__()
            self.assertTrue(k.active)
            k.__exit__(None, None, None)
            k.__exit__(None, None, None)
        self.assertFalse(k.active)
        self.assertEqual(set_state.call_count, 3)  # one enter, two clears

    def test_body_exception_still_releases_and_propagates(self):
        api, set_state = fake_ctypes(return_value=1)
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
        ):
            with self.assertRaises(RuntimeError):
                with keep_awake.keep_awake() as k:
                    raise RuntimeError("scan crashed")
        self.assertFalse(k.active)
        self.assertEqual(set_state.call_args.args[0], keep_awake.ES_CONTINUOUS)

    def test_factory_returns_fresh_inactive_instance(self):
        a = keep_awake.keep_awake()
        b = keep_awake.keep_awake()
        self.assertIsInstance(a, keep_awake._KeepAwake)
        self.assertIsNot(a, b)
        self.assertFalse(a.active)
        self.assertFalse(b.active)


class MainTests(unittest.TestCase):
    """The CLI: nothing to do off Windows, exit 1 when the OS refuses."""

    def test_main_off_windows_prints_and_returns_zero(self):
        out = io.StringIO()
        with (
            mock.patch.object(keep_awake, "WINDOWS", False),
            mock.patch.object(sys, "argv", ["keep_awake.py"]),
            mock.patch.object(keep_awake.time, "sleep") as sleep,
            contextlib.redirect_stdout(out),
        ):
            self.assertEqual(keep_awake.main(), 0)
        sleep.assert_not_called()
        self.assertIn("not Windows", out.getvalue())

    def test_main_reports_a_rejected_call_as_failure(self):
        api, _ = fake_ctypes(return_value=0)
        err = io.StringIO()
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
            mock.patch.object(sys, "argv", ["keep_awake.py"]),
            mock.patch.object(keep_awake.time, "sleep") as sleep,
            contextlib.redirect_stderr(err),
        ):
            self.assertEqual(keep_awake.main(), 1)
        sleep.assert_not_called()
        self.assertIn("FAILED", err.getvalue())

    def test_main_sleeps_the_default_sixty_minutes(self):
        api, _ = fake_ctypes(return_value=1)
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
            mock.patch.object(sys, "argv", ["keep_awake.py"]),
            mock.patch.object(keep_awake.time, "sleep") as sleep,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(keep_awake.main(), 0)
        sleep.assert_called_once_with(3600.0)

    def test_main_sleeps_the_requested_minutes(self):
        api, _ = fake_ctypes(return_value=1)
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
            mock.patch.object(sys, "argv", ["keep_awake.py", "--minutes", "0.5"]),
            mock.patch.object(keep_awake.time, "sleep") as sleep,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(keep_awake.main(), 0)
        sleep.assert_called_once_with(30.0)

    def test_main_ctrl_c_releases_and_returns_zero(self):
        api, set_state = fake_ctypes(return_value=1)
        out = io.StringIO()
        with (
            mock.patch.object(keep_awake, "WINDOWS", True),
            mock.patch.object(keep_awake, "ctypes", api),
            mock.patch.object(sys, "argv", ["keep_awake.py"]),
            mock.patch.object(keep_awake.time, "sleep", side_effect=KeyboardInterrupt),
            contextlib.redirect_stdout(out),
        ):
            self.assertEqual(keep_awake.main(), 0)
        self.assertIn("released", out.getvalue())
        self.assertEqual(set_state.call_args.args[0], keep_awake.ES_CONTINUOUS)


class EntryPointTests(unittest.TestCase):
    def test_running_as_a_script_exits_zero(self):
        # sys.platform is pinned to a non-Windows value so the __main__ guard
        # re-executes the module with WINDOWS False: no ctypes call and no
        # sixty-minute sleep can happen on any host.
        with (
            mock.patch.object(sys, "platform", "linux"),
            mock.patch.object(sys, "argv", ["keep_awake.py"]),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            with self.assertRaises(SystemExit) as cm:
                runpy.run_module("keep_awake", run_name="__main__")
        self.assertEqual(cm.exception.code, 0)


if __name__ == "__main__":
    unittest.main()
