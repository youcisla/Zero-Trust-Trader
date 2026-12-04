"""Costs are named, versioned, and never silently zero; results carry the bars.

v1 prices spread and slippage symmetrically on the trades and the permutation
null. Commission and swap are refused on the gate path instead of being charged
to the candidate alone.
"""
from __future__ import annotations

import pathlib
import sys
import time
import unittest
from types import SimpleNamespace
from unittest import mock

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()  # must precede marketdata / timemachine_mt5

import cost_model  # noqa: E402
import data_snapshot  # noqa: E402
import marketdata as md  # noqa: E402
import timemachine_mt5 as tm  # noqa: E402


class TheCostModel(unittest.TestCase):
    def test_spread_only_is_the_previous_behaviour(self):
        m = cost_model.CostModel(spread_price=0.0001)
        self.assertAlmostEqual(m.effective_spread(), 0.0001)
        self.assertAlmostEqual(m.net_R(1.5), 1.5)

    def test_slippage_is_charged_per_side(self):
        m = cost_model.CostModel(spread_price=0.0001, slippage_price=0.0002)
        self.assertAlmostEqual(m.effective_spread(), 0.0005)

    def test_scaling_changes_the_hash(self):
        base = cost_model.CostModel(spread_price=0.0001)
        self.assertNotEqual(base.sha256(), base.scaled(spread_scale=2.0).sha256())

    def test_commission_and_swap_are_refused_on_the_gate_path(self):
        for kw in ({"commission_r": 0.01}, {"swap_r_per_day": 0.01}):
            with self.subTest(**kw), self.assertRaises(ValueError):
                cost_model.CostModel(spread_price=0.0001, **kw).gate_ready()

    def test_shading_is_available_for_diagnostics(self):
        m = cost_model.CostModel(spread_price=0.0001, commission_r=0.05,
                                 swap_r_per_day=0.02)
        self.assertAlmostEqual(m.net_R(1.0, bars_held=200, bars_per_day=96), 0.91)


class TheBarFingerprint(unittest.TestCase):
    def setUp(self):
        n = 50
        self.bars = {"o": np.arange(n, dtype=float), "h": np.arange(n, dtype=float) + 1,
                     "l": np.arange(n, dtype=float) - 1, "c": np.arange(n, dtype=float),
                     "t": np.arange(n, dtype=np.int64)}

    def test_same_bars_same_fingerprint(self):
        self.assertEqual(data_snapshot.bars_fingerprint(self.bars),
                         data_snapshot.bars_fingerprint(dict(self.bars)))

    def test_a_changed_bar_changes_the_fingerprint(self):
        other = dict(self.bars)
        other["c"] = self.bars["c"].copy()
        other["c"][-1] += 0.5
        self.assertNotEqual(data_snapshot.bars_fingerprint(self.bars)["bars_sha256"],
                            data_snapshot.bars_fingerprint(other)["bars_sha256"])

    def test_it_records_the_bounds(self):
        fp = data_snapshot.bars_fingerprint(self.bars)
        self.assertEqual((fp["bars"], fp["first_t"], fp["last_t"]), (50, 0, 49))

    def test_fetch_shaped_column_views_are_hashed_not_rejected(self):
        # marketdata.fetch returns arr[:, 4] views; a memoryview of those cannot
        # be cast to bytes, and every real deep test hashes them.
        n = 20
        base = np.column_stack([np.arange(n), np.arange(n) + 1.0,
                                np.arange(n) - 1.0, np.arange(n) + 2.0,
                                np.arange(n, dtype=np.int64)])
        bars = {"o": base[:, 0], "h": base[:, 1], "l": base[:, 2],
                "c": base[:, 3], "t": base[:, 4]}
        self.assertFalse(bars["c"].flags["C_CONTIGUOUS"])
        self.assertEqual(len(data_snapshot.bars_fingerprint(bars)["bars_sha256"]), 32)


def synth(n: int = 900, seed: int = 7) -> dict:
    rng = np.random.default_rng(seed)
    ret = 0.0004 * np.sin(np.arange(n) / 9) + rng.normal(0, 0.0005, n)
    c = 1.10 * np.exp(np.cumsum(ret))
    o = np.concatenate([[c[0]], c[:-1]])
    pad = np.abs(c) * 0.0004
    return {"o": o, "h": np.maximum(o, c) + pad, "l": np.minimum(o, c) - pad,
            "c": c, "t": np.arange(n) * 900 + 1_700_000_000}


def run(**cost):
    bars = synth()
    tick = SimpleNamespace(bid=1.10, ask=1.1001, time=time.time())
    with mock.patch.object(md, "connect"), \
         mock.patch.object(md, "broker_offset", return_value=0), \
         mock.patch.object(md, "fetch", return_value=bars), \
         mock.patch.object(md.mt5, "symbol_info_tick", return_value=tick), \
         mock.patch.object(md, "symbol_info", return_value=None), \
         mock.patch.object(md, "account_currency", return_value=""):
        return tm.analyse("FIXTURE", "M15", "donchian", horizon=32, sides="both",
                          bars_n=len(bars["c"]), replays=0, permutations=0, **cost)


class AnalyseCarriesItsCostAndBars(unittest.TestCase):
    def test_the_default_result_names_the_cost_model_and_the_bars(self):
        doc = run()
        if doc is None:
            self.skipTest("fixture produced no trades")
        self.assertEqual(doc["cost_model"]["version"], cost_model.VERSION)
        self.assertEqual(len(doc["cost_model"]["hash"]), 32)
        self.assertEqual(doc["data"]["bars"], 900)
        self.assertEqual(len(doc["data"]["bars_sha256"]), 32)

    def test_slippage_cannot_improve_the_result(self):
        plain = run()
        slipped = run(slippage_px=0.0005)
        if plain is None or slipped is None:
            self.skipTest("fixture produced no trades")
        self.assertLessEqual(slipped["history"]["avg_R"], plain["history"]["avg_R"])
        self.assertNotEqual(plain["cost_model"]["hash"], slipped["cost_model"]["hash"])

    def test_commission_is_refused_instead_of_charged_one_sided(self):
        with self.assertRaises(ValueError):
            run(commission_r=0.01)


if __name__ == "__main__":
    unittest.main()
