"""Edge-path coverage for run_funnel.py - the refusals, not the happy path.

Companion to test_safety.py, test_funnel_wiring.py, test_daily_cap.py,
test_progress.py and test_preflight_and_flat.py: this file only adds cases those
do not already pin.

Every path is redirected into a temp dir (HERE, LOG, LOCK, ENV_FILE, the
progress file and the kill-switch marker), so nothing here can append a row to
the real ledger, take the real lock, or write into the tree. The MT5 module is
never called for real: its functions are patched in the few tests that reach
them, and `subprocess.run` is always replaced.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import run_funnel as rf  # noqa: E402
import trials_total as tt  # noqa: E402


# --------------------------------------------------------------------------- #
# Shared fixtures
# --------------------------------------------------------------------------- #


class _Terminal:
    def __init__(self, connected=True, name="Synthetic-Demo"):
        self.connected = connected
        self.name = name


class _Account:
    def __init__(self, login=12345, server="Synthetic-Demo", trade_mode=0):
        self.login = login
        self.server = server
        self.trade_mode = trade_mode


class _Proc:
    def __init__(self, rc=0, out="", err=""):
        self.returncode = rc
        self.stdout = out
        self.stderr = err


class _Awake:
    active = False

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _md():
    """The real marketdata module - imported only inside tests that need it."""
    import marketdata

    return marketdata


def _pipeline(
    calls, tmp, *, count=150, rc=None, raises=None, tier2="auto", tier3="auto"
):
    """Stand in for run_funnel.run: record args and leave stage artifacts.

    tier2/tier3 select what the child leaves behind: "auto" (a coherent
    artifact for this scan), "none" (nothing), "foreign" (another scan's
    scan_id), "bad-count" (a non-integer total_tests), "not-object", "corrupt",
    or a literal document.
    """
    rc = rc or {}
    raises = raises or {}

    def run(args, **kw):
        calls.append(list(args))
        stage = args[0]
        scan_id = args[args.index("--scan-id") + 1] if "--scan-id" in args else ""
        if stage in raises:
            raise raises[stage]
        if stage == "tier2_patterns.py" and tier2 != "none":
            if tier2 == "auto":
                doc = {"top": [], "total_tests": count, "scan_id": scan_id}
            elif tier2 == "foreign":
                doc = {"top": [], "total_tests": count, "scan_id": "someone-else"}
            elif tier2 == "bad-count":
                doc = {"top": [], "total_tests": "many", "scan_id": scan_id}
            elif tier2 == "not-object":
                doc = []
            else:
                doc = tier2
            (tmp / "tier2_candidates.json").write_text(
                json.dumps(doc), encoding="utf-8"
            )
        if stage == "tier3_deep.py" and tier3 != "none":
            if tier3 == "corrupt":
                text = "not json"
            else:
                if tier3 == "auto":
                    doc = {"stood_down": True, "survivors": [], "scan_id": scan_id}
                elif tier3 == "foreign":
                    doc = {
                        "stood_down": True,
                        "survivors": [],
                        "scan_id": "someone-else",
                    }
                else:
                    doc = tier3
                text = json.dumps(doc)
            (tmp / "tier3_results.json").write_text(text, encoding="utf-8")
        return _Proc(rc.get(stage, 0), out=f"{stage} done", err=f"{stage} failed")

    return run


@contextlib.contextmanager
def _sandbox(
    tmp: Path,
    now: datetime | None = None,
    *,
    kill=False,
    maintenance=False,
    acquire=True,
):
    """Redirect every path run_funnel touches into `tmp` and freeze the clock."""
    now = now or datetime(2026, 11, 9, 14, 0, tzinfo=timezone.utc)
    clock = mock.Mock(wraps=datetime)
    clock.now.return_value = now
    if kill:
        (tmp / "KILL_SWITCH").write_text("", encoding="utf-8")
    if maintenance:
        (tmp / ".ztt-maintenance").write_text("", encoding="utf-8")
    with contextlib.ExitStack() as stack:
        for mgr in (
            mock.patch.object(rf, "HERE", tmp),
            mock.patch.object(rf, "LOG", tmp / "funnel_history.log"),
            mock.patch.object(rf, "LOCK", tmp / "funnel.lock"),
            mock.patch.object(rf, "ENV_FILE", tmp / ".env"),
            mock.patch.object(rf, "_progress_path", lambda: tmp / "scan_progress.json"),
            mock.patch.object(rf.kill_switch, "MARKER", tmp / "KILL_SWITCH"),
            mock.patch.object(rf, "datetime", clock),
            mock.patch.object(rf, "acquire_lock", lambda *a: acquire),
            mock.patch.object(rf, "release_lock", lambda *a: None),
            mock.patch.object(rf, "keep_awake", _Awake),
            mock.patch.object(rf, "preflight", lambda: (True, [])),
            mock.patch.object(
                rf, "daily_stop", lambda: (False, "0 closed today, +0.00R")
            ),
            mock.patch.dict(os.environ, {"ZTT_KILL_SWITCH": ""}),
        ):
            stack.enter_context(mgr)
        yield clock


def _call_main(
    argv,
    tmp: Path,
    *,
    now=None,
    kill=False,
    maintenance=False,
    acquire=True,
    run_impl=None,
    preflight_result=None,
    daily=None,
    extra=(),
):
    """Run rf.main() with sys.argv and stdout/stderr captured.

    Returns (rc, stdout, stderr, ledger_text); rc is the SystemExit instance
    when argparse refuses instead of returning an int.
    """
    out, err = io.StringIO(), io.StringIO()
    with _sandbox(tmp, now, kill=kill, maintenance=maintenance, acquire=acquire):
        with contextlib.ExitStack() as stack:
            for patch in extra:
                stack.enter_context(patch)
            if run_impl is not None:
                stack.enter_context(mock.patch.object(rf, "run", run_impl))
            if preflight_result is not None:
                stack.enter_context(
                    mock.patch.object(rf, "preflight", lambda: preflight_result)
                )
            if daily is not None:
                stack.enter_context(mock.patch.object(rf, "daily_stop", lambda: daily))
            stack.enter_context(
                mock.patch.object(sys, "argv", ["run_funnel.py"] + list(argv))
            )
            stack.enter_context(contextlib.redirect_stdout(out))
            stack.enter_context(contextlib.redirect_stderr(err))
            try:
                rc = rf.main()
            except SystemExit as exc:
                rc = exc
    ledger_path = tmp / "funnel_history.log"
    ledger = ledger_path.read_text(encoding="utf-8") if ledger_path.exists() else ""
    return rc, out.getvalue(), err.getvalue(), ledger


def _universe(tmp: Path, symbols=("BTCUSD", "EURUSD", "XAUUSD")) -> None:
    (tmp / "liquid_universe.json").write_text(
        json.dumps({"symbols": [{"symbol": s} for s in symbols]}), encoding="utf-8"
    )


class _TempCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)


# --------------------------------------------------------------------------- #
# session_strategies - every minute, not just the boundaries
# --------------------------------------------------------------------------- #


class SessionMatrixEveryMinute(unittest.TestCase):
    @staticmethod
    def _expected(h: int, m: int):
        t = h * 60 + m
        if 5 * 60 <= t < 8 * 60:
            return ("donchian",)
        if 8 * 60 <= t < 13 * 60:
            return ("donchian", "bollinger")
        if 13 * 60 <= t < 17 * 60:
            return ("donchian", "rsi", "bollinger")
        return ()

    def test_every_minute_of_the_day_maps_to_its_session(self):
        mismatches = []
        for minute in range(24 * 60):
            h, m = divmod(minute, 60)
            now = datetime(2026, 11, 5, h, m, tzinfo=timezone.utc)
            got = rf.session_strategies(now)
            want = self._expected(h, m)
            if got != want:
                mismatches.append(f"{h:02d}:{m:02d}: {got} != {want}")
        self.assertEqual(mismatches, [])

    def test_seconds_do_not_move_the_boundary(self):
        edge = datetime(2026, 11, 5, 7, 59, 59, tzinfo=timezone.utc)
        self.assertEqual(rf.session_strategies(edge), ("donchian",))
        edge = datetime(2026, 11, 5, 8, 0, 0, tzinfo=timezone.utc)
        self.assertEqual(rf.session_strategies(edge), ("donchian", "bollinger"))


# --------------------------------------------------------------------------- #
# in_window - wrap boundaries and malformed specs not already in test_safety
# --------------------------------------------------------------------------- #


class InWindowEdges(unittest.TestCase):
    def _t(self, h, m):
        return datetime(2026, 11, 5, h, m, tzinfo=timezone.utc)

    def test_wrap_boundaries_are_start_inclusive_end_exclusive(self):
        self.assertTrue(rf.in_window("22:00-02:00", self._t(22, 0)))
        self.assertFalse(rf.in_window("22:00-02:00", self._t(21, 59)))
        self.assertTrue(rf.in_window("22:00-02:00", self._t(1, 59)))
        self.assertFalse(rf.in_window("22:00-02:00", self._t(2, 0)))

    def test_more_malformed_specs_refuse(self):
        for spec in (
            "",
            "-",
            "05:00-",
            "-17:00",
            "aa:bb-cc:dd",
            "05:60-06:00",
            "24:00-01:00",
            "05:00-17:99",
        ):
            with self.subTest(spec=spec), self.assertRaises(ValueError):
                rf.in_window(spec, self._t(8, 0))


# ---------------------------------------------------------------------------
# daily_stop - unreadable sources and rows that must not be skipped
# --------------------------------------------------------------------------- #

TODAY = datetime.now(timezone.utc).strftime("%Y-%m-%d")
HEADER = "closed,symbol,side,entry,exit,stop,hold_hours\n"


class DailyStopEdges(_TempCase):
    def _csv(self, *rows: str) -> Path:
        path = self.tmp / "trades.csv"
        path.write_text(HEADER + "".join(r + "\n" for r in rows), encoding="utf-8")
        return path

    def test_an_oserror_refuses_instead_of_skipping_the_day(self):
        # A directory is unreadable as a CSV: the day cannot be proven clean.
        tripped, why = rf.daily_stop(self.tmp)
        self.assertIs(tripped, True, why)
        self.assertIn("unreadable", why)

    def test_a_row_without_a_closed_column_refuses(self):
        path = self.tmp / "trades.csv"
        path.write_text(
            "symbol,side,entry,exit,stop\nEURUSD,long,100,70,90\n", encoding="utf-8"
        )
        tripped, why = rf.daily_stop(path)
        self.assertIs(tripped, True, why)
        self.assertIn("no readable closed date", why)

    def test_an_unknown_side_refuses(self):
        tripped, why = rf.daily_stop(
            self._csv(f"{TODAY} 10:00:00,EURUSD,buy,100,70,90,1.0")
        )
        self.assertIs(tripped, True, why)
        self.assertIn("unreadable row closed today", why)

    def test_a_non_finite_price_refuses(self):
        tripped, why = rf.daily_stop(
            self._csv(f"{TODAY} 10:00:00,EURUSD,long,nan,70,90,1.0")
        )
        self.assertIs(tripped, True, why)
        self.assertIn("unreadable row closed today", why)

    def test_an_old_row_with_garbage_numbers_is_ignored(self):
        # Only today's rows have to parse: the date check comes first.
        old = "2020-01-01 10:00:00,EURUSD,long,junk,junk,junk,1.0"
        today = f"{TODAY} 10:00:00,EURUSD,long,100,95,90,1.0"
        tripped, why = rf.daily_stop(self._csv(old, today))
        self.assertIs(tripped, False, why)
        self.assertIn("1 closed", why)
        self.assertIn("-0.50R", why)

    def test_an_old_row_with_an_unreadable_date_still_refuses(self):
        # It cannot be proven not to be today's, so it is not skipped.
        today = f"{TODAY} 10:00:00,EURUSD,long,100,95,90,1.0"
        tripped, why = rf.daily_stop(self._csv("not-a-date,EURUSD,long,1,2,3,4", today))
        self.assertIs(tripped, True, why)
        self.assertIn("no readable closed date", why)

    def test_the_loss_cap_is_inclusive_but_just_below_it_allows(self):
        rows = [f"{TODAY} 1{i}:00:00,EURUSD,long,100,90.1,90,0.1" for i in range(3)]
        tripped, why = rf.daily_stop(self._csv(*rows))
        self.assertIs(tripped, False, why)
        self.assertIn("-2.97R", why)


# --------------------------------------------------------------------------- #
# preflight_check - combinations test_safety does not pin
# --------------------------------------------------------------------------- #


class PreflightCheckCombinations(unittest.TestCase):
    def test_terminal_and_account_problems_are_independent(self):
        with mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": "12345"}):
            only_terminal = rf.preflight_check(None, _Account())
            only_account = rf.preflight_check(_Terminal(), None)
        self.assertEqual(len(only_terminal), 1)
        self.assertIn("terminal_info() is None", only_terminal[0])
        self.assertEqual(only_account, ["account_info() is None — not logged in"])

    def test_an_unset_pin_does_not_skip_the_demo_check(self):
        env = {k: v for k, v in os.environ.items() if k != "MT5_EXPECTED_LOGIN"}
        with mock.patch.dict(os.environ, env, clear=True):
            problems = rf.preflight_check(
                _Terminal(), _Account(server="Pepperstone-Live")
            )
        self.assertTrue(any("MT5_EXPECTED_LOGIN" in p for p in problems), problems)
        self.assertTrue(any("DEMO" in p for p in problems), problems)

    def test_a_trade_mode_of_none_refuses(self):
        with mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": "12345"}):
            problems = rf.preflight_check(_Terminal(), _Account(trade_mode=None))
        self.assertTrue(any("trade mode" in p for p in problems), problems)

    def test_a_zero_pin_is_unset_not_a_match(self):
        with mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": "0"}):
            problems = rf.preflight_check(_Terminal(), _Account())
        self.assertTrue(any("not set" in p for p in problems), problems)

    def test_a_numeric_pin_with_leading_zeros_matches(self):
        with mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": "0012345"}):
            self.assertEqual(rf.preflight_check(_Terminal(), _Account()), [])


# --------------------------------------------------------------------------- #
# preflight() - the two-argument-free variant main() calls
# --------------------------------------------------------------------------- #


class PreflightFunction(_TempCase):
    def test_maintenance_refuses_before_the_terminal(self):
        (self.tmp / ".ztt-maintenance").write_text("", encoding="utf-8")
        md = _md()
        with (
            mock.patch.object(rf, "HERE", self.tmp),
            mock.patch.object(md.mt5, "initialize") as init,
        ):
            self.assertEqual(rf.preflight(), (False, ["maintenance in progress"]))
        init.assert_not_called()

    def test_initialize_failure_is_reported(self):
        md = _md()
        with (
            mock.patch.object(rf, "HERE", self.tmp),
            mock.patch.object(md.mt5, "initialize", return_value=False),
            mock.patch.object(md.mt5, "last_error", return_value=(2, "boom")),
        ):
            self.assertEqual(
                rf.preflight(), (False, ["mt5.initialize() failed: (2, 'boom')"])
            )

    def test_a_healthy_demo_account_passes(self):
        md = _md()
        with (
            mock.patch.object(rf, "HERE", self.tmp),
            mock.patch.object(md.mt5, "initialize", return_value=True),
            mock.patch.object(md.mt5, "terminal_info", return_value=_Terminal()),
            mock.patch.object(md.mt5, "account_info", return_value=_Account()),
            mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": "12345"}),
        ):
            self.assertEqual(rf.preflight(), (True, []))


# --------------------------------------------------------------------------- #
# preflight_report - every early return
# --------------------------------------------------------------------------- #


class PreflightReportRefusals(_TempCase):
    def _base(self):
        return mock.patch.object(rf.kill_switch, "MARKER", self.tmp / "KILL_SWITCH")

    def test_a_spent_day_is_a_stand_down_not_a_failure(self):
        out = io.StringIO()
        with (
            self._base(),
            mock.patch.object(
                rf, "daily_stop", lambda: (True, "daily loss cap: -3.00R")
            ),
            contextlib.redirect_stdout(out),
        ):
            rc = rf.preflight_report()
        self.assertEqual(rc, 0)
        self.assertIn("PREFLIGHT STAND-DOWN", out.getvalue())

    def test_a_broken_trial_chain_refuses(self):
        out = io.StringIO()
        with (
            self._base(),
            mock.patch.object(
                rf, "daily_stop", lambda: (False, "0 closed today, +0.00R")
            ),
            mock.patch.object(
                tt, "verify", return_value=("broken", "chain breaks at line 1")
            ),
            contextlib.redirect_stdout(out),
        ):
            rc = rf.preflight_report()
        self.assertEqual(rc, 1)
        self.assertIn("PREFLIGHT REFUSED", out.getvalue())

    def test_an_unimportable_terminal_module_refuses(self):
        out = io.StringIO()
        with (
            self._base(),
            mock.patch.object(
                rf, "daily_stop", lambda: (False, "0 closed today, +0.00R")
            ),
            mock.patch.object(tt, "verify", return_value=("ok", "")),
            mock.patch.dict(sys.modules, {"marketdata": None}),
            contextlib.redirect_stdout(out),
        ):
            rc = rf.preflight_report()
        self.assertEqual(rc, 1)
        self.assertIn(
            "terminal   unavailable: ModuleNotFoundError: import of marketdata",
            out.getvalue(),
        )

    def test_a_terminal_that_will_not_initialize_refuses(self):
        out = io.StringIO()
        md = _md()
        with (
            self._base(),
            mock.patch.object(
                rf, "daily_stop", lambda: (False, "0 closed today, +0.00R")
            ),
            mock.patch.object(tt, "verify", return_value=("ok", "")),
            mock.patch.object(md.mt5, "initialize", return_value=False),
            mock.patch.object(md.mt5, "last_error", return_value=(1, "no terminal")),
            contextlib.redirect_stdout(out),
        ):
            rc = rf.preflight_report()
        self.assertEqual(rc, 1)
        self.assertIn("terminal   not running: (1, 'no terminal')", out.getvalue())

    def test_problems_and_no_bars_render_as_refused(self):
        out = io.StringIO()
        md = _md()
        with (
            self._base(),
            mock.patch.object(
                rf, "daily_stop", lambda: (False, "0 closed today, +0.00R")
            ),
            mock.patch.object(tt, "verify", return_value=("ok", "")),
            mock.patch.object(md.mt5, "initialize", return_value=True),
            mock.patch.object(md.mt5, "terminal_info", return_value=_Terminal()),
            mock.patch.object(
                md.mt5,
                "account_info",
                return_value=_Account(
                    login=999, server="Pepperstone-Live", trade_mode=2
                ),
            ),
            mock.patch.object(md, "broker_offset", return_value=-3600),
            mock.patch.object(md, "fetch", return_value=None),
            mock.patch.object(md, "release_auto_selected", return_value=0) as release,
            mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": "12345"}),
            contextlib.redirect_stdout(out),
        ):
            rc = rf.preflight_report()
        text = out.getvalue()
        self.assertEqual(rc, 1)
        self.assertEqual(text.count("PROBLEM"), 3, text)
        self.assertIn("none — closed-bar path refused", text)
        self.assertIn("PREFLIGHT REFUSED", text)
        release.assert_called_once_with()


# --------------------------------------------------------------------------- #
# _main - refusals that happen before any subprocess
# --------------------------------------------------------------------------- #


class MainRefusalsBeforeScan(_TempCase):
    def test_the_kill_switch_stops_it_before_argparse(self):
        rc, out, _, ledger = _call_main(["--not-a-real-option"], self.tmp, kill=True)
        self.assertEqual(rc, rf.kill_switch.EXIT_KILLED)
        self.assertIn("REFUSED: kill switch active", out)
        self.assertEqual(ledger, "")

    def test_maintenance_refuses_with_exit_2(self):
        rc, out, _, _ = _call_main([], self.tmp, maintenance=True)
        self.assertEqual(rc, 2)
        self.assertIn("REFUSED: maintenance in progress", out)

    def test_plan_only_is_exempt_from_maintenance(self):
        _universe(self.tmp, ("AAA",))
        rc, out, _, _ = _call_main(["--plan-only"], self.tmp, maintenance=True)
        self.assertEqual(rc, 0)
        self.assertIn("plan: 1 symbols x 3 strategies = 3 tests", out)

    def test_a_malformed_window_is_a_usage_error(self):
        rc, _, err, _ = _call_main(["--window-utc", "5"], self.tmp)
        self.assertIsInstance(rc, SystemExit)
        self.assertEqual(rc.code, 2)
        self.assertIn("invalid window '5'", err)

    def test_at_utc_requires_plan_only(self):
        rc, _, err, _ = _call_main(["--at-utc", "05:00"], self.tmp)
        self.assertIsInstance(rc, SystemExit)
        self.assertEqual(rc.code, 2)
        self.assertIn("--at-utc is available only with --plan-only", err)

    def test_preflight_flag_returns_the_report_code(self):
        rc, _, _, _ = _call_main(
            ["--preflight"],
            self.tmp,
            extra=[mock.patch.object(rf, "preflight_report", lambda: 7)],
        )
        self.assertEqual(rc, 7)

    def test_a_lock_held_elsewhere_costs_nothing(self):
        def must_not_run(*a, **k):
            raise AssertionError("nothing may run while another scan holds the lock")

        rc, _, _, ledger = _call_main(
            [], self.tmp, acquire=False, run_impl=must_not_run
        )
        self.assertEqual(rc, 0)
        self.assertEqual(ledger, "")

    def test_outside_the_session_matrix_is_a_noop(self):
        rc, out, _, _ = _call_main(
            [], self.tmp, now=datetime(2026, 11, 9, 3, 0, tzinfo=timezone.utc)
        )
        self.assertEqual(rc, 0)
        self.assertIn("outside every session", out)

    def test_window_outside_is_a_noop(self):
        rc, out, _, _ = _call_main(
            ["--window-utc", "05:00-08:00"],
            self.tmp,
            now=datetime(2026, 11, 9, 14, 0, tzinfo=timezone.utc),
        )
        self.assertEqual(rc, 0)
        self.assertIn("outside the 05:00-08:00Z window", out)

    def test_target_utc_outside_tolerance_is_a_noop(self):
        rc, out, _, _ = _call_main(
            ["--target-utc", "09:00"],
            self.tmp,
            now=datetime(2026, 11, 9, 14, 0, tzinfo=timezone.utc),
        )
        self.assertEqual(rc, 0)
        self.assertIn("outside the 09:00Z window", out)

    def test_target_utc_inside_tolerance_continues(self):
        rc, out, _, _ = _call_main(
            ["--target-utc", "14:05"],
            self.tmp,
            now=datetime(2026, 11, 9, 14, 0, tzinfo=timezone.utc),
        )
        self.assertNotIn("outside the 14:05Z window", out)
        self.assertEqual(rc, 2, "it should have continued to the missing universe")

    def test_target_utc_wraps_midnight(self):
        rc, out, _, _ = _call_main(
            ["--target-utc", "23:50", "--tolerance-min", "25"],
            self.tmp,
            now=datetime(2026, 11, 9, 0, 10, tzinfo=timezone.utc),
        )
        self.assertNotIn("outside the 23:50Z window", out)
        self.assertIn("outside every session", out)

    def test_horizon_is_required_for_a_non_m15_timeframe(self):
        rc, _, err, _ = _call_main(["--tf", "H1"], self.tmp)
        self.assertIsInstance(rc, SystemExit)
        self.assertEqual(rc.code, 2)
        self.assertIn("--horizon is required with --tf H1", err)

    def test_an_explicit_horizon_skips_the_timeframe_check(self):
        rc, out, _, _ = _call_main(
            ["--tf", "H1", "--horizon", "32"],
            self.tmp,
            preflight_result=(False, ["terminal down"]),
        )
        self.assertEqual(rc, 2)
        self.assertIn("PREFLIGHT FAILED", out)


# --------------------------------------------------------------------------- #
# _main - universe, plan and rebuild branches
# --------------------------------------------------------------------------- #


class MainUniverseAndPlan(_TempCase):
    def test_a_missing_universe_is_a_failure(self):
        rc, out, _, ledger = _call_main([], self.tmp)
        self.assertEqual(rc, 2)
        self.assertIn("no liquid_universe.json", out)
        self.assertIn("FAILED intraday | liquid_universe.json missing", ledger)

    def test_a_malformed_universe_reads_as_empty(self):
        (self.tmp / "liquid_universe.json").write_text("{not json", encoding="utf-8")
        rc, out, _, ledger = _call_main([], self.tmp)
        self.assertEqual(rc, 2)
        self.assertIn("0 symbols", out)
        self.assertIn("FAILED intraday | liquid_universe.json has 0 symbols", ledger)

    def test_an_empty_universe_is_a_failure_not_a_stand_down(self):
        _universe(self.tmp, ())
        rc, out, _, ledger = _call_main([], self.tmp)
        self.assertEqual(rc, 2)
        self.assertIn("nothing to scan", out)
        self.assertIn("FAILED intraday", ledger)

    def test_plan_only_counts_the_universe_and_the_prior_trials(self):
        _universe(self.tmp, ("AAA", "BBB", "CCC"))
        rc, out, _, _ = _call_main(
            ["--plan-only"],
            self.tmp,
            extra=[mock.patch.object(tt, "total", return_value=(2205, 0))],
        )
        self.assertEqual(rc, 0)
        self.assertIn("plan: 3 symbols x 3 strategies = 9 tests", out)
        self.assertIn("prior trials on record: 2205", out)

    def test_plan_only_survives_a_missing_universe_and_broken_trials(self):
        rc, out, _, _ = _call_main(
            ["--plan-only"],
            self.tmp,
            extra=[mock.patch.object(tt, "total", side_effect=ValueError("nope"))],
        )
        self.assertEqual(rc, 0)
        self.assertIn("plan: 50 symbols x 3 strategies = 150 tests", out)
        self.assertNotIn("prior trials", out)

    def test_at_utc_plan_only_reports_the_pretended_time(self):
        _universe(self.tmp, ("AAA",))
        rc, out, _, _ = _call_main(
            ["--at-utc", "13:00", "--plan-only"],
            self.tmp,
            extra=[mock.patch.object(tt, "total", return_value=(0, 0))],
        )
        self.assertEqual(rc, 0)
        self.assertIn("--at-utc: pretending it is 13:00Z", out)
        self.assertIn("1 symbols x 3 strategies", out)


class MainRebuild(_TempCase):
    def _rebuild(self, run_impl):
        return _call_main(["--rebuild"], self.tmp, run_impl=run_impl)

    def test_a_tier1_exception_is_logged(self):
        def run(args, **kw):
            raise RuntimeError("maintenance in progress; subprocess refused")

        rc, _, _, ledger = self._rebuild(run)
        self.assertEqual(rc, 1)
        self.assertIn("FAILED tier1 RuntimeError", ledger)

    def test_a_tier1_nonzero_exit_is_logged(self):
        rc, _, _, ledger = self._rebuild(lambda args, **kw: _Proc(1, "", "tier1 broke"))
        self.assertEqual(rc, 1)
        self.assertIn("FAILED tier1 rc=1", ledger)
        self.assertIn("tier1 broke", ledger)

    def test_a_make_liquid_exception_is_logged(self):
        def run(args, **kw):
            if args[0] == "make_liquid.py":
                raise subprocess.SubprocessError("boom")
            return _Proc(0, "tier1 ok", "")

        rc, _, _, ledger = self._rebuild(run)
        self.assertEqual(rc, 1)
        self.assertIn("FAILED make_liquid SubprocessError", ledger)

    def test_a_make_liquid_nonzero_exit_is_logged(self):
        def run(args, **kw):
            return (
                _Proc(2, "", "liquid broke")
                if args[0] == "make_liquid.py"
                else _Proc(0)
            )

        rc, _, _, ledger = self._rebuild(run)
        self.assertEqual(rc, 1)
        self.assertIn("FAILED make_liquid rc=2", ledger)

    def test_a_successful_rebuild_logs_the_count_it_wrote(self):
        def run(args, **kw):
            if args[0] == "make_liquid.py":
                (self.tmp / "liquid_universe.json").write_text(
                    json.dumps({"count": 152, "symbols": []}), encoding="utf-8"
                )
            return _Proc(0, "ok", "")

        rc, _, _, ledger = self._rebuild(run)
        self.assertEqual(rc, 0)
        self.assertIn("REBUILT universe=152", ledger)

    def test_a_rebuild_with_no_readable_universe_logs_unknown(self):
        rc, _, _, ledger = self._rebuild(lambda args, **kw: _Proc(0, "ok", ""))
        self.assertEqual(rc, 0)
        self.assertIn("REBUILT universe=unknown", ledger)


# --------------------------------------------------------------------------- #
# _main - trial accounting and the three subprocess stages
# --------------------------------------------------------------------------- #


class MainPipelineFailures(_TempCase):
    def setUp(self):
        super().setUp()
        _universe(self.tmp)

    def _run(self, run_impl, **kw):
        return _call_main([], self.tmp, run_impl=run_impl, **kw)

    def test_an_unreadable_ledger_refuses_before_tier2(self):
        rc, _, _, ledger = self._run(
            _pipeline([], self.tmp),
            extra=[mock.patch.object(tt, "read_lines", side_effect=OSError("boom"))],
        )
        self.assertEqual(rc, 1)
        self.assertIn("FAILED trial accounting before scan | OSError: boom", ledger)

    def test_an_unsigned_chain_is_reported_but_allowed(self):
        calls = []
        rc, out, _, ledger = self._run(
            _pipeline(calls, self.tmp),
            extra=[
                mock.patch.object(
                    tt, "verify", return_value=("unsigned", "no signed rows")
                )
            ],
        )
        self.assertEqual(rc, 0, ledger)
        self.assertIn("ledger chain unsigned: no signed rows", out)
        self.assertNotIn("FAILED", ledger)
        self.assertTrue(any(c[0] == "tier3_deep.py" for c in calls))

    def test_a_clean_chain_is_not_reported(self):
        rc, out, _, ledger = self._run(
            _pipeline([], self.tmp),
            extra=[
                mock.patch.object(
                    tt, "verify", return_value=("ok", "2 signed rows, chain intact")
                )
            ],
        )
        self.assertEqual(rc, 0, ledger)
        self.assertNotIn("ledger chain", out)

    def test_a_tier2_runtime_failure_is_logged(self):
        rc, _, _, ledger = self._run(
            _pipeline(
                [], self.tmp, raises={"tier2_patterns.py": RuntimeError("frozen")}
            )
        )
        self.assertEqual(rc, 1)
        self.assertIn("FAILED before tier2 | frozen", ledger)

    def test_a_tier2_oserror_is_logged(self):
        rc, _, _, ledger = self._run(
            _pipeline([], self.tmp, raises={"tier2_patterns.py": OSError("ipc")})
        )
        self.assertEqual(rc, 1)
        self.assertIn("FAILED tier2 total_tests=UNKNOWN | OSError", ledger)

    def test_tier2_nonzero_without_an_artifact_stays_unknown(self):
        rc, _, _, ledger = self._run(
            _pipeline([], self.tmp, tier2="none", rc={"tier2_patterns.py": 1})
        )
        self.assertEqual(rc, 1)
        self.assertIn("FAILED tier2 rc=1 total_tests=UNKNOWN", ledger)

    def test_tier2_nonzero_with_a_foreign_artifact_stays_unknown(self):
        rc, _, _, ledger = self._run(
            _pipeline([], self.tmp, tier2="foreign", rc={"tier2_patterns.py": 1})
        )
        self.assertEqual(rc, 1)
        self.assertIn("FAILED tier2 rc=1 total_tests=UNKNOWN", ledger)

    def test_tier2_nonzero_with_a_non_object_artifact_stays_unknown(self):
        rc, _, _, ledger = self._run(
            _pipeline([], self.tmp, tier2="not-object", rc={"tier2_patterns.py": 1})
        )
        self.assertEqual(rc, 1)
        self.assertIn("FAILED tier2 rc=1 total_tests=UNKNOWN", ledger)

    def test_tier2_nonzero_with_an_unreadable_count_stays_unknown(self):
        rc, _, _, ledger = self._run(
            _pipeline([], self.tmp, tier2="bad-count", rc={"tier2_patterns.py": 1})
        )
        self.assertEqual(rc, 1)
        self.assertIn("FAILED tier2 rc=1 total_tests=UNKNOWN", ledger)

    def test_a_foreign_tier2_artifact_after_success_refuses(self):
        rc, _, _, ledger = self._run(_pipeline([], self.tmp, tier2="foreign"))
        self.assertEqual(rc, 1)
        self.assertIn("FAILED trial accounting total_tests=UNKNOWN", ledger)
        self.assertIn("belongs to another scan", ledger)

    def test_a_non_object_tier2_artifact_after_success_refuses(self):
        rc, _, _, ledger = self._run(_pipeline([], self.tmp, tier2="not-object"))
        self.assertEqual(rc, 1)
        self.assertIn("Tier 2 artifact must be an object", ledger)

    def test_a_tier3_nonzero_exit_fails(self):
        rc, _, _, ledger = self._run(_pipeline([], self.tmp, rc={"tier3_deep.py": 1}))
        self.assertEqual(rc, 1)
        self.assertIn("FAILED tier3 rc=1 total_tests=150", ledger)

    def test_a_foreign_tier3_artifact_refuses(self):
        rc, _, _, ledger = self._run(_pipeline([], self.tmp, tier3="foreign"))
        self.assertEqual(rc, 1)
        self.assertIn("FAILED reading tier3_results.json", ledger)
        self.assertIn("belongs to another scan", ledger)

    def test_a_corrupt_tier3_artifact_refuses(self):
        rc, _, _, ledger = self._run(_pipeline([], self.tmp, tier3="corrupt"))
        self.assertEqual(rc, 1)
        self.assertIn("FAILED reading tier3_results.json", ledger)

    def test_session_close_is_derived_from_the_window(self):
        calls = []
        rc, _, _, ledger = _call_main(
            ["--t-gate", "--window-utc", "05:00-17:00"],
            self.tmp,
            run_impl=_pipeline(calls, self.tmp),
        )
        self.assertEqual(rc, 0, ledger)
        deep = [c for c in calls if c[0] == "tier3_deep.py"][0]
        self.assertEqual(deep[deep.index("--session-close") + 1], "17:00")
        self.assertIn("--t-gate", deep)


# --------------------------------------------------------------------------- #
# run(), log(), tail(), _progress_path(), load_env(), _int_env()
# --------------------------------------------------------------------------- #


class RunAndSmallHelpers(_TempCase):
    def test_run_refuses_under_maintenance_before_spawning(self):
        (self.tmp / ".ztt-maintenance").write_text("", encoding="utf-8")
        with (
            mock.patch.object(rf, "HERE", self.tmp),
            mock.patch.object(rf.subprocess, "run") as spawn,
        ):
            with self.assertRaises(RuntimeError):
                rf.run(["tier1_universe.py"])
        spawn.assert_not_called()

    def test_run_forwards_the_parent_pid_and_the_timeout(self):
        done = subprocess.CompletedProcess(["x"], 0, "out", "err")
        with (
            mock.patch.object(rf, "HERE", self.tmp),
            mock.patch.object(rf.subprocess, "run", return_value=done) as spawn,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            got = rf.run(["tier1_universe.py", "--lock-held"], timeout=7)
        self.assertIs(got, done)
        argv, kwargs = spawn.call_args
        self.assertEqual(argv[0], [rf.PY, "tier1_universe.py", "--lock-held"])
        self.assertEqual(kwargs["cwd"], self.tmp)
        self.assertEqual(kwargs["timeout"], 7)
        self.assertEqual(kwargs["env"]["ZTT_FUNNEL_PARENT"], str(os.getpid()))

    def test_log_appends_the_scan_id_only_when_there_is_one(self):
        log_path = self.tmp / "f.log"
        with (
            mock.patch.object(rf, "LOG", log_path),
            mock.patch.object(rf, "_SCAN_ID", "abc123"),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            rf.log("hello")
        with (
            mock.patch.object(rf, "LOG", log_path),
            mock.patch.object(rf, "_SCAN_ID", ""),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            rf.log("plain")
        lines = log_path.read_text(encoding="utf-8").splitlines()
        self.assertRegex(
            lines[0], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ \| hello scan_id=abc123$"
        )
        self.assertRegex(lines[1], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ \| plain$")

    def test_tail_keeps_only_the_last_lines_on_one_line(self):
        self.assertEqual(rf.tail("a\nb\n\nc\n", 2), "b / c")
        self.assertEqual(rf.tail("a\nb\nc", 10), "a / b / c")
        self.assertEqual(rf.tail(""), "")
        self.assertEqual(rf.tail(None), "")

    def test_progress_path_follows_here_at_call_time(self):
        with mock.patch.object(rf, "HERE", self.tmp):
            self.assertEqual(rf._progress_path(), self.tmp / "scan_progress.json")

    def test_load_env_skips_non_assignments_and_unquotes_values(self):
        env_file = self.tmp / ".env"
        env_file.write_text(
            "NOT_AN_ASSIGNMENT\nA='one'\n B = \"two\" \n# c\n\n", encoding="utf-8"
        )
        with (
            mock.patch.object(rf, "ENV_FILE", env_file),
            mock.patch.dict(os.environ, {}, clear=True),
        ):
            rf.load_env()
            self.assertEqual(os.environ.get("A"), "one")
            self.assertEqual(os.environ.get("B"), "two")
            self.assertNotIn("NOT_AN_ASSIGNMENT", os.environ)

    def test_int_env_is_zero_for_garbage_empty_or_absent(self):
        with mock.patch.dict(os.environ, {"X_BAD": "abc", "X_EMPTY": "", "X_OK": "12"}):
            self.assertEqual(rf._int_env("X_BAD"), 0)
            self.assertEqual(rf._int_env("X_EMPTY"), 0)
            self.assertEqual(rf._int_env("X_MISSING"), 0)
            self.assertEqual(rf._int_env("X_OK"), 12)

    def test_the_lock_is_released_even_when_the_run_raises(self):
        released = []
        with (
            mock.patch.object(rf, "_main", side_effect=RuntimeError("boom")),
            mock.patch.object(rf, "release_lock", lambda: released.append(1)),
        ):
            with self.assertRaises(RuntimeError):
                rf.main()
        self.assertEqual(released, [1])


# --------------------------------------------------------------------------- #
# BUG-DEMO: malformed --target-utc / --at-utc values raise ValueError instead
# of the usage error --window-utc gets. run_funnel.py:448 and :453 unpack
# int()s directly; ap.error() would be the consistent refusal. Pinned here so
# the fix is visible: when this test starts failing, the bug was fixed.
# --------------------------------------------------------------------------- #


class MalformedCliValuesRefused(_TempCase):
    def test_a_malformed_target_utc_is_a_usage_error(self):
        rc, _out, err, _ledger = _call_main(["--target-utc", "half-past"], self.tmp)
        self.assertIsInstance(rc, SystemExit)
        self.assertEqual(rc.code, 2)
        self.assertIn("--target-utc must be HH:MM", err)

    def test_a_malformed_at_utc_is_a_usage_error(self):
        rc, _out, err, _ledger = _call_main(["--at-utc", "nonsense", "--plan-only"], self.tmp)
        self.assertIsInstance(rc, SystemExit)
        self.assertEqual(rc.code, 2)
        self.assertIn("--at-utc must be HH:MM", err)

    def test_an_out_of_range_time_is_a_usage_error(self):
        for flag, value in (("--at-utc", "25:00"), ("--target-utc", "12:70")):
            with self.subTest(flag=flag):
                rc, _out, err, _ledger = _call_main([flag, value], self.tmp)
                self.assertIsInstance(rc, SystemExit)
                self.assertEqual(rc.code, 2)
                self.assertIn(f"{flag} must be HH:MM", err)


if __name__ == "__main__":
    unittest.main()
