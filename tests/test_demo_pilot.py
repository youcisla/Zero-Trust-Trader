"""The demo pilot: strategy, demo-only gate, caps, one fake end-to-end cycle.

Every bridge here is a FakeBridge. The MT5 terminal on this host is LIVE, so
nothing in this file may ever reach it - no Rpc is constructed, and the
MetaTrader5 stub only exists so marketdata imports off-terminal.
"""

from __future__ import annotations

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
                            now=when, path=self.log)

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
