"""place_and_close.py and close_run.py: only the position they opened, only on demo."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

if not (ROOT / "place_and_close.py").exists():
    # Both scripts are gitignored and exist only on the owner's machine.
    raise unittest.SkipTest("one-shot order scripts are not in this checkout")

import close_run  # noqa: E402
import demo_pilot as dp  # noqa: E402
import place_and_close as pac  # noqa: E402

POSITION = {"ticket": 11, "symbol": "EURUSD", "volume": "0.01", "price_open": "1.1235",
            "sl": pac.SL, "tp": pac.TP, "profit": "0"}


class Broker:
    """A tiny account behind the bridge's tool names. Records every call."""

    def __init__(self, server="X-Demo", positions=()):
        self.server, self.positions = server, [dict(p) for p in positions]
        self.calls: list[tuple[str, dict]] = []
        self.extra_fill = self.lose_answer = self.blind = self.closed = False

    def req(self, _method, _params):
        return {"tools": [{"name": "close_position",
                           "inputSchema": {"properties": {"ticket": {}}}}]}

    def call(self, tool, args):
        self.calls.append((tool, dict(args)))
        if tool == "get_account_info":
            return {"server": self.server, "login": 1, "balance": "1", "equity": "1",
                    "currency": "EUR"}
        if tool == "get_quote":
            return {"bid": "1.12340", "ask": "1.12350"}
        if tool == "get_positions":
            return {"error": "no ipc"} if self.blind else list(self.positions)
        if tool == "place_order":
            self.positions.append(dict(POSITION))
            if self.extra_fill:
                self.positions.insert(0, dict(POSITION, ticket=99))
            if self.lose_answer:
                raise dp.BridgeLost("no answer")
            return {"success": True, "ticket": 11, "price_filled": "1.1235"}
        if tool == "close_position":
            self.positions = [p for p in self.positions if p["ticket"] != args["ticket"]]
            return {"success": True}
        raise AssertionError(tool)

    def close(self):
        self.closed = True

    def sent(self, tool):
        return [args for name, args in self.calls if name == tool]


class OneShot(unittest.TestCase):
    def run_script(self, module, broker, *, killed="", budget=None):
        with mock.patch.object(module, "Rpc", lambda: broker), \
             mock.patch.object(dp, "account_budget", return_value=budget), \
             mock.patch.object(pac.stops, "record", return_value=None), \
             mock.patch.object(pac.time, "sleep"), \
             mock.patch.dict("os.environ", {"ZTT_KILL_SWITCH": killed}):
            return module.main()

    def test_places_and_closes_its_own_position(self):
        broker = Broker()
        self.assertEqual(self.run_script(pac, broker), 0)
        self.assertEqual(broker.sent("close_position"), [{"ticket": 11}])
        self.assertTrue(broker.closed)

    def test_never_touches_a_position_that_was_already_open(self):
        broker = Broker(positions=[dict(POSITION, ticket=5)])
        self.assertEqual(self.run_script(pac, broker), 6)
        self.assertEqual(broker.sent("place_order") + broker.sent("close_position"), [])

    def test_closes_nothing_when_it_cannot_tell_which_position_is_its_own(self):
        broker = Broker()
        broker.extra_fill = True
        self.assertEqual(self.run_script(pac, broker), 6)
        self.assertEqual(broker.sent("close_position"), [])

    def test_guards_refuse_before_any_order(self):
        for name, broker, kw in (("kill switch", Broker(), {"killed": "1"}),
                                 ("not demo", Broker(server="X-Real"), {}),
                                 ("risk budget", Broker(), {"budget": "too much"})):
            with self.subTest(name):
                self.assertNotEqual(self.run_script(pac, broker, **kw), 0)
                self.assertEqual(broker.sent("place_order"), [])

    def test_a_lost_answer_is_reported_as_unknown(self):
        broker = Broker()
        broker.lose_answer = True
        self.assertEqual(self.run_script(pac, broker), 9)
        self.assertTrue(broker.closed)

    def test_close_run_refuses_an_account_that_is_not_demo(self):
        broker = Broker(server="X-Real", positions=[POSITION])
        self.assertEqual(self.run_script(close_run, broker), 4)
        self.assertEqual(broker.sent("close_position"), [])

    def test_close_run_flattens_demo_even_with_the_kill_switch_on(self):
        broker = Broker(positions=[POSITION])
        self.assertEqual(self.run_script(close_run, broker, killed="1"), 0)
        self.assertEqual(broker.positions, [])

    def test_an_unreadable_book_is_never_called_flat(self):
        broker = Broker(positions=[POSITION])
        broker.blind = True
        with self.assertRaises(RuntimeError):
            self.run_script(close_run, broker)
        self.assertEqual(pac.normalise({"_raw": ""}), [])


if __name__ == "__main__":
    unittest.main()
