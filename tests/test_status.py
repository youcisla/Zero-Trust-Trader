"""The diagnostic an operator trusts when something is wrong.

status.py is a read-only printer: every section is a claim someone acts on
("the terminal is unreachable", "the ledger was tampered with", "the universe
has 12 symbols"). These tests render each section against a throwaway tree and
fake terminal/scheduler/ledger modules, and assert on the claims - never on a
terminal being reachable, a scheduled task existing, or the real ledger being
readable.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import status  # noqa: E402


def render(fn, *args):
    """Run one printer and return (captured stdout, its return value)."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = fn(*args)
    return out.getvalue(), result


def fake_module(name, **attrs):
    mod = ModuleType(name)
    for key, value in attrs.items():
        setattr(mod, key, value)
    return mod


def fake_mt5(**overrides):
    """A terminal that answers like the real one, with no real terminal."""
    api = SimpleNamespace(
        initialize=lambda: True,
        terminal_info=lambda: SimpleNamespace(trade_allowed=False),
        account_info=lambda: SimpleNamespace(
            login=12345, server="Broker-Demo", balance=1000.0, equity=999.5,
            currency="EUR"),
        positions_get=lambda: [],
        orders_get=lambda: [],
        symbols_get=lambda: (),
        shutdown=mock.Mock(),
    )
    for key, value in overrides.items():
        setattr(api, key, value)
    return api


class TreeCase(unittest.TestCase):
    """Every section that reads the tree reads a temporary one instead."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        patcher = mock.patch.object(status, "HERE", self.root)
        patcher.start()
        self.addCleanup(patcher.stop)


class TerminalBlockTests(TreeCase):
    def test_import_failure_is_reported(self):
        with mock.patch.dict(sys.modules, {"MetaTrader5": None}):
            text, _ = render(status.terminal_block)
        self.assertIn("unavailable (ModuleNotFoundError)", text)

    def test_initialize_failure_says_unreachable_and_never_shuts_down(self):
        api = fake_mt5(initialize=lambda: False)
        with mock.patch.dict(sys.modules, {"MetaTrader5": api}):
            text, _ = render(status.terminal_block)
        self.assertIn("terminal not reachable", text)
        api.shutdown.assert_not_called()

    def test_missing_observation_is_not_a_flat_account(self):
        api = fake_mt5(terminal_info=lambda: None)
        with mock.patch.dict(sys.modules, {"MetaTrader5": api}):
            text, _ = render(status.terminal_block)
        self.assertIn("terminal/account observation unavailable", text)
        api.shutdown.assert_called_once()

    def test_identity_is_redacted_and_every_position_is_shown(self):
        positions = [
            SimpleNamespace(type=0, symbol="EURUSD", volume=0.01, price_open=1.1,
                            price_current=1.2, sl=0.0, profit=1.5),
            SimpleNamespace(type=1, symbol="XAUUSD", volume=0.02, price_open=2000.0,
                            price_current=1990.0, sl=1995.0, profit=-2.25),
        ]
        api = fake_mt5(
            terminal_info=lambda: SimpleNamespace(trade_allowed=True),
            positions_get=lambda: positions,
            orders_get=lambda: [object()],
            symbols_get=lambda: [SimpleNamespace(visible=True),
                                 SimpleNamespace(visible=False)],
        )
        with mock.patch.dict(sys.modules, {"MetaTrader5": api}):
            text, _ = render(status.terminal_block)
        self.assertIn("AutoTrading : ON  <-- UNSAFE", text)
        self.assertIn("identifier/server redacted (DEMO)", text)
        self.assertIn("balance     : 1000.00 EUR   equity 999.50", text)
        self.assertIn("positions   : 2   orders 1", text)
        self.assertIn("EURUSD LONG 0.01", text)
        self.assertIn("sl none", text)
        self.assertIn("pnl +1.50", text)
        self.assertIn("XAUUSD SHORT 0.02", text)
        self.assertIn("sl 1995.0", text)
        self.assertIn("pnl -2.25", text)
        self.assertIn("market watch: 1 symbols", text)
        self.assertNotIn("12345", text)
        self.assertNotIn("Broker-Demo", text)
        api.shutdown.assert_called_once()

    def test_a_non_demo_server_is_flagged_and_unknowns_are_not_zero(self):
        api = fake_mt5(
            account_info=lambda: SimpleNamespace(
                login=12345, server="Broker-LIVE", balance=1.0, equity=1.0,
                currency="USD"),
            positions_get=lambda: None,
            orders_get=lambda: None,
            symbols_get=lambda: None,
        )
        with mock.patch.dict(sys.modules, {"MetaTrader5": api}):
            text, _ = render(status.terminal_block)
        self.assertIn("LIVE??", text)
        self.assertIn("positions   : UNKNOWN (retrieval failed)   "
                      "orders UNKNOWN (retrieval failed)", text)
        self.assertIn("market watch: UNKNOWN symbols", text)

    def test_a_failure_after_connect_still_shuts_the_terminal_down(self):
        api = fake_mt5(symbols_get=mock.Mock(side_effect=RuntimeError("ipc")))
        with mock.patch.dict(sys.modules, {"MetaTrader5": api}):
            text, _ = render(status.terminal_block)
        self.assertIn("unavailable (RuntimeError)", text)
        api.shutdown.assert_called_once()


class PolicySummaryTests(TreeCase):
    def _summary(self, body):
        path = self.root / "config.toml"
        path.write_text(body, encoding="utf-8")
        return status.policy_summary(path)

    def test_only_the_three_typed_controls_are_reported(self):
        lines = self._summary(
            "[policy]\n"
            'auto_approve_notional = "0.001"\n'
            "max_notional_per_trade = 0.02\n"
            "max_orders_per_minute = 1\n"
            'api_key = "do-not-print"\n')
        self.assertEqual(lines, [
            "auto_approve_notional=0.001",
            "max_notional_per_trade=0.02",
            "max_orders_per_minute=1",
        ])

    def test_bool_nan_and_garbage_are_unavailable(self):
        lines = self._summary(
            "[policy]\n"
            "auto_approve_notional = true\n"
            'max_notional_per_trade = "nan"\n'
            'max_orders_per_minute = "not a number"\n')
        self.assertEqual(lines, [
            "auto_approve_notional=unavailable (not a finite numeric control)",
            "max_notional_per_trade=unavailable (not a finite numeric control)",
            "max_orders_per_minute=unavailable (not a finite numeric control)",
        ])

    def test_a_missing_control_is_unavailable_not_zero(self):
        self.assertEqual(self._summary("[policy]\n"), [
            "auto_approve_notional=unavailable (not a finite numeric control)",
            "max_notional_per_trade=unavailable (not a finite numeric control)",
            "max_orders_per_minute=unavailable (not a finite numeric control)",
        ])

    def test_a_non_table_policy_section_is_refused(self):
        self.assertEqual(self._summary("policy = 3\n"), ["policy section invalid"])


class ConfigBlockTests(TreeCase):
    def _config(self, body):
        (self.root / "config.toml").write_text(body, encoding="utf-8")

    def test_expected_login_is_never_printed(self):
        self._config("[policy]\nmax_orders_per_minute = 1\n")
        with mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": "12345",
                                         "APPDATA": str(self.root / "appdata")}):
            text, _ = render(status.config_block)
        self.assertIn("expected login: set (redacted)", text)
        self.assertIn("max_orders_per_minute=1", text)
        self.assertNotIn("12345", text)
        self.assertIn("maintenance   : none", text)

    def test_the_kill_switch_is_reported_when_active(self):
        self._config("[policy]\n")
        with mock.patch.dict(os.environ, {"APPDATA": str(self.root / "appdata")}), \
             mock.patch.object(status.kill_switch, "active", return_value="KILL_SWITCH exists"):
            text, _ = render(status.config_block)
        self.assertIn("kill switch   : ACTIVE - KILL_SWITCH exists", text)

    def test_the_kill_switch_is_reported_when_clear(self):
        self._config("[policy]\n")
        with mock.patch.dict(os.environ, {"APPDATA": str(self.root / "appdata")}), \
             mock.patch.object(status.kill_switch, "active", return_value=None):
            text, _ = render(status.config_block)
        self.assertIn("kill switch   : not active", text)

    def test_unset_login_explains_why_a_scan_would_refuse(self):
        self._config("[policy]\n")
        with mock.patch.dict(os.environ, {"APPDATA": str(self.root / "appdata")}):
            os.environ.pop("MT5_EXPECTED_LOGIN", None)
            text, _ = render(status.config_block)
        self.assertIn("not set in THIS shell", text)
        self.assertIn("refuses by design", text)

    def test_invalid_toml_reports_no_control_values_verified(self):
        self._config("[policy\n")
        with mock.patch.dict(os.environ, {"APPDATA": str(self.root / "appdata")}):
            text, _ = render(status.config_block)
        self.assertIn("policy        : present", text)
        self.assertIn("policy unreadable or invalid; no control values verified", text)

    def test_an_unreadable_policy_file_is_reported_the_same_way(self):
        # A directory named config.toml exists(), but read_text() raises OSError.
        (self.root / "config.toml").mkdir()
        with mock.patch.dict(os.environ, {"APPDATA": str(self.root / "appdata")}):
            text, _ = render(status.config_block)
        self.assertIn("policy unreadable or invalid; no control values verified", text)

    def test_no_config_anywhere_is_named(self):
        appdata = self.root / "appdata"
        appdata.mkdir()
        with mock.patch.dict(os.environ, {"APPDATA": str(appdata)}):
            text, _ = render(status.config_block)
        self.assertIn("config.toml not found (consent gate not configured)", text)

    def test_appdata_copy_is_read_only_as_a_fallback(self):
        appdata = self.root / "appdata"
        (appdata / "mt5-mcp").mkdir(parents=True)
        (appdata / "mt5-mcp" / "config.toml").write_text(
            "[policy]\nmax_notional_per_trade = 0.02\n", encoding="utf-8")
        with mock.patch.dict(os.environ, {"APPDATA": str(appdata)}):
            text, _ = render(status.config_block)
        self.assertIn("policy        : present", text)
        self.assertIn("max_notional_per_trade=0.02", text)

    def test_the_tree_config_wins_over_a_stale_appdata_copy(self):
        self._config("[policy]\nmax_orders_per_minute = 7\n")
        appdata = self.root / "appdata"
        (appdata / "mt5-mcp").mkdir(parents=True)
        (appdata / "mt5-mcp" / "config.toml").write_text(
            "[policy]\nmax_orders_per_minute = 99\n", encoding="utf-8")
        with mock.patch.dict(os.environ, {"APPDATA": str(appdata)}):
            text, _ = render(status.config_block)
        self.assertIn("max_orders_per_minute=7", text)
        self.assertNotIn("max_orders_per_minute=99", text)


class MaintenanceBlockTests(TreeCase):
    def _marker(self, note):
        marker = self.root / ".ztt-maintenance"
        marker.write_text(note, encoding="utf-8")
        return marker

    def test_absent_marker_says_none(self):
        text, _ = render(status.maintenance_block)
        self.assertIn("maintenance   : none", text)
        self.assertNotIn("ACTIVE", text)

    def test_active_marker_names_age_reason_and_how_to_clear(self):
        self._marker("audit remediation\nsecond line is not the reason\n")
        text, _ = render(status.maintenance_block)
        self.assertIn("ACTIVE for", text)
        self.assertIn("min", text)
        self.assertIn("reason: audit remediation", text)
        self.assertNotIn("second line", text)
        self.assertIn("clear with: rm .ztt-maintenance", text)

    def test_old_marker_is_reported_in_hours(self):
        marker = self._marker("left behind\n")
        old = time.time() - 3 * 3600
        os.utime(marker, (old, old))
        text, _ = render(status.maintenance_block)
        self.assertIn("3.0 h", text)

    def test_a_long_reason_is_truncated(self):
        self._marker("x" * 200)
        text, _ = render(status.maintenance_block)
        self.assertIn("reason: " + "x" * 120, text)
        self.assertNotIn("x" * 121, text)

    def test_a_marker_without_a_note_still_reports_its_age(self):
        self._marker("")
        text, _ = render(status.maintenance_block)
        self.assertIn("ACTIVE for", text)
        self.assertNotIn("reason:", text)
        self.assertIn("clear with", text)

    def test_unreadable_marker_is_still_reported_active(self):
        (self.root / ".ztt-maintenance").mkdir()  # exists(), but read_text fails
        text, _ = render(status.maintenance_block)
        self.assertIn("ACTIVE (unreadable)", text)
        self.assertIn("scheduled runs refuse", text)


class TasksBlockTests(TreeCase):
    def setUp(self):
        super().setUp()
        # These exercise the Windows branch on every runner: the real check is
        # `sys.platform != "win32"`, so a Linux CI would otherwise return early
        # and every assertion below would fail for the wrong reason.
        patcher = mock.patch.object(status.sys, "platform", "win32")
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_non_windows_skips(self):
        with mock.patch.object(status.sys, "platform", "linux"):
            text, _ = render(status.tasks_block)
        self.assertIn("skipped (not Windows)", text)

    def test_registered_fields_are_kept_and_a_missing_task_is_named(self):
        registered = (
            "TaskName: \\HermesMT5Funnel\n"
            "Status: Ready\n"
            "Last Run Time: 2026-12-07 09:00:00\n"
            "Next Run Time: 2026-12-07 09:15:00\n"
            "Last Result: 0\n"
            "Author: desk\n"
            "no colon here\n")
        missing = "ERROR: The system cannot find the file specified."
        run = mock.Mock(side_effect=[SimpleNamespace(stdout=registered),
                                     SimpleNamespace(stdout=missing)])
        with mock.patch.object(status.subprocess, "run", run):
            text, _ = render(status.tasks_block)
        self.assertIn("HermesMT5Funnel: Status=Ready", text)
        self.assertIn("Next Run Time=2026-12-07 09:15:00", text)
        self.assertIn("Last Result=0", text)
        self.assertNotIn("Author", text)
        self.assertIn("HermesMT5Rebuild: NOT REGISTERED", text)

    def test_empty_output_is_not_registered_too(self):
        with mock.patch.object(status.subprocess, "run",
                               return_value=SimpleNamespace(stdout="  \n")):
            text, _ = render(status.tasks_block)
        self.assertEqual(text.count("NOT REGISTERED"), 2)

    def test_query_failure_names_the_exception(self):
        with mock.patch.object(status.subprocess, "run",
                               side_effect=subprocess.TimeoutExpired("schtasks", 20)):
            text, _ = render(status.tasks_block)
        self.assertEqual(text.count("query failed (TimeoutExpired)"), 2)


class HistoryBlockTests(TreeCase):
    def test_missing_log_is_absent_not_empty(self):
        text, _ = render(status.history_block)
        self.assertIn("no funnel_history.log yet", text)
        self.assertNotIn("log is empty", text)

    def test_empty_log_says_empty(self):
        (self.root / "funnel_history.log").write_text("\n \n", encoding="utf-8")
        text, _ = render(status.history_block)
        self.assertIn("log is empty", text)

    def test_only_the_last_ten_lines_and_a_bounded_width(self):
        lines = [f"run-{i:02d}" for i in range(12)]
        lines[-1] = "L" * 200
        (self.root / "funnel_history.log").write_text(
            "\n".join(lines), encoding="utf-8")
        text, _ = render(status.history_block)
        self.assertNotIn("run-00", text)
        self.assertNotIn("run-01", text)
        self.assertIn("run-02", text)
        printed = [ln.strip() for ln in text.splitlines() if ln.strip().startswith("L")][0]
        self.assertEqual(len(printed), 160)


class TrialsBlockTests(TreeCase):
    @staticmethod
    def _modules(**overrides):
        modules = {
            "timemachine_mt5": fake_module(
                "timemachine_mt5", bonferroni_z=lambda n: 3.5),
            "trials_total": fake_module(
                "trials_total", total=lambda: (2205, 95),
                verify=mock.Mock(return_value=("ok", "12 signed rows, chain intact"))),
            "research_ledger": fake_module(
                "research_ledger",
                summary=lambda: {"records": 3, "promoted": 1, "failed": 1,
                                 "policy_version": 1, "chain": "ok",
                                 "detail": "3 rows"}),
        }
        modules.update(overrides)
        return modules

    def _run(self, modules):
        with mock.patch.dict(sys.modules, modules):
            return render(status.trials_block)[0]

    def test_counts_the_bar_and_the_research_ledger(self):
        modules = self._modules()
        text = self._run(modules)
        self.assertIn("total 2300  (legacy 2205 + logged 95)", text)
        self.assertIn("z bar at this count: 3.50", text)
        self.assertIn("-> botlab --trials 2300", text)
        self.assertIn("research runs 3  promoted 1  failed 1  policy v1", text)
        self.assertIn("research chain: ok", text)
        self.assertIn("chain: ok", text)
        # A read-only diagnostic must never seed the anchor.
        modules["trials_total"].verify.assert_called_once_with(bootstrap=False)

    def test_a_broken_truncated_or_rolled_back_ledger_is_loud(self):
        for state in ("broken", "truncated", "rollback"):
            with self.subTest(state=state):
                verify = mock.Mock(return_value=(state, "the ledger was edited"))
                text = self._run(self._modules(**{
                    "trials_total": fake_module(
                        "trials_total", total=lambda: (2205, 95), verify=verify)}))
                self.assertIn("!! LEDGER TAMPERED — the ledger was edited", text)

    def test_an_unverifiable_chain_is_reported_by_its_state(self):
        verify = mock.Mock(return_value=("unsigned", "no key to verify them"))
        text = self._run(self._modules(**{
            "trials_total": fake_module(
                "trials_total", total=lambda: (2205, 95), verify=verify)}))
        self.assertIn("chain: unsigned — no key to verify them", text)
        self.assertNotIn("TAMPERED", text)

    def test_research_ledger_failure_does_not_hide_the_trial_count(self):
        text = self._run(self._modules(**{
            "research_ledger": fake_module(
                "research_ledger",
                summary=mock.Mock(side_effect=ValueError("no research log")))}))
        self.assertIn("research ledger unavailable: no research log", text)
        self.assertIn("total 2300", text)

    def test_unverifiable_trial_count_is_unavailable(self):
        text = self._run(self._modules(**{
            "trials_total": fake_module(
                "trials_total",
                total=mock.Mock(side_effect=ValueError(
                    "ledger contains an unverifiable trial count")),
                verify=mock.Mock())}))
        self.assertIn(
            "unavailable: ledger contains an unverifiable trial count", text)

    def test_a_missing_trials_module_is_unavailable_not_zero(self):
        text = self._run({
            "timemachine_mt5": fake_module(
                "timemachine_mt5", bonferroni_z=lambda n: 3.5),
            "trials_total": None,
        })
        self.assertIn("unavailable", text)
        self.assertIn("trials_total", text)
        self.assertNotIn("total 0", text)


class UniverseBlockTests(TreeCase):
    def test_missing_universe_names_the_rebuild_command(self):
        text, _ = render(status.universe_block)
        self.assertIn(
            "liquid_universe.json missing - run: python run_funnel.py --rebuild", text)

    def test_dict_form_counts_every_name_and_prints_ten_per_row(self):
        symbols = ["EURUSD", {"symbol": "XAUUSD"}, {"unexpected": True}]
        symbols += [f"S{i}" for i in range(9)]
        (self.root / "liquid_universe.json").write_text(
            json.dumps({"generated_utc": "2026-12-04T10:41:00Z",
                        "symbols": symbols}), encoding="utf-8")
        text, _ = render(status.universe_block)
        self.assertIn("12 symbols, generated 2026-12-04T10:41:00Z", text)
        self.assertIn("?", text)
        lines = text.splitlines()
        start = next(i for i, ln in enumerate(lines) if "symbols, generated" in ln) + 1
        body = lines[start:]
        self.assertEqual(len(body), 2)
        self.assertEqual(len(body[0].split()), 10)
        self.assertEqual(len(body[1].split()), 2)

    def test_empty_universe_is_zero_not_absent(self):
        (self.root / "liquid_universe.json").write_text(
            json.dumps({"symbols": []}), encoding="utf-8")
        text, _ = render(status.universe_block)
        self.assertIn("0 symbols", text)
        self.assertNotIn("missing", text)

    def test_list_form_is_accepted_without_a_stamp(self):
        (self.root / "liquid_universe.json").write_text(
            json.dumps(["EURUSD", "XAUUSD"]), encoding="utf-8")
        text, _ = render(status.universe_block)
        self.assertIn("2 symbols, generated ?", text)
        self.assertIn("EURUSD", text)
        self.assertIn("XAUUSD", text)


class VerdictBlockTests(TreeCase):
    def _results(self, doc):
        (self.root / "tier3_results.json").write_text(
            json.dumps(doc), encoding="utf-8")

    def test_missing_results_is_absent_not_stand_down(self):
        text, _ = render(status.verdict_block)
        self.assertIn("no results yet", text)
        self.assertNotIn("STAND_DOWN", text)

    def test_stand_down_is_reported_with_its_counts(self):
        self._results({"generated_utc": "2026-12-07T09:00:00Z", "stood_down": True,
                       "survivors": [], "results": [], "trials_declared": 500,
                       "z_crit_corrected": 4.53})
        text, _ = render(status.verdict_block)
        self.assertIn(
            "2026-12-07T09:00:00Z  STAND_DOWN  (0 tested, 500 trials, z bar 4.53)",
            text)
        self.assertNotIn("WINNER", text)

    def test_a_winner_lists_its_survivors(self):
        self._results({"generated_utc": "2026-12-07T09:00:00Z", "stood_down": False,
                       "survivors": ["EURUSD", "XAUUSD"], "results": [{}, {}],
                       "trials_declared": 502, "z_crit_corrected": 4.53})
        text, _ = render(status.verdict_block)
        self.assertIn("WINNER EURUSD,XAUUSD", text)
        self.assertIn("(2 tested, 502 trials, z bar 4.53)", text)


class DashboardBlockTests(TreeCase):
    def _beat(self, doc):
        (self.root / "dashboard_heartbeat.json").write_text(
            json.dumps(doc), encoding="utf-8")

    @staticmethod
    def _stamp(delta):
        return (datetime.now(timezone.utc) - delta).strftime("%Y-%m-%dT%H:%M:%SZ")

    def test_missing_heartbeat_says_absent(self):
        text, _ = render(status.dashboard_block)
        self.assertIn("no heartbeat yet", text)

    def test_a_fresh_heartbeat_is_live(self):
        self._beat({"ts": self._stamp(timedelta(seconds=5)), "pid": 4321,
                    "clients": 2})
        text, _ = render(status.dashboard_block)
        self.assertIn("live", text)
        self.assertIn("pid 4321", text)
        self.assertIn("2 client(s)", text)

    def test_a_stale_heartbeat_is_silent_in_minutes_and_zero_clients(self):
        self._beat({"ts": self._stamp(timedelta(minutes=65)), "pid": 1})
        text, _ = render(status.dashboard_block)
        self.assertIn("SILENT for 65 min", text)
        self.assertIn("0 client(s)", text)

    def test_malformed_heartbeat_is_unreadable(self):
        (self.root / "dashboard_heartbeat.json").write_text(
            "{not json", encoding="utf-8")
        text, _ = render(status.dashboard_block)
        self.assertIn("heartbeat unreadable", text)

    def test_heartbeat_without_a_timestamp_is_unreadable(self):
        self._beat({"pid": 1})
        text, _ = render(status.dashboard_block)
        self.assertIn("heartbeat unreadable", text)


class MainTests(TreeCase):
    def test_main_renders_every_file_backed_section_and_returns_zero(self):
        with mock.patch.object(status, "terminal_block"), \
             mock.patch.object(status, "tasks_block"), \
             mock.patch.object(status, "trials_block"), \
             mock.patch.dict(os.environ, {"APPDATA": str(self.root / "appdata")}):
            text, code = render(status.main)
        self.assertEqual(code, 0)
        for title in ("configuration in force", "last 10 funnel runs",
                      "liquid universe (top 50)", "newest verdict", "dashboard"):
            self.assertIn(f"=== {title} ===", text)
        self.assertIn("maintenance   : none", text)


if __name__ == "__main__":
    unittest.main()
