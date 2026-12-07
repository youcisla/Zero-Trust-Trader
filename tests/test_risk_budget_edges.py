"""Edge branches of the account-level risk budget, extending test_risk_budget.

The core suite covers the happy arithmetic. This file covers what happens when
a broker fact is missing, malformed or zero, the fail-closed paths of
``assess``, the ``_load`` boundary (with a synthetic marketdata module, never a
terminal), and every exit code of ``main`` for ``--check`` and ``--json``.

Fixtures are imported from ``test_risk_budget`` rather than copied.
"""

from __future__ import annotations

import contextlib
import io
import json
import pathlib
import runpy
import sys
import unittest
from types import SimpleNamespace as NS
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import risk_budget as rb  # noqa: E402
import test_risk_budget as base  # noqa: E402

INFO = base.INFO
pos = base.pos
account = base.account


def fake_marketdata(positions=(), account_info=None, error=(10004, "no ipc")):
    """A stand-in for ``marketdata`` that never touches a terminal."""
    calls = []

    def symbol_info(symbol):
        calls.append(symbol)
        return NS(
            trade_tick_value=1.0,
            trade_tick_size=0.0001,
            path=f"Forex\\Majors\\{symbol}",
        )

    md = NS(
        connect=mock.Mock(),
        mt5=NS(
            positions_get=lambda: None if positions is None else list(positions),
            last_error=lambda: error,
            account_info=lambda: account_info,
        ),
        symbol_info=symbol_info,
    )
    return md, calls


class ValuePerLot(unittest.TestCase):
    def test_missing_tick_fields_is_none(self):
        self.assertIsNone(rb._value_per_lot(NS()))

    def test_invalid_tick_fields_is_none(self):
        for value, size in ((None, 0.0001), ("abc", 0.0001), (1.0, "abc"), (1.0, None)):
            with self.subTest(value=value, size=size):
                info = NS(trade_tick_value=value, trade_tick_size=size)
                self.assertIsNone(rb._value_per_lot(info))

    def test_nonpositive_tick_fields_is_none(self):
        for value, size in ((0.0, 0.0001), (-1.0, 0.0001), (1.0, 0.0), (1.0, -0.0001)):
            with self.subTest(value=value, size=size):
                info = NS(trade_tick_value=value, trade_tick_size=size)
                self.assertIsNone(rb._value_per_lot(info))

    def test_value_is_per_price_unit(self):
        info = NS(trade_tick_value=2.5, trade_tick_size=0.5)
        self.assertAlmostEqual(rb._value_per_lot(info), 5.0)


class PositionRiskEdges(unittest.TestCase):
    def test_no_symbol_info_leaves_risk_unknown(self):
        row = rb.position_risk(pos(), None, "EUR")
        self.assertIsNone(row["risk"])
        self.assertIsNone(row["floating_R"])
        self.assertEqual(row["class"], "UNKNOWN")

    def test_short_side_is_named(self):
        self.assertEqual(rb.position_risk(pos(side=1), INFO, "EUR")["side"], "short")

    def test_floating_r_is_unknown_when_there_is_no_risk(self):
        row = rb.position_risk(pos(sl=0.0, profit=2.5), INFO, "EUR")
        self.assertEqual(row["floating"], 2.5)
        self.assertIsNone(row["floating_R"])

    def test_class_takes_the_first_segment_of_either_separator(self):
        info = NS(trade_tick_value=1.0, trade_tick_size=0.01, path="Crypto/BTCUSD")
        self.assertEqual(rb.position_risk(pos(), info, "USD")["class"], "Crypto")

    def test_empty_path_is_unknown_class(self):
        info = NS(trade_tick_value=1.0, trade_tick_size=0.01, path="")
        self.assertEqual(rb.position_risk(pos(), info, "USD")["class"], "UNKNOWN")

    def test_missing_profit_reads_as_zero(self):
        p = pos()
        del p.profit
        self.assertEqual(rb.position_risk(p, INFO, "EUR")["floating"], 0.0)

    def test_none_stop_is_reported_as_none(self):
        self.assertIsNone(rb.position_risk(pos(sl=None), INFO, "EUR")["stop"])


class TheBookEdges(unittest.TestCase):
    def test_equity_unavailable_is_unknown(self):
        for bad in (NS(margin_level=1.0), NS(equity=None), NS(equity="n/a")):
            with self.subTest(account=bad):
                self.assertEqual(rb.assess([], {}, bad)["state"], "unknown")

    def test_nan_equity_is_unknown_not_within_budget(self):
        # NaN used to fail `equity <= 0` (NaN compares False), so every
        # percentage check silently passed and the book read sound.
        doc = rb.assess([pos()], {"EURUSD": INFO}, account(equity=float("nan")))
        self.assertEqual(doc["state"], "unknown")

    def test_nan_margin_level_is_unknown_not_within_budget(self):
        doc = rb.assess([pos()], {"EURUSD": INFO}, account(margin_level=float("nan")))
        self.assertIn("margin level unknown", doc["breaches"])

    def test_nan_free_margin_is_null_not_an_invalid_json_number(self):
        doc = rb.assess([pos()], {"EURUSD": INFO}, account(margin_free=float("nan")))
        self.assertIsNone(doc["margin_free"])
        json.dumps(doc, allow_nan=False)  # would raise on a NaN

    def test_unknown_symbol_info_is_a_breach(self):
        doc = rb.assess([pos()], {}, account())
        self.assertFalse(doc["within_budget"])
        self.assertIn("risk unknown for EURUSD", doc["breaches"])

    def test_missing_or_zero_margin_level_with_positions_is_a_breach(self):
        for level in (None, 0):
            with self.subTest(level=level):
                doc = rb.assess([pos()], {"EURUSD": INFO}, account(margin_level=level))
                self.assertIn("margin level unknown", doc["breaches"])

    def test_margin_level_below_the_limit_with_positions_is_a_breach(self):
        doc = rb.assess([pos()], {"EURUSD": INFO}, account(margin_level=120.0))
        self.assertIn("margin level 120 < 300", doc["breaches"])

    def test_margin_level_at_the_limit_is_not_a_breach(self):
        doc = rb.assess([], {}, account(margin_level=rb.LIMITS["min_margin_level"]))
        self.assertTrue(doc["within_budget"], doc["breaches"])

    def test_flat_book_without_margin_level_is_within_budget(self):
        doc = rb.assess([], {}, account(margin_level=None))
        self.assertTrue(doc["within_budget"], doc["breaches"])

    def test_missing_margin_free_reads_as_zero(self):
        doc = rb.assess([], {}, account(margin_free=None))
        self.assertEqual(doc["margin_free"], 0.0)

    def test_custom_limits_override_one_key_and_keep_the_others(self):
        doc = rb.assess(
            [pos()], {"EURUSD": INFO}, account(), {"max_open_risk_pct": 0.01}
        )
        self.assertTrue(any(b.startswith("open risk") for b in doc["breaches"]))
        self.assertEqual(
            doc["limits"]["gap_stress_multiple"], rb.LIMITS["gap_stress_multiple"]
        )

    def test_gap_stress_follows_the_configured_multiple(self):
        doc = rb.assess(
            [pos()], {"EURUSD": INFO}, account(), {"gap_stress_multiple": 10.0}
        )
        self.assertAlmostEqual(doc["gap_stress"], doc["open_risk"] * 10.0, places=6)


class LoadEdges(unittest.TestCase):
    def test_positions_get_failure_is_raised(self):
        md, _ = fake_marketdata(positions=None)
        with mock.patch.dict(sys.modules, {"marketdata": md}):
            with self.assertRaises(RuntimeError) as raised:
                rb._load()
        self.assertIn("positions_get failed", str(raised.exception))

    def test_symbol_info_is_fetched_once_per_symbol(self):
        acct = account()
        rows = [pos(1, "EURUSD"), pos(2, "EURUSD"), pos(3, "AAPL")]
        md, calls = fake_marketdata(positions=rows, account_info=acct)
        with mock.patch.dict(sys.modules, {"marketdata": md}):
            positions, infos, loaded = rb._load()
        self.assertEqual(calls, ["EURUSD", "AAPL"])
        self.assertEqual(set(infos), {"EURUSD", "AAPL"})
        self.assertEqual(len(positions), 3)
        self.assertIs(loaded, acct)
        md.connect.assert_called_once()

    def test_empty_book_yields_empty_infos(self):
        md, calls = fake_marketdata(positions=(), account_info=account())
        with mock.patch.dict(sys.modules, {"marketdata": md}):
            positions, infos, _ = rb._load()
        self.assertEqual((list(positions), infos, calls), ([], {}, []))


class ExitCodeEdges(unittest.TestCase):
    def _run(self, argv, loaded):
        out = io.StringIO()
        with (
            mock.patch.object(rb, "_load", return_value=loaded),
            contextlib.redirect_stdout(out),
        ):
            rc = rb.main(argv)
        return rc, out.getvalue()

    def test_json_document_exits_0(self):
        rc, out = self._run(["--json"], ([pos()], {"EURUSD": INFO}, account()))
        self.assertEqual(rc, 0)
        doc = json.loads(out)
        self.assertEqual(doc["state"], "ok")
        self.assertTrue(doc["within_budget"])

    def test_json_unknown_without_check_exits_0(self):
        out = io.StringIO()
        with (
            mock.patch.object(rb, "_load", side_effect=RuntimeError("no terminal")),
            contextlib.redirect_stdout(out),
        ):
            rc = rb.main(["--json"])
        self.assertEqual(rc, 0)
        self.assertEqual(json.loads(out.getvalue())["state"], "unknown")

    def test_json_check_exits_2_when_the_book_is_unreadable(self):
        out = io.StringIO()
        with (
            mock.patch.object(rb, "_load", side_effect=RuntimeError("no terminal")),
            contextlib.redirect_stdout(out),
        ):
            rc = rb.main(["--json", "--check"])
        self.assertEqual(rc, 2)
        self.assertEqual(json.loads(out.getvalue())["state"], "unknown")

    def test_check_with_unknown_account_exits_1(self):
        rc, _ = self._run(["--check"], ([], {}, None))
        self.assertEqual(rc, 1)

    def test_json_breach_with_check_exits_1(self):
        rc, out = self._run(
            ["--json", "--check"], ([pos(sl=0.0)], {"EURUSD": INFO}, account())
        )
        self.assertEqual(rc, 1)
        self.assertFalse(json.loads(out)["within_budget"])

    def test_plain_unknown_account_prints_unknown_and_exits_0(self):
        rc, out = self._run([], ([], {}, None))
        self.assertEqual(rc, 0)
        self.assertIn("risk budget: UNKNOWN", out)

    def test_custom_margin_limit_reaches_assess(self):
        rc, _ = self._run(
            ["--check", "--min-margin-level", "50"],
            ([pos()], {"EURUSD": INFO}, account(margin_level=120.0)),
        )
        self.assertEqual(rc, 0)


class EntryPoint(unittest.TestCase):
    def test_running_the_module_exits_with_main_status(self):
        md, _ = fake_marketdata(positions=(), account_info=account())
        out = io.StringIO()
        with (
            mock.patch.dict(sys.modules, {"marketdata": md}),
            mock.patch.object(sys, "argv", ["risk_budget.py", "--json"]),
            contextlib.redirect_stdout(out),
        ):
            with self.assertRaises(SystemExit) as raised:
                runpy.run_module("risk_budget", run_name="__main__")
        self.assertEqual(raised.exception.code, 0)
        self.assertEqual(json.loads(out.getvalue())["state"], "ok")


if __name__ == "__main__":
    unittest.main()
