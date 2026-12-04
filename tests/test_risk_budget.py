"""The book-level budget: stop risk, class heat, margin, and refusal on unknown.

A limit checked against an unknown book is not a limit, so a missing stop or a
missing account must read as a breach, never as "within budget".
"""
from __future__ import annotations

import pathlib
import sys
import unittest
from types import SimpleNamespace as NS
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import risk_budget as rb  # noqa: E402

INFO = NS(trade_tick_value=1.0, trade_tick_size=0.0001, path="Forex\\Majors\\EURUSD")
INFO_SHARES = NS(trade_tick_value=1.0, trade_tick_size=0.01, path="Shares\\US\\AAPL")


def pos(ticket=1, symbol="EURUSD", side=0, volume=0.01, entry=1.1000, sl=1.0990,
        profit=0.0):
    return NS(ticket=ticket, symbol=symbol, type=side, volume=volume,
              price_open=entry, sl=sl, tp=0.0, profit=profit)


def account(equity=200.0, margin_level=1000.0, margin_free=150.0, currency="EUR"):
    return NS(equity=equity, margin_level=margin_level, margin_free=margin_free,
              currency=currency, balance=equity)


class PositionRisk(unittest.TestCase):
    def test_stop_risk_uses_broker_facts(self):
        row = rb.position_risk(pos(), INFO, "EUR")
        # 0.001 price units * (1.0/0.0001) per lots * 0.01 lots
        self.assertAlmostEqual(row["risk"], 0.1, places=6)
        self.assertEqual((row["side"], row["class"]), ("long", "Forex"))

    def test_floating_r_is_relative_to_stop_risk(self):
        row = rb.position_risk(pos(profit=0.05), INFO, "EUR")
        self.assertAlmostEqual(row["floating_R"], 0.5, places=3)

    def test_a_missing_stop_is_unknown_not_zero(self):
        self.assertIsNone(rb.position_risk(pos(sl=0.0), INFO, "EUR")["risk"])


class TheBook(unittest.TestCase):
    def test_heat_groups_by_class(self):
        doc = rb.assess([pos(1), pos(2, symbol="AAPL", entry=100.0, sl=99.0)],
                        {"EURUSD": INFO, "AAPL": INFO_SHARES}, account())
        self.assertEqual(set(doc["class_heat"]), {"Forex", "Shares"})
        # 1.0 price unit * (1.0/0.01) per lot * 0.01 lots
        self.assertAlmostEqual(doc["class_heat"]["Shares"], 1.0, places=6)
        self.assertAlmostEqual(doc["open_risk"], 1.1, places=6)

    def test_a_stopless_position_is_a_breach(self):
        doc = rb.assess([pos(sl=0.0)], {"EURUSD": INFO}, account())
        self.assertFalse(doc["within_budget"])
        self.assertTrue(any("risk unknown" in b for b in doc["breaches"]))

    def test_correlated_heat_over_the_class_limit_is_a_breach(self):
        rows = [pos(i) for i in range(5)]
        doc = rb.assess(rows, {"EURUSD": INFO}, account(equity=10.0))
        self.assertFalse(doc["within_budget"])
        self.assertTrue(any("Forex heat" in b for b in doc["breaches"]))

    def test_a_low_margin_level_is_a_breach(self):
        doc = rb.assess([], {}, account(margin_level=120.0))
        self.assertFalse(doc["within_budget"])
        self.assertTrue(any("margin level" in b for b in doc["breaches"]))

    def test_no_account_is_unknown(self):
        self.assertEqual(rb.assess([], {}, None)["state"], "unknown")

    def test_zero_equity_is_unknown_not_a_skipped_limit(self):
        for equity in (0.0, -5.0):
            with self.subTest(equity=equity):
                doc = rb.assess([pos()], {"EURUSD": INFO}, account(equity=equity))
                self.assertEqual(doc["state"], "unknown")

    def test_a_flat_book_with_zero_margin_level_is_within_budget(self):
        doc = rb.assess([], {}, account(margin_level=0))
        self.assertTrue(doc["within_budget"], doc["breaches"])

    def test_a_none_stop_is_unknown_not_a_crash(self):
        p = pos()
        p.sl = None
        self.assertIsNone(rb.position_risk(p, INFO, "EUR")["risk"])

    def test_gap_stress_is_a_multiple_of_open_risk(self):
        doc = rb.assess([pos()], {"EURUSD": INFO}, account())
        self.assertAlmostEqual(doc["gap_stress"], doc["open_risk"] * 3.0, places=6)


class ExitCodes(unittest.TestCase):
    def test_check_exits_2_when_the_book_is_unknown(self):
        with mock.patch.object(rb, "_load", side_effect=RuntimeError("no terminal")):
            self.assertEqual(rb.main(["--check"]), 2)

    def test_check_exits_1_on_a_breach(self):
        with mock.patch.object(rb, "_load",
                               return_value=([pos(sl=0.0)], {"EURUSD": INFO}, account())):
            self.assertEqual(rb.main(["--check"]), 1)

    def test_check_exits_0_on_a_sound_book(self):
        with mock.patch.object(rb, "_load",
                               return_value=([pos()], {"EURUSD": INFO}, account())):
            self.assertEqual(rb.main(["--check"]), 0)


if __name__ == "__main__":
    unittest.main()
