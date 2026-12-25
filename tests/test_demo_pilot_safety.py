"""The pilot's outer limits: kill switch, account budget, lost answers, R.

Nothing here reaches a terminal. The transport tests drive a real `Rpc` against
a throwaway Python child that only speaks JSON over its own pipes.
"""

from __future__ import annotations

import random
import sys
import tempfile
import textwrap
import time
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace as NS
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import demo_pilot as dp  # noqa: E402
import risk_budget as rb  # noqa: E402
from test_demo_pilot import NOW, RATES, FakeBridge  # noqa: E402

WRITES = {"place_order", "modify_order", "close_position"}
LONG = {"ticket": 7, "symbol": "EURUSD", "type": "buy", "volume": "0.01",
        "price_open": "1.10", "price_current": "1.12", "sl": "1.11"}


def allow(*_args):
    return None


class PilotCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.log = Path(tmp.name) / "demo_pilot.jsonl"
        env = mock.patch.dict("os.environ", {"ZTT_KILL_SWITCH": ""})
        env.start()
        self.addCleanup(env.stop)
        self.positions: list[dict] = []

    def bridge(self, **extra) -> FakeBridge:
        return FakeBridge({
            "get_positions": lambda args: list(self.positions),
            "get_rates": RATES,
            "get_quote": {"bid": "1.0999", "ask": "1.1001"},
            "place_order": {"success": True, "ticket": 1, "price_filled": "1.1001"},
            "modify_order": {"success": True},
            "close_position": {"success": True, "price_filled": "1.12"},
            **extra,
        })

    def cycle(self, bridge, when=NOW, budget=allow, **kw):
        return dp.run_cycle(bridge, symbols=["EURUSD"], caps=dp.Caps(),
                            cfg=dp.pm.Cfg(), volume="0.01", dry_run=False,
                            now=when, path=self.log, budget=budget, **kw)


class KillSwitch(PilotCase):
    def test_a_frozen_pilot_sends_nothing_at_all(self):
        self.positions = [dict(LONG)]
        bridge = self.bridge()
        with mock.patch.dict("os.environ", {"ZTT_KILL_SWITCH": "1"}):
            rows = self.cycle(bridge)
        self.assertEqual(bridge.calls, [])
        self.assertIn("kill switch", rows[0]["reason"])

    def test_a_switch_set_mid_cycle_still_stops_the_order(self):
        def set_switch(*_args):
            dp.os.environ["ZTT_KILL_SWITCH"] = "1"
        bridge = self.bridge()
        rows = self.cycle(bridge, budget=set_switch)
        self.assertNotIn("place_order", bridge.tools())
        self.assertIn("kill switch", rows[-1]["reason"])

    def test_a_switch_set_mid_cycle_stops_management_writes_too(self):
        real = dp.kill_switch.active
        for hour in (10, 17):  # a trailing move, then the session close
            with self.subTest(hour=hour):
                self.positions = [dict(LONG, sl="1.09")]
                bridge = self.bridge(get_quote={"bid": "1.1199", "ask": "1.1201"})
                looks = iter([None])  # clear at the start of the cycle only
                with mock.patch.object(dp.kill_switch, "active",
                                       lambda *a: next(looks, "set by hand")):
                    self.cycle(bridge, NOW.replace(hour=hour, minute=30))
                self.assertFalse(WRITES & set(bridge.tools()))
        self.assertIs(dp.kill_switch.active, real)

    def test_main_exits_78_without_starting_a_bridge(self):
        with mock.patch.dict("os.environ", {"ZTT_KILL_SWITCH": "1"}), \
             mock.patch.object(dp, "Rpc", side_effect=AssertionError("started")):
            self.assertEqual(dp.main(["--loop"]), dp.kill_switch.EXIT_KILLED)


class AccountBudget(PilotCase):
    INFO = NS(trade_tick_value=1.0, trade_tick_size=0.00001, path="Forex\\EURUSD")

    def account(self, **kw):
        return NS(**{"login": 42, "trade_mode": 0, "equity": 10_000.0, "currency": "EUR", "margin_level": 0,
                     "margin_free": 9_000.0, "server": "Broker-Demo", **kw})

    def verdict(self, *, positions=(), account=None, info=INFO, volume=0.01,
                traded=("42", "broker-demo")):
        book = (list(positions), {"EURUSD": info}, account or self.account())
        with mock.patch.object(rb, "_load", return_value=book):
            return dp.account_budget("EURUSD", "long", volume, 1.10, 1.09, traded)

    def test_a_small_order_on_a_flat_demo_book_fits(self):
        self.assertIsNone(self.verdict())

    def test_refusals(self):
        no_stop = NS(ticket=1, symbol="EURUSD", type=0, volume=0.01,
                     price_open=1.1, sl=0.0, profit=0.0)
        cases = {
            "too large": self.verdict(volume=1.0),
            "not a demo server": self.verdict(account=self.account(server="Broker-Real")),
            "real trade mode behind a demo name": self.verdict(account=self.account(trade_mode=2)),
            "another login": self.verdict(traded=("43", "broker-demo")),
            "another demo server": self.verdict(traded=("42", "other-demo")),
            "bridge account unknown": self.verdict(traded=None),
            "no contract facts": self.verdict(info=None),
            **{f"tick value {v}, size {z}": self.verdict(info=NS(
                trade_tick_value=v, trade_tick_size=z, path="Forex"))
               for v, z in ((float("nan"), 1e-5), (float("inf"), 1e-5),
                            (1.0, float("inf")), (1.0, float("nan")))},
            "unreadable equity": self.verdict(account=self.account(equity=float("nan"))),
            "open position without a stop": self.verdict(positions=[no_stop]),
        }
        for name, why in cases.items():
            with self.subTest(name):
                self.assertTrue(why)

    def test_an_unreadable_terminal_refuses(self):
        with mock.patch.object(rb, "_load", side_effect=RuntimeError("no terminal")):
            self.assertIn("unreadable",
                          dp.account_budget("EURUSD", "long", .01, 1.1, 1.09,
                                            ("42", "broker-demo")) or "")

    def test_the_bridge_account_is_read_from_either_answer(self):
        server = {"server": "Broker-Demo"}
        for acct, term, want in (({**server, "login": 42}, {}, ("42", "broker-demo")),
                                 (server, {"login": "42"}, ("42", "broker-demo")),
                                 (server, {}, None), ({"login": 42}, {}, None),
                                 ({"_raw": ""}, {}, None)):
            bridge = FakeBridge({"get_account_info": acct, "get_terminal_info": term})
            self.assertEqual(dp.bridge_account(bridge), want)

    def test_without_an_injected_budget_the_real_check_runs(self):
        bridge = self.bridge(get_account_info={"login": 42, "server": "Broker-Demo"})
        with mock.patch.object(rb, "_load", return_value=([], {"EURUSD": self.INFO},
                                                          self.account(login=43))):
            rows = self.cycle(bridge, budget=None)
        self.assertNotIn("place_order", bridge.tools())
        self.assertIn("not the account", rows[-1]["reason"])

    def test_a_refusal_places_nothing(self):
        bridge = self.bridge()
        rows = self.cycle(bridge, budget=lambda *_: "too much")
        self.assertNotIn("place_order", bridge.tools())
        self.assertEqual(rows[-1]["reason"], "risk budget: too much")


class LostAnswers(PilotCase):
    def lost(self, _args):
        raise dp.BridgeLost("no answer")

    def test_a_fill_whose_answer_was_lost_is_booked_and_not_repeated(self):
        first = self.bridge(place_order=self.lost)
        rows = self.cycle(first)
        self.assertTrue(rows[-1]["reason"].startswith(dp.UNKNOWN_ORDER))

        self.positions = [dict(LONG, price_open="1.1001", sl="1.09")]
        second = self.bridge()
        rows = self.cycle(second, NOW + timedelta(minutes=1))
        self.assertEqual([r["ticket"] for r in rows if r["event"] == "placed"], [7])
        self.assertNotIn("place_order", second.tools())

        self.positions = []  # now its loss reaches the daily cap
        rows = self.cycle(self.bridge(), NOW + timedelta(minutes=2))
        self.assertEqual([r["r"] for r in rows if r["event"] == "closed"], [-1.0])

    def test_an_unresolved_order_blocks_its_symbol_and_uses_up_the_day(self):
        self.cycle(self.bridge(place_order=self.lost))
        bridge = self.bridge()  # it never shows up at the broker
        rows = self.cycle(bridge, NOW + timedelta(minutes=30))
        self.assertNotIn("place_order", bridge.tools())
        self.assertIn("unresolved", rows[-1]["reason"])
        self.assertEqual(dp.day_stats(dp.read_rows(self.log), NOW.date()), (1, 0, -1.0))

    def test_a_position_the_pilot_never_ordered_is_not_adopted(self):
        self.positions = [dict(LONG)]
        rows = self.cycle(self.bridge())
        self.assertEqual([r for r in rows if r["event"] == "placed"], [])

    def test_a_position_stopped_out_within_the_bar_is_not_re_entered(self):
        self.cycle(self.bridge())
        self.positions = []
        bridge = self.bridge()
        rows = self.cycle(bridge, NOW + timedelta(minutes=5))
        self.assertNotIn("place_order", bridge.tools())
        self.assertEqual([r["r"] for r in rows if r["event"] == "closed"], [-1.0])
        self.assertIn("already entered", rows[-1]["reason"])

    def test_a_retry_on_the_same_bar_reuses_its_key(self):
        keys = []
        for minute in (0, 1):
            bridge = self.bridge(place_order={"success": False})
            self.cycle(bridge, NOW + timedelta(minutes=minute))
            keys += [a["idempotency_key"] for t, a in bridge.calls if t == "place_order"]
        self.assertEqual(len(keys), 2)
        self.assertEqual(keys[0], keys[1])
        self.assertNotEqual(keys[0], dp.order_key("EURUSD", "long", 0))

    def test_the_loop_reconnects_after_losing_the_bridge(self):
        def good():
            return self.bridge(get_account_info={"server": "X-Demo"},
                               get_terminal_info={"connected": True})
        dead = good()
        dead.handlers["get_positions"] = self.lost
        started = iter([dead, good()])
        naps = iter([None, KeyboardInterrupt()])

        def nap(_seconds):
            step = next(naps)
            if step:
                raise step

        def one_read(bridge, **_kw):
            bridge.call("get_positions", {})
        with mock.patch.object(dp, "Rpc", lambda *a, **k: next(started)), \
             mock.patch.object(dp, "LOG", self.log), \
             mock.patch.object(dp, "run_cycle", side_effect=one_read) as run, \
             mock.patch.object(dp.time, "sleep", nap):
            self.assertEqual(dp.main(["--loop"]), 0)
        self.assertEqual(run.call_count, 2)
        self.assertTrue(dead.closed)


class RealTransport(unittest.TestCase):
    """The old deadline sat behind a blocking readline and could never fire."""

    ANSWER = "print(json.dumps({'id': m.get('id'), 'result': {}}), flush=True)\n"

    def rpc(self, body: str) -> dp.Rpc:
        code = ("import json, sys\n"
                "for line in sys.stdin:\n"
                "    m = json.loads(line)\n" + textwrap.indent(body, "    "))
        real = dp.subprocess.Popen
        with mock.patch.object(dp.subprocess, "Popen",
                               lambda _cmd, **kw: real([sys.executable, "-c", code], **kw)):
            rpc = dp.Rpc()
        self.addCleanup(rpc.p.wait, 10)
        self.addCleanup(rpc.close)
        return rpc

    def test_a_silent_bridge_times_out(self):
        rpc = self.rpc("if m.get('method') == 'initialize':\n    " + self.ANSWER)
        start = time.monotonic()
        with self.assertRaises(dp.BridgeLost):
            rpc.req("tools/call", {}, timeout=0.3)
        self.assertLess(time.monotonic() - start, 5)

    def test_a_dead_bridge_is_reported_every_time(self):
        rpc = self.rpc(self.ANSWER + "sys.exit(0)\n")
        for _ in range(2):
            with self.assertRaises(dp.BridgeLost):
                rpc.req("tools/call", {}, timeout=5)

    def test_a_chatty_stderr_cannot_block_the_bridge(self):
        rpc = self.rpc("sys.stderr.write(('y' * 79 + '\\n') * 5000)\n"
                       "sys.stderr.flush()\n" + self.ANSWER)
        self.assertEqual(rpc.req("tools/call", {}, timeout=10), {})


    def test_a_bridge_that_fails_to_start_leaves_no_process(self):
        started = []
        real = dp.subprocess.Popen

        def popen(_cmd, **kw):
            started.append(real([sys.executable, "-c", "import sys; sys.stdin.readline()"], **kw))
            return started[0]
        with mock.patch.object(dp.subprocess, "Popen", popen), \
             self.assertRaises(dp.BridgeLost):
            dp.Rpc()
        started[0].wait(10)
        self.assertIsNotNone(started[0].returncode)
        self.assertTrue(started[0].stdin.closed)


class InitialRisk(PilotCase):
    def test_r_uses_the_stop_risked_at_entry_not_the_trailed_one(self):
        for trailed in ("1.10", "1.11"):  # break-even, then beyond it
            with self.subTest(trailed=trailed):
                self.log.unlink(missing_ok=True)
                dp.write_row(dp.make_row("placed", now=NOW, ticket=7, symbol="EURUSD",
                                         side="long", entry=1.10, stop=1.09,
                                         reason="x"), self.log)
                self.positions = [dict(LONG, sl=trailed)]
                rows = self.cycle(self.bridge(), NOW.replace(hour=17, minute=30))
                closed = [r for r in rows if r["event"] == "closed"]
                self.assertAlmostEqual(closed[0]["r"], 2.0)


class Invariants(PilotCase):
    """Generated cases: rules that must hold whatever the state of the world."""

    def test_an_order_is_sent_only_when_every_guard_allows_it(self):
        rng = random.Random(20261225)
        sent = 0
        for case in range(600):
            self.log.unlink(missing_ok=True)
            killed, fits = rng.random() < .3, rng.random() < .7
            now = NOW + timedelta(minutes=rng.randrange(-585, 840, 15))
            losses = rng.randrange(0, 5)
            for i in range(losses):
                dp.write_row(dp.make_row("closed", now=now, ticket=100 + i,
                                         symbol="GBPUSD", r=-1.0, reason="x"), self.log)
            self.positions = [dict(LONG, ticket=50 + i, symbol=f"S{i}", sl="1.09")
                              for i in range(rng.randrange(0, 4))]
            bridge = self.bridge()
            with mock.patch.dict("os.environ", {"ZTT_KILL_SWITCH": "1" if killed else ""}):
                self.cycle(bridge, now, budget=lambda *_, ok=fits: None if ok else "no")
            tools = bridge.tools()
            if killed:
                self.assertFalse(WRITES & set(tools), case)
            if "place_order" in tools:
                sent += 1
                self.assertTrue(fits and not killed, case)
                self.assertLess(losses, dp.DAILY_LOSS_R, case)
                self.assertLess(len(self.positions), dp.MAX_OPEN, case)
                self.assertTrue(5 <= now.hour < 17, case)
                order = next(a for t, a in bridge.calls if t == "place_order")
                self.assertLess(float(order["sl"]), 1.1001, case)
        self.assertGreater(sent, 20, "the generator never reached an order")

    def test_no_accepted_entry_leaves_the_book_over_budget(self):
        rng = random.Random(7)
        accepted = 0
        for case in range(8000):
            infos = {s: NS(trade_tick_value=rng.choice([1.0, .5, 0.0, float("nan")]),
                           trade_tick_size=.00001, path=f"{c}\\{s}")
                     for s, c in (("A", "Forex"), ("B", "Forex"), ("C", "Metals"))}
            book = [NS(ticket=i, symbol=rng.choice("ABC"), type=0, price_open=1.1,
                       volume=rng.choice([.01, .05, .1]), profit=0.0,
                       sl=rng.choice([1.09, 1.095, 1.098, 0.0]))
                    for i in range(rng.randrange(0, 4))]
            account = NS(equity=rng.choice([1e3, 1e4, 1e5, float("nan"), 0.0]),
                         currency="EUR", margin_level=rng.choice([0, 250.0, 900.0]),
                         margin_free=1.0)
            symbol, side = rng.choice("ABC"), rng.choice(["long", "short"])
            stop = 1.1 + rng.choice([-.01, -.002, .002, .01])
            volume = rng.choice([.01, .1, 1.0])
            why = rb.entry_refusal(book, infos, account, symbol=symbol, side=side,
                                   volume=volume, entry=1.1, stop=stop)
            if why is not None:
                continue
            accepted += 1
            # Recomputed here from first principles, not through assess().
            self.assertTrue(stop < 1.1 if side == "long" else stop > 1.1, case)
            heat: dict[str, float] = {}
            for s, vol, sl in [*((p.symbol, p.volume, p.sl) for p in book),
                               (symbol, volume, stop)]:
                info = infos[s]
                self.assertGreater(sl, 0, case)
                self.assertGreater(info.trade_tick_value, 0, case)
                klass = info.path.split("\\")[0]
                heat[klass] = heat.get(klass, 0) + (
                    abs(1.1 - sl) * vol * info.trade_tick_value / info.trade_tick_size)
            pct = [100 * v / account.equity for v in heat.values()]
            self.assertLessEqual(sum(pct), 2.0 + .02, case)  # .02: 2-decimal rounding
            self.assertLessEqual(max(pct), 1.0 + .02, case)
        self.assertGreater(accepted, 100, "the generator never produced a fit")


if __name__ == "__main__":
    unittest.main()
