"""The demo pilot: strategy, demo-only gate, caps, one fake end-to-end cycle.

Every bridge here is a FakeBridge. The MT5 terminal on this host is LIVE, so
nothing in this file may ever reach it - no Rpc is constructed, and the
MetaTrader5 stub only exists so marketdata imports off-terminal.
"""

from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import demo_pilot as dp  # noqa: E402

NOW = datetime(2026, 12, 7, 10, 0, tzinfo=timezone.utc)  # a Monday


class FakeBridge:
    """Handlers keyed by tool name; every call is recorded, nothing leaves."""

    def __init__(self, handlers=None):
        self.handlers = dict(handlers or {})
        self.calls: list[tuple[str, dict]] = []
        self.closed = False

    def call(self, tool, args):
        self.calls.append((tool, dict(args)))
        try:
            handler = self.handlers[tool]
        except KeyError:
            raise RuntimeError(f"unexpected bridge tool {tool}") from None
        return handler(args) if callable(handler) else handler

    def close(self):
        self.closed = True

    def tools(self):
        return [tool for tool, _ in self.calls]


def bars(closes) -> dict:
    c = np.asarray(closes, dtype=float)
    return {"h": c + 0.001, "l": c - 0.001, "c": c}


def rate_rows(closes, *, end: datetime) -> list[dict]:
    """Bridge shape: newest bar first, M15 times, last bar opens at `end`."""
    rows = []
    for i, close in enumerate(closes):
        t = end - timedelta(minutes=15 * (len(closes) - 1 - i))
        rows.append({"time": t.isoformat(), "open": close, "high": close + 0.001,
                     "low": close - 0.001, "close": close, "tick_volume": 1})
    return list(reversed(rows))


UP = np.linspace(1.0, 2.0, 260)
DOWN = np.linspace(2.0, 1.0, 260)
RATES = rate_rows(UP, end=NOW - timedelta(minutes=15))


class TestStrategy(unittest.TestCase):
    def test_long_breakout_in_uptrend(self):
        self.assertEqual(dp.signal(bars(UP)), "long")

    def test_short_breakdown_in_downtrend(self):
        self.assertEqual(dp.signal(bars(DOWN)), "short")

    def test_none_without_a_breakout(self):
        self.assertIsNone(dp.signal(bars(np.full(260, 1.5))))

    def test_none_when_the_breakout_fights_the_trend_gate(self):
        # A pop above the 20-bar high while EMA50 is still below EMA200.
        closes = np.concatenate([np.linspace(2.0, 1.2, 220), [1.3]])
        self.assertIsNone(dp.signal(bars(closes)))

    def test_atr14_is_positive_and_refuses_short_series(self):
        self.assertGreater(dp.atr14(bars(UP)), 0)
        self.assertIsNone(dp.atr14(bars(UP[:10])))


class TestBarsFromRates(unittest.TestCase):
    def test_forming_bar_is_dropped_and_order_is_oldest_first(self):
        rows = rate_rows(UP[:211], end=NOW)  # newest bar is still forming
        out = dp.bars_from_rates(rows, now=NOW)
        self.assertIsNotNone(out)
        self.assertEqual(len(out["c"]), 210)
        self.assertTrue((np.diff(out["t"]) > 0).all())

    def test_bridge_error_envelope_is_not_bars(self):
        self.assertIsNone(dp.bars_from_rates({"error": {"code": "X"}}, now=NOW))
        self.assertIsNone(dp.bars_from_rates([], now=NOW))


class TestDemoOnly(unittest.TestCase):
    def test_live_looking_server_is_refused(self):
        fake = FakeBridge({"get_account_info": {"server": "Pepperstone-Live",
                                                "trade_allowed": True}})
        ok, why = dp.preflight(fake)
        self.assertFalse(ok)
        self.assertIn("DEMO", why)

    def test_main_exits_2_before_any_order_on_a_live_server(self):
        fake = FakeBridge({"get_account_info": {"server": "Pepperstone-Live"}})
        with mock.patch.object(dp, "Rpc", lambda *a, **k: fake), \
             mock.patch.object(sys, "argv", ["demo_pilot.py", "--once"]):
            rc = dp.main()
        self.assertEqual(rc, 2)
        self.assertEqual(fake.tools(), ["get_account_info"])
        self.assertTrue(fake.closed)

    def test_demo_connected_terminal_passes_without_an_autotrading_flag(self):
        fake = FakeBridge({
            "get_account_info": {"server": "PepperstoneUK-Demo",
                                 "trade_allowed": True},
            "get_terminal_info": {"connected": True},
        })
        ok, server = dp.preflight(fake)
        self.assertTrue(ok, server)
        self.assertEqual(server, "PepperstoneUK-Demo")

    def test_disconnected_terminal_is_refused(self):
        fake = FakeBridge({
            "get_account_info": {"server": "PepperstoneUK-Demo"},
            "get_terminal_info": {"connected": False},
        })
        ok, why = dp.preflight(fake)
        self.assertFalse(ok)
        self.assertIn("connected", why)

    def test_autotrading_flag_is_honoured_when_the_bridge_exposes_it(self):
        fake = FakeBridge({
            "get_account_info": {"server": "PepperstoneUK-Demo"},
            "get_terminal_info": {"connected": True, "trade_allowed": False},
        })
        ok, why = dp.preflight(fake)
        self.assertFalse(ok)
        self.assertIn("trade_allowed", why)


class TestCaps(unittest.TestCase):
    DAY = NOW.date()

    def placed(self):
        return dp.make_row("placed", now=NOW, symbol="EURUSD", side="long",
                           entry=1.1, stop=1.09, reason="x")

    def closed(self, r):
        return dp.make_row("closed", now=NOW, symbol="EURUSD", side="long",
                           entry=1.1, stop=1.09, exit=1.1, r=r, reason="x")

    def test_open_position_cap(self):
        why = dp.entries_allowed([], 2, dp.Caps(), self.DAY)
        self.assertIn("open-position cap", why)

    def test_daily_new_trade_cap(self):
        rows = [self.placed() for _ in range(3)]
        why = dp.entries_allowed(rows, 0, dp.Caps(), self.DAY)
        self.assertIn("new-trade cap", why)

    def test_daily_loss_cap(self):
        rows = [self.closed(-1.5), self.closed(-1.5)]
        why = dp.entries_allowed(rows, 0, dp.Caps(), self.DAY)
        self.assertIn("daily loss stop", why)
        self.assertIn("-3.00R", why)

    def test_daily_closed_trade_cap(self):
        rows = [self.closed(0.1) for _ in range(5)]
        why = dp.entries_allowed(rows, 0, dp.Caps(), self.DAY)
        self.assertIn("closed-trade stop", why)

    def test_yesterdays_rows_do_not_count(self):
        old = dp.make_row("closed", now=NOW - timedelta(days=1), side="long",
                          entry=1.1, stop=1.09, exit=1.0, r=-9.0, reason="x")
        self.assertIsNone(dp.entries_allowed([old], 0, dp.Caps(), self.DAY))

    def test_unreadable_closed_row_refuses(self):
        rows = [self.closed(None)]
        why = dp.entries_allowed(rows, 0, dp.Caps(), self.DAY)
        self.assertIn("unreadable", why)

    def test_hard_ceiling_survives_a_huge_config_and_no_caps(self):
        self.assertEqual(dp.Caps(max_open=99).open_limit(), dp.HARD_MAX_OPEN)
        no_caps = dp.Caps(max_open=dp.HARD_MAX_OPEN, max_trades_per_day=None,
                          daily_loss_r=None, daily_closed=None)
        self.assertEqual(no_caps.open_limit(), dp.HARD_MAX_OPEN)
        rows = [self.closed(-100.0) for _ in range(9)] + [self.placed()] * 9
        self.assertIsNone(dp.entries_allowed(rows, dp.HARD_MAX_OPEN - 1, no_caps, self.DAY))
        self.assertIn("open-position cap",
                      dp.entries_allowed(rows, dp.HARD_MAX_OPEN, no_caps, self.DAY))


class TestLogRow(unittest.TestCase):
    def test_row_shape_round_trip_and_no_account_fields(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "demo_pilot.jsonl"
            row = dp.make_row("placed", now=NOW, ticket=7, symbol="EURUSD",
                              side="long", entry=1.1, stop=1.09,
                              reason="market entry")
            dp.write_row(row, path)
            [back] = dp.read_rows(path)
        self.assertEqual(set(back), set(dp.FIELDS))
        self.assertEqual(back, row)
        self.assertEqual(back["ts"], "2026-12-07T10:00:00+00:00")
        self.assertIn(back["event"], dp.EVENTS)
        for forbidden in ("login", "server", "account", "balance"):
            self.assertNotIn(forbidden, back)
        json.dumps(back)  # always serialisable

    def test_an_unknown_event_is_a_programming_error(self):
        with self.assertRaises(ValueError):
            dp.make_row("bought", now=NOW, reason="x")

    def test_r_arithmetic_matches_run_funnel_daily_stop(self):
        # The same numbers tests/test_daily_cap.py feeds daily_stop.
        self.assertEqual(dp.r_multiple("long", 100, 70, 90), -3.0)
        self.assertEqual(dp.r_multiple("short", 100, 130, 110), -3.0)
        self.assertEqual(dp.r_multiple("short", 100, 90, 110), 1.0)
        self.assertIsNone(dp.r_multiple("long", 100, 90, 100))
        self.assertIsNone(dp.r_multiple("flat", 100, 90, 90))


class TestDryRun(unittest.TestCase):
    def test_dry_run_plans_and_never_calls_place_order(self):
        fake = FakeBridge({
            "get_positions": [],
            "get_rates": RATES,
            "get_quote": {"symbol": "EURUSD", "bid": "1.0999", "ask": "1.1001"},
            # no place_order handler: calling it would raise and fail the test
        })
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "demo_pilot.jsonl"
            rows = dp.run_cycle(fake, symbols=["EURUSD"], caps=dp.Caps(),
                                cfg=dp.pm.Cfg(), volume="0.01", dry_run=True,
                                now=NOW, path=path)
        self.assertNotIn("place_order", fake.tools())
        self.assertEqual([r["event"] for r in rows], ["plan"])
        plan = rows[0]
        self.assertEqual(plan["symbol"], "EURUSD")
        self.assertEqual(plan["side"], "long")
        self.assertIsNone(plan["ticket"])
        self.assertGreater(plan["entry"], plan["stop"])
        self.assertIn("dry-run", plan["reason"])


class TestBlindIsNotFlat(unittest.TestCase):
    def test_an_unreadable_position_list_stops_the_cycle(self):
        # None is not [] - a manager that treats blind as flat stops watching.
        fake = FakeBridge({"get_positions": {"error": {"code": "TERMINAL_NOT_CONNECTED"}}})
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "demo_pilot.jsonl"
            rows = dp.run_cycle(fake, symbols=["EURUSD"], caps=dp.Caps(),
                                cfg=dp.pm.Cfg(), volume="0.01", dry_run=False,
                                now=NOW, path=path)
        self.assertEqual([r["event"] for r in rows], ["skipped"])
        self.assertEqual(fake.tools(), ["get_positions"])


class TestDryRunManagement(unittest.TestCase):
    POS = {"ticket": 55, "symbol": "EURUSD", "type": "buy", "volume": "0.01",
           "price_open": "1.1001", "price_current": "1.12", "sl": "1.09",
           "tp": None, "profit": "0", "time_open": NOW.isoformat()}

    def test_dry_run_at_session_end_closes_nothing(self):
        fake = FakeBridge({"get_positions": [self.POS]})
        with tempfile.TemporaryDirectory() as d:
            rows = dp.run_cycle(fake, symbols=["EURUSD"], caps=dp.Caps(),
                                cfg=dp.pm.Cfg(), volume="0.01", dry_run=True,
                                now=NOW.replace(hour=17, minute=30),
                                path=Path(d) / "demo_pilot.jsonl")
        self.assertNotIn("close_position", fake.tools())
        self.assertEqual(rows[0]["event"], "plan")
        self.assertIn("would close", rows[0]["reason"])

    def test_dry_run_settlement_writes_no_closed_row(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "demo_pilot.jsonl"
            dp.write_row(dp.make_row("placed", now=NOW, ticket=9, symbol="EURUSD",
                                     side="long", entry=1.1, stop=1.09,
                                     reason="x"), path)
            fake = FakeBridge({"get_positions": [],
                               "get_rates": RATES,
                               "get_quote": {"symbol": "EURUSD",
                                             "bid": "1.0999", "ask": "1.1001"}})
            rows = dp.run_cycle(fake, symbols=["EURUSD"], caps=dp.Caps(),
                                cfg=dp.pm.Cfg(), volume="0.01", dry_run=True,
                                now=NOW, path=path)
            ledger = dp.read_rows(path)
        self.assertEqual([r["event"] for r in rows][:1], ["plan"])
        events = [r["event"] for r in ledger]
        self.assertEqual(events[0], "placed")
        self.assertNotIn("closed", events)


class TestMain(unittest.TestCase):
    def test_main_once_dry_run_returns_zero_and_places_nothing(self):
        fake = FakeBridge({
            "get_account_info": {"server": "PepperstoneUK-Demo",
                                 "trade_allowed": True},
            "get_terminal_info": {"connected": True},
            "get_positions": [],
            "get_rates": RATES,
            "get_quote": {"symbol": "EURUSD", "bid": "1.0999", "ask": "1.1001"},
        })
        with tempfile.TemporaryDirectory() as d, \
             mock.patch.object(dp, "Rpc", lambda *a, **k: fake), \
             mock.patch.object(dp, "LOG", Path(d) / "demo_pilot.jsonl"), \
             mock.patch.object(sys, "argv", ["demo_pilot.py", "--once", "--dry-run"]):
            rc = dp.main()
        self.assertEqual(rc, 0)
        self.assertNotIn("place_order", fake.tools())
        self.assertTrue(fake.closed)


class TestOneCycleEndToEnd(unittest.TestCase):
    """place -> manage -> close over three cycles of one fake bridge."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.log = Path(self._tmp.name) / "demo_pilot.jsonl"
        self.positions: list[dict] = []
        self.next_ticket = 1001
        self.quote = {"symbol": "EURUSD", "bid": "1.0999", "ask": "1.1001"}

    def bridge(self) -> FakeBridge:
        def get_positions(args):
            symbol = args.get("symbol")
            return [p for p in self.positions
                    if not symbol or p["symbol"] == symbol]

        def place_order(args):
            ticket = self.next_ticket
            self.next_ticket += 1
            self.positions.append({
                "ticket": ticket, "symbol": args["symbol"],
                "type": "buy" if args["side"] == "buy" else "sell",
                "volume": args["volume"], "price_open": self.quote["ask"],
                "price_current": self.quote["ask"], "sl": args.get("sl"),
                "tp": None, "profit": "0", "time_open": NOW.isoformat(),
            })
            return {"success": True, "ticket": ticket,
                    "price_filled": self.quote["ask"]}

        def modify_order(args):
            for p in self.positions:
                if p["ticket"] == args["ticket"]:
                    p["sl"] = args["sl"]
                    return {"success": True, "ticket": p["ticket"]}
            return {"success": False, "error": "no such ticket"}

        def close_position(args):
            for i, p in enumerate(self.positions):
                if p["ticket"] == args["ticket"]:
                    self.positions.pop(i)
                    return {"success": True, "ticket": args["ticket"],
                            "price_filled": "1.12"}
            return {"success": False, "error": "no such ticket"}

        return FakeBridge({
            "get_positions": get_positions,
            "get_rates": RATES,
            "get_quote": lambda args: dict(self.quote),
            "place_order": place_order,
            "modify_order": modify_order,
            "close_position": close_position,
        })

    def run_at(self, bridge, when):
        return dp.run_cycle(bridge, symbols=["EURUSD"], caps=dp.Caps(),
                            cfg=dp.pm.Cfg(), volume="0.01", dry_run=False,
                            now=when, path=self.log, budget=lambda *_: None)

    def test_place_then_manage_then_close(self):
        bridge = self.bridge()

        placed = self.run_at(bridge, NOW)
        self.assertEqual([r["event"] for r in placed], ["placed"])
        self.assertEqual(placed[0]["ticket"], 1001)
        self.assertEqual(len(self.positions), 1)

        # Price moved up: the supervisor must trail the stop, never widen it.
        old_sl = float(self.positions[0]["sl"])
        self.quote = {"symbol": "EURUSD", "bid": "1.1199", "ask": "1.1201"}
        managed = self.run_at(bridge, NOW + timedelta(hours=1))
        managed_rows = [r for r in managed if r["event"] == "managed"]
        self.assertEqual(len(managed_rows), 1, managed)
        self.assertGreater(float(self.positions[0]["sl"]), old_sl)
        self.assertGreater(managed_rows[0]["stop"], old_sl)

        closed = self.run_at(bridge, NOW + timedelta(hours=7, minutes=30))  # 17:30Z
        closed_rows = [r for r in closed if r["event"] == "closed"]
        self.assertEqual(len(closed_rows), 1, closed)
        self.assertEqual(self.positions, [])
        self.assertGreater(closed_rows[0]["r"], 0)
        self.assertIn("session close", closed_rows[0]["reason"])

        tools = bridge.tools()
        self.assertEqual(tools.count("place_order"), 1)
        self.assertEqual(tools.count("modify_order"), 1)
        self.assertEqual(tools.count("close_position"), 1)
        events = [r["event"] for r in dp.read_rows(self.log)]
        self.assertEqual(events, ["placed", "managed", "skipped", "closed", "skipped"])

    def test_a_position_closed_by_its_stop_is_settled_as_minus_one_r(self):
        bridge = self.bridge()
        self.run_at(bridge, NOW)
        # The broker closed it (stop hit) - the pilot only sees it vanish.
        self.positions.clear()
        rows = self.run_at(bridge, NOW + timedelta(hours=1))
        settled = [r for r in rows if r["event"] == "closed"]
        self.assertEqual(len(settled), 1, rows)
        self.assertEqual(settled[0]["r"], -1.0)
        self.assertIn("settled", settled[0]["reason"])


class TestParameterisedTrading(unittest.TestCase):
    """--atr-k and the session window: defaults keep today's plan, overrides move it."""

    def rows(self, **kwargs):
        fake = FakeBridge({
            "get_positions": [],
            "get_rates": RATES,
            "get_quote": {"symbol": "EURUSD", "bid": "1.0999", "ask": "1.1001"},
        })
        with tempfile.TemporaryDirectory() as d:
            return dp.run_cycle(
                fake, symbols=["EURUSD"], caps=dp.Caps(), cfg=dp.pm.Cfg(),
                volume="0.01", dry_run=True, now=NOW,
                path=Path(d) / "demo_pilot.jsonl", **kwargs)

    def plan(self, **kwargs):
        [row] = [r for r in self.rows(**kwargs) if r["event"] == "plan"]
        return row

    def test_defaults_are_todays_behaviour(self):
        self.assertEqual(dp.STOP_ATR, 1.5)
        self.assertEqual((dp.SESSION_OPEN, dp.SESSION_CLOSE), ("05:00", "17:00"))
        self.assertEqual(dp.Caps(), dp.Caps(max_open=2, max_trades_per_day=3,
                                           daily_loss_r=3.0, daily_closed=5))
        self.assertEqual(self.plan(),
                         self.plan(atr_k=1.5, session_open="05:00",
                                   session_close="17:00"))

    def test_a_larger_atr_k_widens_the_stop(self):
        base = self.plan()
        wide = self.plan(atr_k=3.0)
        base_dist = base["entry"] - base["stop"]
        wide_dist = wide["entry"] - wide["stop"]
        self.assertGreater(base_dist, 0)
        self.assertAlmostEqual(wide_dist, 2 * base_dist)
        self.assertIn("1.5 x ATR", base["reason"])
        self.assertIn("3.0 x ATR", wide["reason"])

    def test_a_session_override_outside_now_changes_the_entry_refusal(self):
        self.assertEqual([r["event"] for r in self.rows()], ["plan"])
        late_open = self.rows(session_open="11:00")
        self.assertEqual([r["event"] for r in late_open], ["skipped"])
        self.assertIn("session opens at 11:00", late_open[0]["reason"])
        early_close = self.rows(session_close="09:30")
        self.assertEqual([r["event"] for r in early_close], ["skipped"])
        self.assertIn("session closed at 09:30", early_close[0]["reason"])

    def test_the_session_close_override_also_reaches_management(self):
        pos = {"ticket": 1, "symbol": "EURUSD", "type": "buy",
               "price_open": "1.1", "sl": "1.09"}
        fake = FakeBridge({"get_positions": [pos]})
        with tempfile.TemporaryDirectory() as d:
            rows = dp.run_cycle(fake, symbols=["EURUSD"], caps=dp.Caps(),
                                cfg=dp.pm.Cfg(), volume="0.01", dry_run=True,
                                now=NOW, session_close="09:30",
                                path=Path(d) / "demo_pilot.jsonl")
        reasons = [r["reason"] for r in rows if r["event"] == "plan"]
        self.assertTrue(any("would close" in r for r in reasons), rows)
        self.assertTrue(any("09:30" in r for r in reasons), rows)

    def test_session_bounds_accepts_hhmm_and_refuses_an_inverted_window(self):
        self.assertEqual(dp.session_bounds("05:00", "17:00"), (300, 1020))
        with self.assertRaises(ValueError):
            dp.session_bounds("17:00", "05:00")

    def test_invalid_atr_k_is_a_usage_error(self):
        for bad in ("0", "-2", "nan", "inf"):
            with self.subTest(atr_k=bad), \
                 self.assertRaises(SystemExit) as cm, \
                 mock.patch.object(dp, "Rpc",
                                   lambda *a, **k: self.fail("bridge must not start")), \
                 mock.patch.object(sys, "stderr", new=io.StringIO()):
                dp.main(["--atr-k", bad, "--dry-run"])
            self.assertEqual(cm.exception.code, 2)

    def test_invalid_session_is_a_usage_error(self):
        for argv in (["--session-open", "25:00"],
                     ["--session-open", "noon"],
                     ["--session-open", "18:00", "--session-close", "17:00"],
                     ["--session-close", "05:00"]):
            with self.subTest(argv=argv), \
                 self.assertRaises(SystemExit) as cm, \
                 mock.patch.object(dp, "Rpc",
                                   lambda *a, **k: self.fail("bridge must not start")), \
                 mock.patch.object(sys, "stderr", new=io.StringIO()):
                dp.main([*argv, "--dry-run"])
            self.assertEqual(cm.exception.code, 2)


class TestAdaptiveLadder(unittest.TestCase):
    """--adaptive: the Fibonacci cap ladder over realised R (off by default)."""

    def ledger(self, *r_values):
        return [dp.make_row("closed", now=NOW, side="long", entry=1.1,
                            stop=1.09, exit=1.2, r=r, reason="x")
                for r in r_values]

    def cycle(self, path, **kwargs):
        fake = FakeBridge({"get_positions": []})
        return dp.run_cycle(fake, symbols=["EURUSD"], caps=dp.Caps(),
                            cfg=dp.pm.Cfg(), volume="0.01", dry_run=True,
                            now=NOW, path=path, session_open="11:00", **kwargs)

    def test_the_rungs_are_fibonacci(self):
        self.assertEqual(dp.LADDER, (1, 2, 3, 5, 8))

    def test_noise_keeps_the_level(self):
        self.assertEqual(dp.next_level(2, 3.9, 3.9), 2)
        self.assertEqual(dp.next_level(3, 7.9, 7.9), 3)

    def test_growth_moves_at_most_one_rung_per_call(self):
        self.assertEqual(dp.next_level(1, 100.0, 100.0), 2)
        self.assertEqual(dp.next_level(2, 100.0, 100.0), 3)

    def test_growth_needs_the_rung_threshold(self):
        self.assertEqual(dp.next_level(2, 5.99, 5.99), 2)
        self.assertEqual(dp.next_level(2, 6.0, 6.0), 3)

    def test_a_deep_drawdown_drops_several_rungs_at_once(self):
        self.assertEqual(dp.next_level(8, 5.0, 7.0), 3)  # 2 units: 8 -> 5 -> 3
        self.assertEqual(dp.next_level(8, 0.0, 7.0), 1)  # 7 units, floored at 1

    def test_a_drawdown_wins_over_growth_in_the_same_call(self):
        # 6.0R would grow 2 -> 3; 2.0R off the 8.0R peak must shrink instead.
        self.assertEqual(dp.next_level(2, 6.0, 8.0), 1)

    def test_the_level_never_leaves_the_ladder(self):
        self.assertEqual(dp.next_level(1, 0.0, 100.0), 1)
        self.assertEqual(dp.next_level(8, 1000.0, 1000.0), 8)

    def test_non_finite_inputs_hold_the_level(self):
        for cumulative, peak in ((float("nan"), 0.0), (0.0, float("inf"))):
            with self.subTest(cumulative=cumulative, peak=peak):
                self.assertEqual(dp.next_level(3, cumulative, peak), 3)

    def test_a_negative_cumulative_r_shrinks_from_the_peak(self):
        # -2R after a +5R peak is a 7R drawdown, not garbage: floor at rung 1.
        self.assertEqual(dp.next_level(8, -2.0, 5.0), 1)
        # 2 whole units down from rung 5: 5 -> 3 -> 2.
        self.assertEqual(dp.next_level(5, -1.0, 1.0), 2)
        # Negative R can never grow the ladder.
        self.assertEqual(dp.next_level(1, -1.0, -1.0), 1)

    def test_caps_follow_the_level_and_the_daily_stops_do_not(self):
        base = dp.Caps()
        self.assertEqual(dp.ladder_caps(1, base),
                         dp.Caps(max_open=1, max_trades_per_day=1,
                                 daily_loss_r=base.daily_loss_r,
                                 daily_closed=base.daily_closed))
        top = dp.ladder_caps(8, base)
        self.assertEqual(top.max_open, dp.HARD_MAX_OPEN)
        self.assertEqual(top.max_trades_per_day, 8)
        self.assertEqual((top.daily_loss_r, top.daily_closed),
                         (base.daily_loss_r, base.daily_closed))

    def test_realized_r_counts_only_close_rows(self):
        rows = [dp.make_row("placed", now=NOW, side="long", entry=1.1,
                            stop=1.09, reason="x"),
                *self.ledger(2.0, -1.0, 3.0)]
        self.assertEqual(dp.realized_r(rows), (4.0, 4.0))
        self.assertEqual(dp.realized_r(self.ledger(2.0, -1.0)), (1.0, 2.0))

    def test_an_unreadable_close_row_holds_the_ladder(self):
        self.assertIsNone(dp.realized_r(self.ledger(None)))

    def test_level_row_shape(self):
        row = dp.level_row(NOW, level=2, from_level=1, reason="+4.00R")
        self.assertEqual(set(row), {"ts", "event", "level", "from", "reason"})
        self.assertEqual((row["event"], row["level"], row["from"]),
                         ("level", 2, 1))
        self.assertEqual(row["ts"], "2026-12-07T10:00:00+00:00")

    def test_an_adaptive_cycle_logs_a_level_change_once(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "demo_pilot.jsonl"
            for row in self.ledger(5.0):
                dp.write_row(row, path)
            rows = self.cycle(path, adaptive=True)
            self.assertEqual(
                [r for r in rows if r["event"] == "level"],
                [dp.level_row(NOW, level=2, from_level=1,
                              reason="cumulative +5.00R peak +5.00R")])
            again = self.cycle(path, adaptive=True)
        self.assertEqual([r for r in again if r["event"] == "level"], [])

    def test_without_the_flag_nothing_adapts(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "demo_pilot.jsonl"
            for row in self.ledger(5.0):
                dp.write_row(row, path)
            rows = self.cycle(path)
        self.assertEqual([r for r in rows if r["event"] == "level"], [])


if __name__ == "__main__":
    unittest.main()
class PositionsState(unittest.TestCase):
    """An empty successful answer from the bridge is a flat book, not a blind one.

    The live bridge returns no content at all when there are no open positions
    (observed 2026-12-07), and call() wraps that as {"_raw": ""}. Reading it as
    unknown skipped every cycle, so the pilot never managed or entered.
    """

    def test_an_empty_successful_answer_is_flat(self):
        self.assertEqual(dp.positions_state({"_raw": ""}), [])

    def test_a_non_empty_raw_body_stays_unknown(self):
        self.assertIsNone(dp.positions_state({"_raw": "not json"}))

    def test_none_is_unknown_not_flat(self):
        self.assertIsNone(dp.positions_state(None))

    def test_every_return_shape(self):
        self.assertEqual(dp.positions_state([]), [])
        self.assertEqual(dp.positions_state([{"ticket": 1}, "x"]), [{"ticket": 1}])
        self.assertEqual(dp.positions_state({"ticket": 7}), [{"ticket": 7}])
        self.assertEqual(dp.positions_state({"positions": [{"ticket": 2}]}), [{"ticket": 2}])
        self.assertIsNone(dp.positions_state({"error": "no ipc"}))


if __name__ == "__main__":
    unittest.main()
class StreamJson(unittest.TestCase):
    """The bridge answers get_rates with concatenated JSON objects, not an array.

    That shape is why every symbol reported no usable bars: json.loads refused
    the text and the pilot wrapped it in {"_raw": ...}.
    """

    def test_concatenated_objects_become_a_list(self):
        self.assertEqual(dp._stream_json('{"a": 1}\n{"a": 2}\n{"a": 3}'),
                         [{"a": 1}, {"a": 2}, {"a": 3}])

    def test_a_single_object_is_a_list_of_one(self):
        self.assertEqual(dp._stream_json('{"a": 1}'), [{"a": 1}])

    def test_garbage_is_none_not_a_guess(self):
        for text in ("not json", '{"a": 1} trailing', "", "   "):
            with self.subTest(text=text):
                self.assertIsNone(dp._stream_json(text))

    def test_the_pilot_gets_bars_from_the_real_bridge_shape(self):
        now = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)
        rows = [{"time": (now - timedelta(minutes=15 * (220 - i))).strftime("%Y-%m-%dT%H:%M:%SZ"),
                 "open": "1.0", "high": "1.1", "low": "0.9", "close": "1.05", "tick_volume": 1}
                for i in range(221)]
        bars = dp.bars_from_rates(dp._stream_json("\n".join(json.dumps(r) for r in rows)), now=now)
        self.assertIsNotNone(bars)
        self.assertEqual(len(bars["t"]), 220)  # the forming bar is dropped
        self.assertTrue(all(b > a for a, b in zip(bars["t"], bars["t"][1:])))  # oldest first


if __name__ == "__main__":
    unittest.main()
