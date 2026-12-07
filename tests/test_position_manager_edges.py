"""Edge paths of the supervisor: guards, quantization, generations, main loop.

Complements ``tests/test_position_manager.py`` (the protective-direction
property), ``tests/test_wire_stop_sweep.py``, ``tests/test_supervisor_failures.py``
and ``tests/test_supervisor_comment_filter.py``. Every broker object here is
synthetic -- no terminal is imported for real and no socket is opened.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import pathlib
import sys
import tempfile
import time
import types
import unittest
from datetime import datetime, timezone
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import marketdata as md  # noqa: E402
import position_manager as pm  # noqa: E402
import run_funnel as rf  # noqa: E402

LONG, SHORT = 1, -1
CFG = pm.Cfg()
ACCOUNT_LOGIN = 12345
_MISSING = object()


def tick(bid=105.0, ask=105.1, stamp=None):
    return types.SimpleNamespace(
        bid=bid, ask=ask, time=time.time() if stamp is None else stamp
    )


def symbol_info(tick_size=0.25, point=0.01, stops=0, freeze=0):
    return types.SimpleNamespace(
        trade_tick_size=tick_size,
        point=point,
        trade_stops_level=stops,
        trade_freeze_level=freeze,
    )


def position(**over):
    base = dict(
        ticket=42,
        type=0,
        symbol="FIXTURE",
        volume=0.02,
        price_open=100.0,
        sl=90.0,
        price_current=105.0,
        profit=1.0,
        tp=0.0,
        comment="ztt",
    )
    base.update(over)
    return types.SimpleNamespace(**base)


def broker(account=None):
    acct = (
        account
        if account is not None
        else types.SimpleNamespace(
            login=ACCOUNT_LOGIN,
            server="Synthetic-Demo",
            trade_mode=0,
            balance=100.0,
            equity=100.0,
            currency="TEST",
            leverage=30,
        )
    )
    return types.SimpleNamespace(
        terminal_info=lambda: types.SimpleNamespace(connected=True),
        account_info=lambda: acct,
        positions_get=lambda **kw: (),
        symbol_info_tick=lambda symbol: tick(),
        symbol_info=lambda symbol: symbol_info(),
        order_send=lambda request: types.SimpleNamespace(retcode=10009),
        last_error=lambda: (0, "stub"),
        ORDER_FILLING_IOC=1,
        ORDER_FILLING_FOK=0,
        TRADE_ACTION_DEAL=1,
        TRADE_ACTION_SLTP=6,
        ORDER_TYPE_SELL=1,
        ORDER_TYPE_BUY=0,
        TRADE_RETCODE_DONE=10009,
        TRADE_RETCODE_INVALID_FILL=10030,
    )


# ---------------------------------------------------------------------------
# next_stop: input guards, risk seeding, break-even vs trail selection
# ---------------------------------------------------------------------------


class TestNextStopInputGuards(unittest.TestCase):
    def _call(self, cfg=CFG, **over):
        args = dict(side=LONG, entry=100.0, sl=90.0, price=105.0, atr=1.0, spread=0.1)
        args.update({k: v for k, v in over.items() if k in args})
        return pm.next_stop(
            args["side"],
            args["entry"],
            args["sl"],
            args["price"],
            args["atr"],
            args["spread"],
            cfg,
        )

    def test_every_unusable_input_is_refused_by_name(self):
        cases = {
            "side 0": dict(side=0),
            "side 2": dict(side=2),
            "entry zero": dict(entry=0.0),
            "entry negative": dict(entry=-1.0),
            "entry nan": dict(entry=float("nan")),
            "price zero": dict(price=0.0),
            "stop negative": dict(sl=-0.01),
            "stop nan": dict(sl=float("nan")),
            "spread negative": dict(spread=-0.01),
            "atr nan": dict(atr=float("nan")),
            "atr inf": dict(atr=float("inf")),
        }
        for name, over in cases.items():
            with self.subTest(name):
                self.assertEqual(self._call(**over), (None, "invalid risk inputs"))
        for name, cfg in {
            "be_r negative": pm.Cfg(be_r=-0.1),
            "be_lock_r negative": pm.Cfg(be_lock_r=-0.1),
            "trail_k zero": pm.Cfg(trail_k=0.0),
            "initial_k zero": pm.Cfg(initial_k=0.0),
            "min_step_atr negative": pm.Cfg(min_step_atr=-0.1),
        }.items():
            with self.subTest(name):
                self.assertEqual(self._call(cfg=cfg), (None, "invalid risk inputs"))

    def test_zero_or_negative_atr_is_refused_after_the_input_check(self):
        self.assertEqual(self._call(atr=0.0), (None, "no atr"))
        self.assertEqual(self._call(atr=-1.0), (None, "no atr"))


class TestNextStopRiskAndSelection(unittest.TestCase):
    def test_entry_equal_to_stop_falls_back_to_initial_risk(self):
        # sl != 0 but risk == 0: the fallback is initial_k * atr, never zero.
        new, why = pm.next_stop(LONG, 100.0, 100.0, 103.0, 1.0, 0.1, CFG)
        self.assertEqual((new, why), (101.0, "trail"))

    def test_a_missing_stop_seeds_from_initial_k_not_trail_k(self):
        new, why = pm.next_stop(
            LONG, 100.0, 0.0, 100.0, 2.0, 0.0, pm.Cfg(initial_k=3.0, trail_k=1.0)
        )
        self.assertEqual(why, "seed stop")
        self.assertAlmostEqual(new, 94.0)

    def test_break_even_wins_when_the_trail_is_further_away(self):
        # 1R of move with a wide ATR: trail 90.5, break-even 100.2.
        new, why = pm.next_stop(LONG, 100.0, 90.0, 110.5, 10.0, 0.2, CFG)
        self.assertEqual(why, "break-even")
        self.assertAlmostEqual(new, 100.2)

    def test_the_trail_wins_after_one_r_when_it_is_better(self):
        new, why = pm.next_stop(LONG, 100.0, 90.0, 130.0, 5.0, 0.2, CFG)
        self.assertEqual(why, "trail")
        self.assertAlmostEqual(new, 120.0)

    def test_short_break_even_mirror(self):
        new, why = pm.next_stop(SHORT, 100.0, 110.0, 89.5, 10.0, 0.2, CFG)
        self.assertEqual(why, "break-even")
        self.assertAlmostEqual(new, 99.8)

    def test_be_r_zero_locks_at_the_first_opportunity(self):
        new, why = pm.next_stop(LONG, 100.0, 90.0, 100.5, 1.0, 0.1, pm.Cfg(be_r=0.0))
        self.assertEqual(why, "break-even")
        self.assertAlmostEqual(new, 100.1)

    def test_be_lock_r_locks_past_flat(self):
        new, why = pm.next_stop(
            LONG, 100.0, 90.0, 110.5, 10.0, 0.2, pm.Cfg(be_lock_r=0.5)
        )
        self.assertEqual(why, "break-even")
        self.assertAlmostEqual(new, 105.2)

    def test_a_break_even_that_crosses_price_is_refused(self):
        self.assertEqual(
            pm.next_stop(LONG, 100.0, 99.9, 100.2, 0.01, 0.5, CFG),
            (None, "candidate crosses price"),
        )

    def test_a_short_break_even_that_crosses_price_is_refused(self):
        self.assertEqual(
            pm.next_stop(SHORT, 100.0, 100.1, 99.8, 0.01, 0.5, CFG),
            (None, "candidate crosses price"),
        )

    def test_a_short_micro_adjustment_is_below_the_min_step(self):
        # moved 0.0022 < be_r * risk, so the trail is the only candidate and it
        # improves on 1.1019 by 0.0001, less than 0.1 ATR.
        self.assertEqual(
            pm.next_stop(SHORT, 1.1, 1.1019, 1.0978, 0.002, 0.0002, pm.Cfg(be_r=10.0)),
            (None, "below min step"),
        )


# ---------------------------------------------------------------------------
# wire_stop: quantization and the exact number sent to the broker
# ---------------------------------------------------------------------------


class TestWireStopQuantization(unittest.TestCase):
    def test_tick_size_falls_back_to_point(self):
        inf = types.SimpleNamespace(
            point=0.01, trade_stops_level=0, trade_freeze_level=0
        )
        self.assertAlmostEqual(pm.wire_stop(LONG, 0.0, 1.123, 1.2, inf), 1.13)

    def test_zero_tick_size_falls_back_to_point(self):
        inf = symbol_info(tick_size=0.0, point=0.01)
        self.assertAlmostEqual(pm.wire_stop(LONG, 0.0, 1.123, 1.2, inf), 1.13)

    def test_an_exact_tick_is_left_alone(self):
        inf = symbol_info(tick_size=0.05)
        self.assertAlmostEqual(pm.wire_stop(LONG, 0.0, 1.15, 1.2, inf), 1.15)
        self.assertAlmostEqual(pm.wire_stop(SHORT, 0.0, 1.15, 1.1, inf), 1.15)

    def test_a_non_finite_broker_level_is_refused(self):
        inf = symbol_info()
        inf.trade_stops_level = float("nan")
        self.assertIsNone(pm.wire_stop(LONG, 0.0, 1.1, 1.2, inf))

    def test_freeze_level_is_part_of_the_distance(self):
        inf = symbol_info(tick_size=0.01, stops=0, freeze=100)
        self.assertIsNone(pm.wire_stop(LONG, 0.0, 0.19, 0.25, inf))
        self.assertAlmostEqual(pm.wire_stop(LONG, 0.0, 0.19, 1.3, inf), 0.19)

    def test_a_negative_level_is_treated_as_zero(self):
        inf = symbol_info(tick_size=0.01, stops=-5, freeze=-1)
        self.assertAlmostEqual(pm.wire_stop(LONG, 0.0, 1.1, 1.2, inf), 1.1)

    def test_the_quantized_stop_must_stay_below_a_long_price(self):
        self.assertIsNone(
            pm.wire_stop(LONG, 0.0, 1.21, 1.2, symbol_info(tick_size=0.01))
        )

    def test_the_quantized_stop_must_stay_above_a_short_price(self):
        self.assertIsNone(
            pm.wire_stop(SHORT, 0.0, 0.79, 0.8, symbol_info(tick_size=0.01))
        )

    def test_old_zero_means_there_is_no_stop_yet(self):
        self.assertAlmostEqual(
            pm.wire_stop(LONG, 0.0, 0.9, 1.2, symbol_info(tick_size=0.01)), 0.9
        )

    def test_an_existing_stop_is_never_moved_backwards(self):
        self.assertIsNone(pm.wire_stop(LONG, 1.0, 0.9, 1.2, symbol_info()))
        self.assertIsNone(pm.wire_stop(SHORT, 1.0, 1.1, 0.9, symbol_info()))

    def test_price_and_candidate_must_be_positive(self):
        inf = symbol_info()
        self.assertIsNone(pm.wire_stop(LONG, 0.0, 0.0, 1.2, inf))
        self.assertIsNone(pm.wire_stop(LONG, 0.0, 1.1, 0.0, inf))

    def test_quantization_rounds_protectively(self):
        # A long rounds up and a short rounds down: the stop never lands
        # closer to the price than the candidate was.
        inf = symbol_info(tick_size=0.05)
        self.assertAlmostEqual(pm.wire_stop(LONG, 0.0, 1.12, 1.3, inf), 1.15)
        self.assertAlmostEqual(pm.wire_stop(SHORT, 0.0, 1.12, 1.0, inf), 1.10)


# ---------------------------------------------------------------------------
# close_due: weekday and time boundaries
# ---------------------------------------------------------------------------


class TestCloseDueBoundaries(unittest.TestCase):
    @staticmethod
    def _at(h, m, day=5):
        # 2026-11-05 is a Thursday (weekday 3); 2026-11-07 is a Saturday.
        return datetime(2026, 11, day, h, m, tzinfo=timezone.utc)

    def test_the_minute_is_the_boundary_and_later_hours_are_due(self):
        self.assertFalse(pm.close_due(self._at(20, 44), "20:45", 3))
        self.assertTrue(pm.close_due(self._at(20, 45), "20:45", 3))
        self.assertTrue(pm.close_due(self._at(20, 46), "20:45", 3))
        self.assertTrue(pm.close_due(self._at(21, 0), "20:45", 3))

    def test_weekends_are_left_to_the_broker(self):
        for weekday in (5, 6):
            with self.subTest(weekday=weekday):
                self.assertFalse(
                    pm.close_due(self._at(23, 59, day=7), "20:45", weekday)
                )

    def test_midnight_close_is_due_all_day(self):
        self.assertTrue(pm.close_due(self._at(0, 0), "00:00", 3))

    def test_a_later_close_is_not_due_earlier(self):
        self.assertFalse(pm.close_due(self._at(23, 58), "23:59", 3))


# ---------------------------------------------------------------------------
# ensure_mt5: one held session, reconnect only when the terminal is gone
# ---------------------------------------------------------------------------


class TestEnsureMt5Session(unittest.TestCase):
    def setUp(self):
        saved = pm._MT5_READY
        self.addCleanup(setattr, pm, "_MT5_READY", saved)

    def test_a_held_session_is_reused(self):
        pm._MT5_READY = True
        mt5 = types.SimpleNamespace(
            terminal_info=lambda: types.SimpleNamespace(connected=True),
            initialize=mock.Mock(side_effect=AssertionError("must not reconnect")),
        )
        pm.ensure_mt5(mt5)

    def test_a_lost_terminal_reconnects(self):
        pm._MT5_READY = True
        initialize = mock.Mock(return_value=True)
        mt5 = types.SimpleNamespace(
            terminal_info=lambda: None,
            initialize=initialize,
            last_error=lambda: (0, ""),
        )
        pm.ensure_mt5(mt5)
        initialize.assert_called_once_with()
        self.assertTrue(pm._MT5_READY)

    def test_a_failed_initialize_raises_and_clears_ready(self):
        pm._MT5_READY = True
        mt5 = types.SimpleNamespace(
            terminal_info=lambda: None,
            initialize=lambda: False,
            last_error=lambda: (-10005, "IPC timeout"),
        )
        with self.assertRaises(RuntimeError) as ctx:
            pm.ensure_mt5(mt5)
        self.assertIn("IPC timeout", str(ctx.exception))
        self.assertFalse(pm._MT5_READY)


# ---------------------------------------------------------------------------
# _atr: the leak-safe envelope
# ---------------------------------------------------------------------------


class TestAtrEnvelope(unittest.TestCase):
    @staticmethod
    def _bars(n=30):
        return {
            "h": [1.0] * n,
            "l": [0.9] * n,
            "c": [0.95 + 0.01 * (i % 2) for i in range(n)],
            "offset": 0,
        }

    def _call(self, bars=_MISSING, inf=_MISSING, tk=_MISSING):
        bars = self._bars() if bars is _MISSING else bars
        inf = object() if inf is _MISSING else inf
        tk = tick() if tk is _MISSING else tk
        mt5 = types.SimpleNamespace(
            symbol_info=lambda symbol: inf, symbol_info_tick=lambda symbol: tk
        )
        release = mock.Mock(return_value=0)
        with (
            mock.patch.dict(sys.modules, {"MetaTrader5": mt5}),
            mock.patch.object(md, "fetch", return_value=bars),
            mock.patch.object(md, "release_auto_selected", release),
        ):
            result = pm._atr("FIXTURE")
        return result, release

    def test_a_valid_envelope_returns_atr_and_spread_and_releases(self):
        result, release = self._call()
        self.assertIsNotNone(result)
        atr, spread = result
        self.assertGreater(atr, 0.0)
        self.assertAlmostEqual(spread, 0.1)
        release.assert_called_once_with()

    def test_short_history_is_refused(self):
        self.assertIsNone(self._call(bars=self._bars(n=19))[0])

    def test_missing_bars_or_symbol_info_is_refused(self):
        self.assertIsNone(self._call(bars=None)[0])
        self.assertIsNone(self._call(inf=None)[0])

    def test_a_non_finite_atr_is_refused(self):
        bars = {"h": [1.0] * 30, "l": [0.9] * 30, "c": [float("nan")] * 30, "offset": 0}
        self.assertIsNone(self._call(bars=bars)[0])

    def test_a_missing_tick_is_refused(self):
        self.assertIsNone(self._call(tk=None)[0])

    def test_an_unusable_spread_is_refused(self):
        self.assertIsNone(self._call(tk=tick(bid=0.0, ask=0.0))[0])

    def test_a_raising_fetch_still_releases_the_symbol(self):
        release = mock.Mock(return_value=0)
        with (
            mock.patch.dict(sys.modules, {"MetaTrader5": types.SimpleNamespace()}),
            mock.patch.object(md, "fetch", side_effect=RuntimeError("ipc")),
            mock.patch.object(md, "release_auto_selected", release),
        ):
            with self.assertRaises(RuntimeError):
                pm._atr("FIXTURE")
        release.assert_called_once_with()


# ---------------------------------------------------------------------------
# _close: every refusal between observing and sending
# ---------------------------------------------------------------------------


class TestCloseRefusals(unittest.TestCase):
    def setUp(self):
        self.pos = position()
        self.sent = []
        self.observations = []
        self.remaining = (self.pos,)
        self.mt5 = broker()
        self.mt5.positions_get = self._positions_get
        self.mt5.order_send = self._order_send
        for patcher in (
            mock.patch.object(md, "broker_offset", return_value=0),
            mock.patch.object(rf, "preflight_check", return_value=[]),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def _positions_get(self, **kw):
        if self.observations:
            return self.observations.pop(0)
        return self.remaining

    def _order_send(self, request):
        self.sent.append(request)
        return types.SimpleNamespace(retcode=10009)

    def close(self):
        return pm._close(self.mt5, self.pos, None)

    def test_invalid_snapshots_are_refused_without_an_order(self):
        for pos in (
            position(type=2),
            position(volume=float("nan")),
            position(volume=0.0),
            position(volume=-0.01),
        ):
            with self.subTest(pos=pos):
                self.assertEqual(
                    pm._close(self.mt5, pos, None), (False, "invalid position snapshot")
                )
        self.assertEqual(self.sent, [])

    def test_a_preflight_problem_refuses_the_close(self):
        with mock.patch.object(rf, "preflight_check", return_value=["terminal down"]):
            self.assertEqual(self.close(), (False, "close refused: terminal down"))
        self.assertEqual(self.sent, [])

    def test_an_unknown_observation_is_not_flat(self):
        self.remaining = None
        self.assertEqual(self.close(), (False, "close observation failed"))

    def test_an_empty_observation_is_flat_confirmed(self):
        self.remaining = ()
        self.assertEqual(self.close(), (True, "flat confirmed 42"))

    def test_a_changed_position_is_refused(self):
        for fresh in (
            position(symbol="OTHER"),
            position(type=1),
            position(volume=float("nan")),
            position(volume=0.0),
        ):
            with self.subTest(fresh=fresh):
                self.observations = [(fresh,)]
                self.assertEqual(
                    self.close(), (False, "position changed; close refused")
                )
        self.assertEqual(self.sent, [])

    def test_fok_refuses_a_changed_volume(self):
        # IOC is sent once; the FOK retry re-observes a different volume.
        self.observations = [(self.pos,), (position(volume=0.01),)]
        self.mt5.order_send = lambda request: (
            self.sent.append(request) or types.SimpleNamespace(retcode=10030)
        )
        self.assertEqual(
            self.close(), (False, "position volume changed; reconcile on the next pass")
        )
        self.assertEqual(len(self.sent), 1)

    def test_an_unusable_quote_is_refused(self):
        self.mt5.symbol_info_tick = lambda symbol: None
        self.assertEqual(self.close(), (False, "unusable close quote"))
        self.assertEqual(self.sent, [])

    def test_invalid_fill_falls_back_to_fok(self):
        def send(request):
            self.sent.append(request)
            if len(self.sent) == 1:
                return types.SimpleNamespace(retcode=10030)
            self.remaining = ()
            return types.SimpleNamespace(retcode=10009)

        self.mt5.order_send = send
        self.assertTrue(self.close()[0])
        self.assertEqual([r["type_filling"] for r in self.sent], [1, 0])

    def test_a_short_position_closes_at_the_ask(self):
        def send(request):
            self.sent.append(request)
            self.remaining = ()
            return types.SimpleNamespace(retcode=10009)

        self.pos = position(type=1)
        self.remaining = (self.pos,)
        self.mt5.order_send = send
        self.assertTrue(self.close()[0])
        self.assertEqual(self.sent[0]["price"], tick().ask)
        self.assertEqual(self.sent[0]["type"], self.mt5.ORDER_TYPE_BUY)

    def test_an_ambiguous_send_with_empty_remaining_is_flat_confirmed(self):
        self.mt5.order_send = lambda request: None
        self.remaining = ()
        self.assertEqual(self.close(), (True, "flat confirmed 42"))

    def test_an_ambiguous_send_with_unknown_remaining_is_refused(self):
        self.mt5.order_send = lambda request: None
        self.observations = [(self.pos,)]  # the pre-send observation
        self.remaining = None  # the post-send one is unknown
        self.assertEqual(
            self.close(), (False, "close rc=None; remaining exposure unknown")
        )

    def test_a_residual_after_close_is_not_retried(self):
        def send(request):
            self.sent.append(request)
            self.remaining = (position(volume=0.01),)
            return types.SimpleNamespace(retcode=10010)

        self.mt5.order_send = send
        ok, detail = self.close()
        self.assertFalse(ok)
        self.assertIn("residual", detail)
        self.assertEqual(len(self.sent), 1)


# ---------------------------------------------------------------------------
# run_once: one supervision pass against a synthetic terminal
# ---------------------------------------------------------------------------


class TestRunOnce(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.account = types.SimpleNamespace(
            login=ACCOUNT_LOGIN,
            server="Synthetic-Demo",
            trade_mode=0,
            balance=100.0,
            equity=101.5,
            currency="TEST",
            leverage=30,
        )
        self.pos = position()
        self.positions = (self.pos,)
        self.remaining = (self.pos,)
        self.observations = []
        self.sent = []
        self.mt5 = broker()
        self.mt5.account_info = lambda: self.account
        self.mt5.positions_get = self._positions_get
        self.mt5.order_send = self._order_send
        for patcher in (
            mock.patch.object(pm, "HERE", self.root),
            mock.patch.object(pm.kill_switch, "MARKER", self.root / "KILL_SWITCH"),
            mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": str(ACCOUNT_LOGIN)}),
            mock.patch.object(md, "broker_offset", return_value=0),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def _positions_get(self, **kw):
        if "ticket" in kw:
            if self.observations:
                return self.observations.pop(0)
            return self.remaining
        return self.positions

    def _order_send(self, request):
        self.sent.append(request)
        return types.SimpleNamespace(retcode=10009)

    def run_once(
        self,
        apply=False,
        close_at=None,
        only_comment=None,
        atr=(1.0, 0.1),
        ensure=None,
        due=None,
    ):
        patches = [
            mock.patch.dict(sys.modules, {"MetaTrader5": self.mt5}),
            mock.patch.object(pm, "_atr", return_value=atr),
        ]
        if ensure is None:
            patches.append(mock.patch.object(pm, "ensure_mt5"))
        else:
            patches.append(mock.patch.object(pm, "ensure_mt5", side_effect=ensure))
        if due is not None:
            patches.append(mock.patch.object(pm, "close_due", return_value=due))
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)
        return pm.run_once(pm.Cfg(), apply, close_at, only_comment)

    def test_the_kill_switch_short_circuits_the_terminal(self):
        (self.root / "KILL_SWITCH").write_text("", encoding="utf-8")
        doc = self.run_once()
        self.assertFalse(doc["ok"])
        self.assertIn("kill switch", doc["error"])
        self.assertIsNotNone(doc["killed"])
        self.assertIsNone(doc["positions"], "unknown, never an empty list")
        self.assertEqual(doc["actions"], [])
        self.assertIsNone(doc["session_close_due"])
        self.assertFalse(doc["applied"])
        self.assertIn("generated_utc", doc)

    def test_the_maintenance_marker_is_refused(self):
        (self.root / ".ztt-maintenance").touch()
        self.assertEqual(
            self.run_once(), {"ok": False, "error": "maintenance in progress"}
        )

    def test_a_terminal_initialize_failure_is_reported(self):
        doc = self.run_once(ensure=RuntimeError("initialize failed: (-10005, 'x')"))
        self.assertEqual(
            doc, {"ok": False, "error": "initialize failed: (-10005, 'x')"}
        )

    def test_preflight_problems_are_reported(self):
        self.mt5.terminal_info = lambda: None
        doc = self.run_once()
        self.assertFalse(doc["ok"])
        self.assertIn("terminal_info() is None", doc["error"])

    def test_an_account_disappearing_after_preflight_is_a_failure(self):
        self.mt5.account_info = mock.Mock(side_effect=[self.account, None])
        self.assertEqual(
            self.run_once(), {"ok": False, "error": "account observation failed"}
        )

    def test_an_unknown_position_list_is_a_failure(self):
        self.positions = None
        doc = self.run_once()
        self.assertFalse(doc["ok"])
        self.assertIn("positions_get failed", doc["error"])

    def test_one_unusable_position_does_not_stop_the_others(self):
        self.positions = (position(ticket=1, type=7), position(ticket=2))
        doc = self.run_once()
        self.assertFalse(doc["ok"])
        self.assertEqual(doc["error"], "unusable position type or volume")
        self.assertEqual([d["ticket"] for d in doc["positions"]], [2])
        self.assertEqual(len(doc["actions"]), 1)

    def test_a_flat_account_is_healthy(self):
        self.positions = ()
        doc = self.run_once()
        self.assertTrue(doc["ok"])
        self.assertIsNone(doc["error"])
        self.assertEqual(doc["positions"], [])
        self.assertEqual(doc["actions"], [])
        self.assertFalse(doc["session_close_due"])
        self.assertFalse(doc["applied"])
        self.assertEqual(doc["account"]["login"], ACCOUNT_LOGIN)
        self.assertEqual(doc["account"]["equity"], 101.5)
        self.assertEqual(doc["account"]["currency"], "TEST")
        self.assertEqual(doc["account"]["leverage"], 30)
        self.assertEqual(doc["account"]["balance"], 100.0)

    def test_unavailable_risk_inputs_are_an_error(self):
        doc = self.run_once(atr=None)
        self.assertFalse(doc["ok"])
        self.assertEqual(doc["error"], "FIXTURE: risk inputs unavailable")

    def test_a_position_with_nothing_to_improve_is_silent(self):
        self.pos.sl = 110.0  # trail 103 would be worse than the stop
        doc = self.run_once()
        self.assertTrue(doc["ok"])
        self.assertEqual(doc["actions"], [])

    def test_a_dry_run_reports_what_it_would_set(self):
        doc = self.run_once()
        self.assertTrue(doc["ok"])
        self.assertEqual(len(doc["actions"]), 1)
        self.assertIn("would set FIXTURE", doc["actions"][0])
        self.assertIn("trail", doc["actions"][0])
        self.assertEqual(self.sent, [])

    def test_a_session_close_in_a_dry_run_only_reports(self):
        doc = self.run_once(close_at="00:00", due=True)
        self.assertTrue(doc["session_close_due"])
        self.assertEqual(doc["actions"], ["would close 42 (FIXTURE) session-close"])
        self.assertEqual(self.sent, [])

    def test_a_session_close_that_succeeds_is_reported(self):
        def send(request):
            self.sent.append(request)
            self.remaining = ()
            return types.SimpleNamespace(retcode=10009)

        self.mt5.order_send = send
        doc = self.run_once(apply=True, close_at="00:00", due=True)
        self.assertTrue(doc["ok"], doc.get("error"))
        self.assertEqual(doc["actions"], ["CLOSE flat confirmed 42"])

    def test_a_session_close_that_fails_is_an_error(self):
        self.mt5.order_send = lambda request: (
            self.sent.append(request) or types.SimpleNamespace(retcode=10010)
        )
        doc = self.run_once(apply=True, close_at="00:00", due=True)
        self.assertFalse(doc["ok"])
        self.assertIn("CLOSE-FAIL", doc["actions"][0])
        self.assertIn("residual", doc["error"])

    def test_an_applied_stop_update_sends_the_quantized_stop(self):
        doc = self.run_once(apply=True)
        self.assertTrue(doc["ok"], doc.get("error"))
        self.assertEqual(doc["actions"][0], "SL FIXTURE 90.0 -> 103.0 (trail)")
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.sent[0]["sl"], 103.0)
        self.assertEqual(self.sent[0]["position"], 42)
        self.assertEqual(self.sent[0]["tp"], 0.0)

    def test_a_fresh_observation_that_is_empty_refuses_the_update(self):
        self.observations = [()]
        doc = self.run_once(apply=True)
        self.assertFalse(doc["ok"])
        self.assertEqual(doc["error"], "FIXTURE: fresh observation refused stop update")
        self.assertEqual(self.sent, [])

    def test_a_missing_tick_or_symbol_info_refuses_the_update(self):
        self.mt5.symbol_info_tick = lambda symbol: None
        self.assertFalse(self.run_once(apply=True)["ok"])
        self.mt5.symbol_info_tick = lambda symbol: tick()
        self.mt5.symbol_info = lambda symbol: None
        self.assertFalse(self.run_once(apply=True)["ok"])
        self.assertEqual(self.sent, [])

    def test_a_preflight_flip_refuses_the_update(self):
        self.mt5.terminal_info = mock.Mock(
            side_effect=[
                types.SimpleNamespace(connected=True),
                types.SimpleNamespace(connected=False),
            ]
        )
        doc = self.run_once(apply=True)
        self.assertFalse(doc["ok"])
        self.assertIn("refused stop update", doc["error"])
        self.assertEqual(self.sent, [])

    def test_an_unusable_quote_refuses_the_update(self):
        self.mt5.symbol_info_tick = lambda symbol: tick(bid=0.0, ask=0.0)
        doc = self.run_once(apply=True)
        self.assertFalse(doc["ok"])
        self.assertIn("unusable quote before stop update", doc["error"])
        self.assertEqual(self.sent, [])

    def test_a_position_changing_before_the_update_refuses_it(self):
        self.observations = [(position(type=1),)]
        doc = self.run_once(apply=True)
        self.assertFalse(doc["ok"])
        self.assertIn("position changed before stop update", doc["error"])
        self.assertEqual(self.sent, [])

    def test_an_unusable_take_profit_refuses_the_update(self):
        for tp in (float("nan"), -1.0):
            with self.subTest(tp=tp):
                self.observations = [(position(tp=tp),)]
                doc = self.run_once(apply=True)
                self.assertFalse(doc["ok"])
                self.assertIn("take-profit", doc["error"])
        self.assertEqual(self.sent, [])

    def test_a_recomputed_stop_with_nothing_to_improve_is_skipped(self):
        self.mt5.symbol_info_tick = lambda symbol: tick(bid=90.05, ask=90.15)
        doc = self.run_once(apply=True)
        self.assertTrue(doc["ok"], doc.get("error"))
        self.assertEqual(doc["actions"], [])
        self.assertEqual(self.sent, [])

    def test_a_wire_refusal_is_skipped(self):
        self.mt5.symbol_info = lambda symbol: symbol_info(stops=100000)
        doc = self.run_once(apply=True)
        self.assertTrue(doc["ok"], doc.get("error"))
        self.assertEqual(doc["actions"], [])
        self.assertEqual(self.sent, [])

    def test_a_failed_stop_send_is_an_error(self):
        self.mt5.order_send = lambda request: (
            self.sent.append(request) or types.SimpleNamespace(retcode=10010)
        )
        doc = self.run_once(apply=True)
        self.assertFalse(doc["ok"])
        self.assertIn("SL-FAIL", doc["actions"][0])
        self.assertEqual(doc["error"], "FIXTURE: stop update failed")

    def test_an_unmanaged_comment_is_reported_and_skipped(self):
        self.positions = (position(comment="manual"),)
        doc = self.run_once(only_comment="ztt")
        self.assertTrue(doc["ok"])
        self.assertEqual(doc["positions"][0]["managed"], False)
        self.assertEqual(doc["positions"][0]["reason"], "not managed: comment manual")
        self.assertEqual(doc["actions"], [])


# ---------------------------------------------------------------------------
# write_state: generation naming and best-effort pruning
# ---------------------------------------------------------------------------


class TestStateGenerations(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = pathlib.Path(self.tmp.name)
        patcher = mock.patch.object(pm, "HERE", self.dir)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _generations(self):
        return sorted(self.dir.glob("engine_state.*.json"))

    def test_a_generation_is_named_by_nanoseconds_and_holds_the_document(self):
        doc = {"ok": True, "positions": []}
        self.assertTrue(pm.write_state(doc))
        files = self._generations()
        self.assertEqual(len(files), 1)
        self.assertRegex(files[0].name, r"^engine_state\.\d+\.json$")
        self.assertEqual(
            files[0].read_text(encoding="utf-8"), json.dumps(doc, indent=2) + "\n"
        )
        self.assertEqual(list(self.dir.glob("*.tmp")), [])

    def test_two_writes_do_not_share_a_generation_name(self):
        self.assertTrue(pm.write_state({"n": 1}))
        self.assertTrue(pm.write_state({"n": 2}))
        names = [p.name for p in self._generations()]
        self.assertEqual(len(names), 2)
        self.assertEqual(len(set(names)), 2)

    def test_keep_one_leaves_exactly_one_generation(self):
        for n in range(4):
            self.assertTrue(pm.write_state({"n": n}, keep=1))
        self.assertEqual(len(self._generations()), 1)

    def test_keep_zero_is_refused_instead_of_pruning_nothing(self):
        # sorted(...)[:-0] is [:0]: zero silently kept every generation.
        with self.assertRaises(ValueError):
            pm.write_state({"n": 0}, keep=0)
        self.assertEqual(self._generations(), [])

    def test_a_pruning_failure_does_not_fail_the_write(self):
        old = self.dir / "engine_state.1.json"
        old.write_text("{}", encoding="utf-8")

        def deny(*args, **kwargs):
            raise PermissionError(13, "held open")

        with mock.patch.object(pathlib.Path, "unlink", deny):
            self.assertTrue(pm.write_state({"n": 1}, keep=1))
        self.assertTrue(old.exists())
        self.assertEqual(len(self._generations()), 2)

    def test_a_rename_refusal_returns_false_and_leaves_no_tmp(self):
        with mock.patch.object(
            pm.os, "rename", side_effect=PermissionError(13, "held")
        ):
            self.assertFalse(pm.write_state({"n": 1}))
        self.assertEqual(list(self.dir.glob("*.tmp")), [])
        self.assertEqual(self._generations(), [])


# ---------------------------------------------------------------------------
# Small pure helpers
# ---------------------------------------------------------------------------


class TestSmallHelpers(unittest.TestCase):
    def test_only_an_empty_list_is_flat(self):
        self.assertTrue(pm.flat_confirmed({"positions": []}))
        self.assertFalse(pm.flat_confirmed({"positions": None}))
        self.assertFalse(pm.flat_confirmed({}))
        self.assertFalse(pm.flat_confirmed({"positions": [{"ticket": 1}]}))

    def test_one_utc_stamped_line_is_appended(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "position_manager.log"
            with mock.patch.object(pm, "LOG", log):
                pm.log_line("supervisor up")
            text = log.read_text(encoding="utf-8")
        self.assertRegex(
            text, r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z \| supervisor up\n$"
        )

    def test_the_lock_wrappers_use_the_default_path(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "position_manager.lock"
            with mock.patch.object(pm, "LOCK", path):
                self.assertTrue(pm.acquire_lock(60))
                self.assertFalse(pm.acquire_lock(60))
                pm.release_lock()
                self.assertTrue(pm.acquire_lock(60))
                pm.release_lock()


# ---------------------------------------------------------------------------
# main: argument validation, the loop, state publication and exit codes
# ---------------------------------------------------------------------------


class TestMain(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.logs = []
        self.audit = []
        self.doc = {
            "ok": True,
            "error": None,
            "generated_utc": "2026-01-01T00:00:00+00:00",
            "account": {"equity": 100.0, "currency": "TEST"},
            "positions": [],
            "actions": [],
            "session_close_due": False,
            "applied": False,
        }
        self.run_once = mock.Mock(side_effect=lambda *a, **k: self.doc)
        self.write_state = mock.Mock(return_value=True)
        self.sleep = mock.Mock()
        self.acquire = mock.Mock(return_value=True)
        self.release = mock.Mock()
        self.out = io.StringIO()
        for patcher in (
            mock.patch.object(pm, "HERE", self.root),
            mock.patch.object(pm, "LOG", self.root / "position_manager.log"),
            mock.patch.object(pm, "LOCK", self.root / "position_manager.lock"),
            mock.patch.object(pm.kill_switch, "MARKER", self.root / "KILL_SWITCH"),
            mock.patch.object(pm, "acquire_lock", self.acquire),
            mock.patch.object(pm, "release_lock", self.release),
            mock.patch.object(pm, "run_once", self.run_once),
            mock.patch.object(pm, "write_state", self.write_state),
            mock.patch.object(pm, "log_line", self.logs.append),
            mock.patch.object(
                pm.audit,
                "write",
                lambda event, **fields: self.audit.append((event, fields)),
            ),
            mock.patch.object(pm.time, "sleep", self.sleep),
            mock.patch.object(pm.atexit, "register"),
            mock.patch.dict(
                sys.modules,
                {"MetaTrader5": types.SimpleNamespace(shutdown=lambda: None)},
            ),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def _run(self, argv=("position_manager.py", "--once")):
        with (
            mock.patch.object(sys, "argv", list(argv)),
            contextlib.redirect_stdout(self.out),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            return pm.main()

    def _stdout(self):
        return self.out.getvalue()

    def test_invalid_arguments_exit_two(self):
        for argv in (
            ["--interval", "0"],
            ["--interval", "-5"],
            ["--be-r", "nan"],
            ["--be-lock-r", "-0.5"],
            ["--trail-k", "0"],
            ["--session-close", "25:00"],
            ["--session-close", "12:60"],
        ):
            with self.subTest(argv=argv):
                with self.assertRaises(SystemExit) as ctx:
                    self._run(["position_manager.py", *argv])
                self.assertEqual(ctx.exception.code, 2)
        self.acquire.assert_not_called()

    def test_the_maintenance_marker_exits_two_before_the_lock(self):
        (self.root / ".ztt-maintenance").touch()
        self.assertEqual(self._run(), 2)
        self.acquire.assert_not_called()
        self.run_once.assert_not_called()

    def test_apply_without_the_environment_interlock_runs_as_a_dry_run(self):
        with mock.patch.dict(os.environ, {"ZTT_ALLOW_APPLY": "0"}):
            self.assertEqual(self._run(["position_manager.py", "--once", "--apply"]), 0)
        self.assertFalse(self.run_once.call_args.args[1])
        self.assertIn("REFUSED --apply", self._stdout())

    def test_apply_with_the_environment_interlock_is_forwarded(self):
        with mock.patch.dict(os.environ, {"ZTT_ALLOW_APPLY": "1"}):
            self.assertEqual(self._run(["position_manager.py", "--once", "--apply"]), 0)
        self.assertTrue(self.run_once.call_args.args[1])
        self.assertNotIn("DRY RUN", self._stdout())

    def test_lock_contention_exits_zero_without_a_pass(self):
        self.acquire.return_value = False
        self.assertEqual(self._run(), 0)
        self.run_once.assert_not_called()

    def test_one_successful_pass_exits_zero_and_prints_idle(self):
        self.assertEqual(self._run(), 0)
        self.assertIn("idle", self._stdout())
        self.write_state.assert_called_once_with(self.doc)

    def test_one_failed_pass_exits_one_and_audits_the_refusal(self):
        self.doc = {**self.doc, "ok": False, "error": "boom"}
        self.assertEqual(self._run(), 1)
        self.assertIn("! boom", self._stdout())
        self.assertEqual([event for event, _ in self.audit], ["refused"])

    def test_actions_are_printed_logged_and_audited(self):
        self.doc = {**self.doc, "actions": ["SL X 1 -> 2 (trail)"]}
        self.assertEqual(self._run(), 0)
        self.assertIn("SL X 1 -> 2 (trail)", self._stdout())
        self.assertIn("SL X 1 -> 2 (trail)", self.logs)
        self.assertEqual([event for event, _ in self.audit], ["action"])

    def test_a_killed_document_is_published_then_exits_78(self):
        self.doc = {
            **self.doc,
            "ok": False,
            "killed": "KILL_SWITCH exists",
            "error": "kill switch: KILL_SWITCH exists",
            "positions": None,
        }
        self.assertEqual(self._run(), pm.kill_switch.EXIT_KILLED)
        self.write_state.assert_called_once_with(self.doc)
        self.assertTrue(any("KILLED" in line for line in self.logs))

    def test_watch_until_flat_exits_zero_when_confirmed(self):
        self.assertEqual(self._run(["position_manager.py", "--watch-until-flat"]), 0)
        self.run_once.assert_called_once()
        self.assertTrue(any("FLAT" in line for line in self.logs))
        self.release.assert_called_once()

    def test_watch_until_flat_keeps_polling_when_positions_are_unknown(self):
        # An unknown position list is not flat: the loop must poll again.
        self.doc = {
            **self.doc,
            "ok": False,
            "positions": None,
            "error": "positions_get failed",
        }
        self.sleep.side_effect = KeyboardInterrupt
        self.assertEqual(self._run(["position_manager.py", "--watch-until-flat"]), 0)
        self.run_once.assert_called_once()

    def test_a_failed_pass_is_logged_and_the_loop_continues(self):
        self.run_once.side_effect = [RuntimeError("boom"), self.doc]
        self.assertEqual(self._run(), 0)
        self.assertTrue(
            any(
                "SUPERVISOR PASS FAILED RuntimeError: boom" in line
                for line in self.logs
            )
        )
        self.assertEqual(self.run_once.call_count, 2)

    def test_a_state_write_failure_is_logged_once_then_recovery(self):
        self.write_state.side_effect = [
            OSError("denied"),
            OSError("denied again"),
            True,
        ]
        self.sleep.side_effect = [None, None, KeyboardInterrupt]
        self.assertEqual(self._run(["position_manager.py"]), 0)
        failed = [line for line in self.logs if "STATE WRITE FAILED" in line]
        self.assertEqual(len(failed), 1)
        self.assertIn("denied", failed[0])
        deferred = [line for line in self.logs if "STATE WRITE deferred" in line]
        self.assertEqual(len(deferred), 1)
        self.assertTrue(any("STATE WRITE recovered" in line for line in self.logs))

    def test_a_maintenance_marker_appearing_mid_run_exits_two(self):
        def enter_maintenance(*_args):
            (self.root / ".ztt-maintenance").touch()

        self.sleep.side_effect = enter_maintenance
        self.assertEqual(self._run(["position_manager.py"]), 2)
        self.assertEqual(self.run_once.call_count, 1)

    def test_a_missing_terminal_package_does_not_stop_the_loop(self):
        # The import guard is for a host without MetaTrader5; the pass itself
        # is what reports the failure, so the loop must still start.
        with mock.patch.dict(sys.modules, {"MetaTrader5": None}):
            self.assertEqual(self._run(), 0)
        self.run_once.assert_called_once()

    def test_the_same_error_is_logged_once(self):
        bad = {**self.doc, "ok": False, "error": "E1"}
        self.run_once.side_effect = [bad, bad, self.doc]
        self.sleep.side_effect = [None, None, KeyboardInterrupt]
        self.assertEqual(self._run(["position_manager.py"]), 0)
        self.assertEqual(sum("FAILED E1" in line for line in self.logs), 1)
        self.assertEqual(sum("RECOVERED" in line for line in self.logs), 1)
        self.assertEqual([event for event, _ in self.audit], ["refused"])

    def test_keyboard_interrupt_returns_zero_and_releases_the_lock(self):
        self.sleep.side_effect = KeyboardInterrupt
        self.assertEqual(self._run(["position_manager.py"]), 0)
        self.release.assert_called_once()

    def test_the_configured_knobs_are_forwarded(self):
        argv = [
            "position_manager.py",
            "--once",
            "--session-close",
            "20:45",
            "--only-comment",
            "ztt",
            "--be-r",
            "1.5",
            "--trail-k",
            "3",
            "--be-lock-r",
            "0.2",
        ]
        self.assertEqual(self._run(argv), 0)
        cfg, apply, close_at, only_comment = self.run_once.call_args.args
        self.assertEqual((cfg.be_r, cfg.trail_k, cfg.be_lock_r), (1.5, 3.0, 0.2))
        self.assertFalse(apply)
        self.assertEqual(close_at, "20:45")
        self.assertEqual(only_comment, "ztt")


if __name__ == "__main__":
    unittest.main()
