"""Edge coverage for timemachine_mt5.py.

The pure tests pin the Monte Carlo engine, the parity tests pin the scanners
against Tier 2, and the t-gate tests pin the statistics. What is left here is
the boundary work: the resolvers at their limits, the trigger predicates' NaN
and crossing edges, pool building per timeframe, the guards that refuse to
compute from an empty series, and the CLI's three exits.

Offline: the MT5 stub is installed and every terminal call is patched.
"""
from __future__ import annotations

import contextlib
import io
import json
import math
import statistics
import sys
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import _mt5stub  # noqa: E402

_mt5stub.install()

import marketdata as md          # noqa: E402
import timemachine_mt5 as tm     # noqa: E402


# ---------------------------------------------------------------- fixtures

def flat_bars(n: int = 400, price: float = 1.10) -> dict:
    c = np.full(n, price)
    return {"o": c.copy(), "h": c.copy(), "l": c.copy(), "c": c.copy(),
            "t": np.arange(n) * 900 + 1_700_000_000}


def wavy_bars(n: int = 900, seed: int = 7) -> dict:
    """Oscillating series: the trigger families actually fire on it."""
    rng = np.random.default_rng(seed)
    i = np.arange(n)
    ret = 0.0006 * np.sin(2 * np.pi * i / 14) + rng.normal(0, 0.0012, n)
    c = 1.10 * np.exp(np.cumsum(ret))
    o = np.concatenate([[c[0]], c[:-1]])
    pad = np.abs(c) * 0.0006
    return {"o": o, "h": np.maximum(o, c) + pad, "l": np.minimum(o, c) - pad,
            "c": c, "t": np.arange(n) * 900 + 1_700_000_000}


def a_tick(ask: float = 1.1001, bid: float = 1.10):
    return SimpleNamespace(bid=bid, ask=ask, time=time.time())


# ---------------------------------------------------------------- provenance

class SourceProvenance(unittest.TestCase):
    def setUp(self):
        tm.source_provenance.cache_clear()
        self.addCleanup(tm.source_provenance.cache_clear)

    def test_git_unavailable_still_hashes_the_sources(self):
        with mock.patch.object(tm.subprocess, "run", side_effect=OSError("no git")):
            out = tm.source_provenance()
        self.assertIsNone(out["source_revision"])
        self.assertEqual(len(out["source_content_sha256"]), 64)

    def test_a_failed_or_unparseable_git_answer_is_not_a_revision(self):
        for run in (SimpleNamespace(returncode=1, stdout=""),
                    SimpleNamespace(returncode=0, stdout="not-a-hash"),
                    SimpleNamespace(returncode=0, stdout="A" * 40)):
            tm.source_provenance.cache_clear()
            with mock.patch.object(tm.subprocess, "run", return_value=run):
                self.assertIsNone(tm.source_provenance()["source_revision"])

    def test_a_real_revision_is_kept(self):
        rev = "a" * 40
        run = SimpleNamespace(returncode=0, stdout=rev + "\n")
        with mock.patch.object(tm.subprocess, "run", return_value=run):
            self.assertEqual(tm.source_provenance()["source_revision"], rev)


# ---------------------------------------------------------------- slots + pool

class SlotOfEveryTimeframe(unittest.TestCase):
    def test_each_timeframe_buckets_its_own_cycle(self):
        t = datetime(2026, 11, 10, 14, 37, tzinfo=timezone.utc).timestamp()
        self.assertEqual(tm.slot_of(t, "H1"), 14)
        self.assertEqual(tm.slot_of(t, "H4"), 3)
        self.assertEqual(tm.slot_of(t, "M30"), 29)
        self.assertEqual(tm.slot_of(t, "M15"), 14 * 4 + 2)
        self.assertEqual(tm.slot_of(t, "D1"), 1)   # Tuesday


class BuildPool(unittest.TestCase):
    def test_every_timeframe_stays_inside_its_cycle(self):
        n = 60
        c = 1.10 + np.arange(n) * 0.001
        bars = {"t": 1_700_000_000 + np.arange(n) * 900,
                "o": c - 0.0005, "h": c + 0.001, "l": c - 0.001, "c": c}
        for tf, cyc in tm.CYCLE.items():
            with self.subTest(tf=tf):
                pool = tm.build_pool(bars, tf, pool_bars=40)
                self.assertTrue(pool)
                self.assertTrue(set(pool) <= set(range(cyc)))
                for rows in pool.values():
                    for ratio in rows[0]:
                        self.assertGreater(ratio, 0)

    def test_a_nonpositive_previous_close_is_skipped(self):
        bars = {"t": np.array([0, 3600, 7200]),
                "o": np.array([1.0, 1.1, 1.2]), "h": np.array([1.0, 1.1, 1.2]),
                "l": np.array([1.0, 1.1, 1.2]), "c": np.array([0.0, 1.1, 1.2])}
        pool = tm.build_pool(bars, "H1", pool_bars=3)
        self.assertEqual(set(pool), {2})   # i=1 skipped, i=2 uses c[1]


# ---------------------------------------------------------------- resolvers

class ResolveBoundaries(unittest.TestCase):
    @staticmethod
    def bars(h, l):
        return {"h": h, "l": l, "c": l}

    def test_a_bar_touching_both_counts_as_the_stop(self):
        out, mae, exit_i = tm._resolve(self.bars([1.0, 1.3], [1.0, 0.7]), 0, "long",
                                      1.0, 0.9, 1.1, 0.1, 5)
        self.assertEqual(out, "stop")
        self.assertEqual(exit_i, 1)
        self.assertAlmostEqual(mae, 3.0)   # (1.0 - 0.7) / 0.1

    def test_target_when_only_the_target_is_touched(self):
        out, _, _ = tm._resolve(self.bars([1.0, 1.2], [1.0, 0.95]), 0, "long",
                               1.0, 0.9, 1.1, 0.1, 5)
        self.assertEqual(out, "target")

    def test_the_horizon_caps_the_walk_and_the_exit_index(self):
        bars = self.bars([1.0] * 10, [1.0] * 10)
        out, _, exit_i = tm._resolve(bars, 0, "long", 1.0, 0.5, 2.0, 0.5, horizon=3)
        self.assertIsNone(out)
        self.assertEqual(exit_i, 3)

    def test_a_short_pays_the_spread_on_its_stop_and_its_target(self):
        out, _, _ = tm._resolve(self.bars([1.0, 1.04], [1.0, 0.99]), 0, "short",
                               1.0, 1.05, 0.5, 0.05, 5, spread=0.02)
        self.assertEqual(out, "stop")     # 1.04 + 0.02 >= 1.05
        out, _, _ = tm._resolve(self.bars([1.0, 1.0], [1.0, 0.92]), 0, "short",
                               1.0, 1.05, 0.95, 0.05, 5, spread=0.02)
        self.assertEqual(out, "target")   # 0.92 + 0.02 <= 0.95

    def test_it_refuses_a_nonpositive_horizon_or_bad_risk(self):
        bars = self.bars([1.0, 1.0], [1.0, 1.0])
        for horizon, risk in ((0, 0.1), (5, 0.0), (5, -1.0), (5, float("nan"))):
            with self.subTest(horizon=horizon, risk=risk), self.assertRaises(ValueError):
                tm._resolve(bars, 0, "long", 1.0, 0.9, 1.1, risk, horizon)

    def test_resolve_live_shares_the_same_guard(self):
        bars = {"h": np.array([1.0, 1.0]), "l": np.array([1.0, 1.0]),
                "c": np.array([1.0, 1.0]), "t": np.array([0, 900])}
        atr = np.array([0.01, 0.01])
        for horizon, risk in ((0, 0.1), (5, 0.0), (5, float("inf"))):
            with self.subTest(horizon=horizon, risk=risk), self.assertRaises(ValueError):
                tm._resolve_live(bars, 0, "long", 1.0, 0.9, risk, atr, 0.0, horizon)


class ResolveLiveEdges(unittest.TestCase):
    def test_a_missing_atr_skips_the_trail_instead_of_crashing(self):
        n = 8
        bars = {"h": np.full(n, 1.1005), "l": np.full(n, 1.0995),
                "c": np.full(n, 1.10), "t": np.arange(n) * 900}
        atr = np.array([0.001, np.nan, 0.0, 0.001, np.nan, 0.0, 0.001, 0.001])
        reason, _mae, exit_i, px = tm._resolve_live(bars, 0, "long", 1.10, 1.00,
                                                   0.10, atr, 0.0, 5)
        self.assertEqual(reason, "horizon")
        self.assertEqual(exit_i, 5)
        self.assertEqual(px, 1.10)


class SessionFlags(unittest.TestCase):
    def setUp(self):
        self.midnight = 1_700_000_000 - (1_700_000_000 % 86400)

    def test_the_bar_closing_at_the_session_end_is_the_last_one(self):
        t = np.array([self.midnight + 16 * 3600 + i * 900 for i in range(6)])
        bars = {"t": t, "tf": "M15", "offset": 0}
        flags = tm._session_flags(bars, "17:00")
        # 16:00..17:00 open; the 16:45 bar is the first whose close reaches 17:00
        self.assertEqual(flags, [False, False, False, True, True, True])

    def test_it_caches_by_close_time(self):
        bars = {"t": np.array([self.midnight]), "tf": "M15", "offset": 0}
        first = tm._session_flags(bars, "17:00")
        self.assertIs(tm._session_flags(bars, "17:00"), first)
        self.assertEqual(bars["_session_flags"][0], "17:00")
        self.assertIsNot(tm._session_flags(bars, "16:00"), first)


# ---------------------------------------------------------------- rows

class RowGrading(unittest.TestCase):
    def setUp(self):
        self.bars = {"c": np.array([1.0, 1.05, 0.95]), "t": np.array([0, 900, 1800])}

    def test_an_explicit_exit_price_overrides_the_outcome_label(self):
        row = tm._row(self.bars, 0, "long", 1.0, 0.9, 1.1, 0.1, "target", 0.2, 1,
                      1.5, exit_price=1.05)
        self.assertAlmostEqual(row["R"], 0.5)   # measured, not the booked rr

    def test_without_an_exit_price_the_label_decides(self):
        target = tm._row(self.bars, 0, "long", 1.0, 0.9, 1.1, 0.1, "target", 0.2, 1, 1.5)
        stop = tm._row(self.bars, 0, "long", 1.0, 0.9, 1.1, 0.1, "stop", 0.2, 1, 1.5)
        neither = tm._row(self.bars, 0, "long", 1.0, 0.9, 1.1, 0.1, None, 0.0, 1, 1.5)
        self.assertEqual(target["R"], 1.5)
        self.assertEqual(stop["R"], -1.0)
        self.assertAlmostEqual(neither["R"], 0.5)
        self.assertEqual(neither["outcome"], "neither")

    def test_lean_is_only_the_return(self):
        row = tm._row(self.bars, 0, "short", 1.0, 1.1, 0.9, 0.1, "stop", 0.0, 1,
                      1.5, lean=True)
        self.assertEqual(row, {"R": -1.0})


class TradeRowPolicies(unittest.TestCase):
    def setUp(self):
        n = 12
        self.bars = {"h": np.full(n, 1.1005), "l": np.full(n, 1.0995),
                     "c": np.full(n, 1.10), "t": np.arange(n) * 900}
        self.atr = np.full(n, 0.001)

    def test_frictionless_policy_charges_the_short_spread_on_exit(self):
        row, exit_i = tm._trade_row(self.bars, 0, "short", 1.10, 0.20, 1.5, 3,
                                    self.atr, 0.01, False, None)
        self.assertEqual(exit_i, 3)
        self.assertEqual(row["outcome"], "neither")
        self.assertAlmostEqual(row["R"], -0.05, places=3)   # (1.10 - 1.11) / 0.20

    def test_live_policy_returns_a_reason_and_the_effective_exit(self):
        row, exit_i = tm._trade_row(self.bars, 0, "long", 1.10, 0.20, 1.5, 3,
                                    self.atr, 0.0, True, None)
        self.assertEqual(row["outcome"], "horizon")
        self.assertEqual(exit_i, 3)
        self.assertEqual(row["R"], 0.0)


# ---------------------------------------------------------------- entry window

class EntryWindow(unittest.TestCase):
    def setUp(self):
        self.midnight = 1_700_000_000 - (1_700_000_000 % 86400)

    def bars(self, hour):
        return {"t": np.array([self.midnight + hour * 3600]), "tf": "M15", "offset": 0}

    def test_no_window_means_every_bar(self):
        self.assertTrue(tm._entry_eligible({"t": np.array([0])}, 0))

    def test_the_window_is_half_open_on_the_utc_bar_close(self):
        bars = self.bars(1)   # opens 01:00, closes 01:15 -> minute of day 75
        self.assertTrue(tm._entry_eligible({**bars, "entry_window_utc": (60, 120)}, 0))
        self.assertTrue(tm._entry_eligible({**bars, "entry_window_utc": (75, 120)}, 0))
        self.assertFalse(tm._entry_eligible({**bars, "entry_window_utc": (0, 60)}, 0))
        self.assertFalse(tm._entry_eligible({**bars, "entry_window_utc": (0, 75)}, 0))


# ---------------------------------------------------------------- triggers

class TriggerEdges(unittest.TestCase):
    def test_donchian_needs_a_breakout_with_the_trend_and_no_nan(self):
        self.assertIsNone(tm.donchian_trigger(1.1, float("nan"), 1.0, 2.0, 1.0))
        self.assertIsNone(tm.donchian_trigger(1.1, 1.0, float("nan"), 2.0, 1.0))
        self.assertIsNone(tm.donchian_trigger(1.1, 1.0, 0.9, float("nan"), 1.0))
        self.assertIsNone(tm.donchian_trigger(1.1, 1.0, 0.9, 2.0, float("nan")))
        self.assertEqual(tm.donchian_trigger(1.1, 1.0, 0.9, 2.0, 1.0), "long")
        self.assertEqual(tm.donchian_trigger(0.8, 1.0, 0.9, 1.0, 2.0), "short")
        # a breakout against the trend is not a signal; touching is not breaking
        self.assertIsNone(tm.donchian_trigger(1.1, 1.0, 0.9, 1.0, 2.0))
        self.assertIsNone(tm.donchian_trigger(0.8, 1.0, 0.9, 2.0, 1.0))
        self.assertIsNone(tm.donchian_trigger(1.0, 1.0, 0.9, 2.0, 1.0))

    def test_rsi_needs_a_crossing_into_the_zone(self):
        self.assertIsNone(tm.rsi_trigger(float("nan"), 30.0, 35.0, 65.0))
        self.assertIsNone(tm.rsi_trigger(40.0, float("nan"), 35.0, 65.0))
        self.assertEqual(tm.rsi_trigger(40.0, 30.0, 35.0, 65.0), "long")
        self.assertEqual(tm.rsi_trigger(60.0, 70.0, 35.0, 65.0), "short")
        # resting in the zone is not a crossing
        self.assertIsNone(tm.rsi_trigger(30.0, 25.0, 35.0, 65.0))
        self.assertIsNone(tm.rsi_trigger(70.0, 75.0, 35.0, 65.0))
        # exactly at the threshold is still not "into" the zone
        self.assertIsNone(tm.rsi_trigger(35.0, 35.0, 35.0, 65.0))

    def test_bollinger_fades_a_cross_out_of_the_band(self):
        self.assertIsNone(tm.bollinger_trigger(0.9, 1.0, float("nan"), 0.95, 1.0, 0.95))
        self.assertIsNone(tm.bollinger_trigger(0.9, 1.0, 1.1, float("nan"), 1.0, 0.95))
        self.assertIsNone(tm.bollinger_trigger(0.9, 1.0, 1.1, 0.95, float("nan"), 0.95))
        self.assertIsNone(tm.bollinger_trigger(0.9, 1.0, 1.1, 0.95, 1.0, float("nan")))
        self.assertEqual(tm.bollinger_trigger(0.9, 1.0, 1.1, 0.95, 1.0, 0.95), "long")
        self.assertEqual(tm.bollinger_trigger(1.2, 1.0, 1.1, 0.95, 1.0, 0.95), "short")
        # already outside on the previous bar: no new cross
        self.assertIsNone(tm.bollinger_trigger(0.9, 0.9, 1.1, 0.95, 1.0, 0.95))
        self.assertIsNone(tm.bollinger_trigger(1.2, 1.2, 1.1, 0.95, 1.0, 0.95))


class ScannerGuards(unittest.TestCase):
    def test_pullback_with_no_indicator_skips_every_bar(self):
        bars = flat_bars(300)
        nan = np.full(300, np.nan)
        with mock.patch.object(tm.md, "ema", return_value=nan), \
             mock.patch.object(tm.md, "atr", return_value=nan):
            self.assertEqual(tm.scan_pullback(bars, 50, 200, 1.5, 1.5, 32, "both"), [])

    def test_macd_with_a_zero_atr_skips_every_bar(self):
        self.assertEqual(tm.scan_macd(flat_bars(200), 12, 26, 9, 1.5, 1.5, 32, "both"), [])


# ---------------------------------------------------------------- simulate

class SimulateInvariants(unittest.TestCase):
    @staticmethod
    def pool():
        return {0: [(1.0, 1.01, 0.99, 1.005)],
                1: [(1.0, 1.02, 1.005, 1.01)],
                2: [(1.0, 0.995, 0.97, 0.98)]}

    def test_the_three_outcomes_partition_the_replays(self):
        out = tm.simulate(self.pool(), entry=1.0, stop=0.96, target=1.03, start_slot=0,
                          horizon=6, rr=1.5, replays=200, seed=5, window=0,
                          side="long", tf="M15")
        self.assertAlmostEqual(out["p_target"] + out["p_stop"] + out["p_neither"],
                               1.0, delta=2e-4)
        self.assertEqual(out["replays"], 200)

    def test_a_missing_slot_is_skipped_not_counted_as_a_bar(self):
        out = tm.simulate({0: [(1.0, 1.0, 1.0, 1.0)]}, entry=1.0, stop=0.5,
                          target=100.0, start_slot=0, horizon=10, rr=1.5,
                          replays=5, seed=1, window=0, side="long", tf="M15")
        self.assertEqual(out["p_neither"], 1.0)

    def test_zero_risk_keeps_mae_and_r_at_zero(self):
        pool = {s: [(1.0, 1.02, 1.005, 1.01)] for s in range(96)}
        out = tm.simulate(pool, entry=1.0, stop=1.0, target=100.0, start_slot=0,
                          horizon=4, rr=1.5, replays=10, seed=2, window=0,
                          side="long", tf="M15")
        self.assertEqual(out["p_neither"], 1.0)
        self.assertEqual(out["avg_mae_R"], 0.0)
        self.assertEqual(out["avg_R"], 0.0)

    def test_a_short_that_never_touches_a_barrier_still_marks_to_market(self):
        pool = {s: [(1.0, 0.999, 0.998, 0.999)] for s in range(96)}
        out = tm.simulate(pool, entry=1.0, stop=1.02, target=0.5, start_slot=0,
                          horizon=3, rr=1.5, replays=10, seed=3, window=0,
                          side="short", tf="M15")
        self.assertEqual(out["p_neither"], 1.0)
        self.assertGreater(out["avg_R"], 0.0)

    def test_zero_risk_on_the_short_side_also_skips_the_mae(self):
        pool = {s: [(1.0, 1.02, 0.995, 1.01)] for s in range(96)}
        out = tm.simulate(pool, entry=1.0, stop=1.0, target=0.5, start_slot=0,
                          horizon=4, rr=1.5, replays=10, seed=2, window=0,
                          side="short", tf="M15")
        self.assertEqual(out["p_stop"], 1.0)   # hi >= stop on the first bar
        self.assertEqual(out["avg_mae_R"], 0.0)


# ---------------------------------------------------------------- statistics

class TheTStatisticGuards(unittest.TestCase):
    def test_a_non_finite_return_poisons_nothing_it_returns_zero(self):
        self.assertEqual(tm._t_from([1.0, float("inf"), 2.0]), 0.0)
        self.assertEqual(tm._t_from([1.0, float("nan"), 2.0]), 0.0)

    def test_it_accepts_numpy_scalars(self):
        rs = [np.float64(0.4), np.float64(0.5), np.float64(0.45)]
        want = statistics.mean(rs) / (statistics.stdev(rs) / math.sqrt(3))
        self.assertAlmostEqual(tm._t_from(rs), want)


class SignificanceEdges(unittest.TestCase):
    def test_an_empty_series_is_inconclusive_not_significant(self):
        s = tm.significance(0.0, 0, 1.5, [], 10, use_t=True)
        self.assertEqual(s["z"], 0.0)      # no denominator, no z
        self.assertEqual(s["t_stat_R"], 0.0)
        self.assertIsNone(s["mean_net_R"])
        self.assertFalse(s["profitable"])
        self.assertFalse(s["passes_corrected"])
        self.assertEqual(s["df"], 1)      # max(1, len - 1) with nothing

    def test_non_finite_returns_are_not_a_mean(self):
        s = tm.significance(0.5, 3, 1.5, [1.0, float("inf"), 2.0], 1)
        self.assertIsNone(s["mean_net_R"])
        self.assertFalse(s["profitable"])
        self.assertFalse(s["passes_naive"])


class StudentTGuards(unittest.TestCase):
    def test_a_degree_less_t_is_the_trivial_distribution(self):
        self.assertEqual(tm.student_t_p(3.0, 0), 1.0)
        self.assertEqual(tm.student_t_p(3.0, -1), 1.0)
        self.assertEqual(tm.student_t_crit(0.05, 0), float("inf"))

    def test_alpha_must_be_a_probability(self):
        for alpha in (0.0, 1.0, -0.1, 1.5):
            with self.subTest(alpha=alpha), self.assertRaises(ValueError):
                tm.student_t_crit(alpha, 5)

    def test_an_unreachable_alpha_brackets_to_infinity(self):
        self.assertEqual(tm.student_t_crit(1e-300, 1), float("inf"))

    def test_the_incomplete_beta_is_exact_at_the_edges(self):
        self.assertEqual(tm._betai(2.0, 3.0, 0.0), 0.0)
        self.assertEqual(tm._betai(2.0, 3.0, 1.0), 1.0)

    def test_the_incomplete_beta_matches_its_binomial_closed_form(self):
        # I_x(2, 3) = P(Bin(4, x) >= 2)
        def want(x):
            return 6 * x**2 * (1 - x)**2 + 4 * x**3 * (1 - x) + x**4
        for x in (0.05, 0.2, 0.5, 0.8, 0.95):
            with self.subTest(x=x):
                self.assertAlmostEqual(tm._betai(2.0, 3.0, x), want(x), places=10)


class ZFrom(unittest.TestCase):
    def test_an_empty_series_has_no_z(self):
        self.assertEqual(tm._z_from([], 1.5, 0.4), 0.0)

    def test_a_degenerate_benchmark_has_no_z_either(self):
        self.assertEqual(tm._z_from([{"R": 1.0}], 0.0, 1.0), 0.0)


# ---------------------------------------------------------------- permutation

class PermutationRefusals(unittest.TestCase):
    @staticmethod
    def bars(n: int = 400) -> dict:
        return flat_bars(n)

    @staticmethod
    def trades(k: int, r: float = 0.1) -> list[dict]:
        return [{"side": "long", "R": r}] * k

    def test_fewer_than_twenty_trades_is_refused(self):
        self.assertIsNone(tm.permutation_test(self.bars(), self.trades(19), 1.5, 1.5,
                                             10, permutations=10))

    def test_too_few_bars_for_a_single_window_is_refused(self):
        self.assertIsNone(tm.permutation_test(self.bars(60), self.trades(20), 1.5, 1.5,
                                             10, permutations=10))

    def test_an_entry_window_that_leaves_too_few_bars_is_refused(self):
        bars = self.bars()
        bars["tf"] = "M15"
        bars["entry_window_utc"] = (0, 1)
        self.assertIsNone(tm.permutation_test(bars, self.trades(20), 1.5, 1.5, 10,
                                             permutations=10))

    def test_a_zero_atr_bar_is_skipped_not_traded(self):
        out = tm.permutation_test(self.bars(), self.trades(20, -0.1), 1.5, 1.5, 10,
                                  permutations=10, seed=1)
        self.assertEqual(out["null_z_mean"], 0.0)
        self.assertEqual(out["p_value"], 1.0)
        self.assertFalse(out["passes"])


# ---------------------------------------------------------------- setup + counts

class CurrentSetup(unittest.TestCase):
    def test_a_single_bar_has_no_setup(self):
        self.assertIsNone(tm._current_setup("donchian", {"c": np.array([1.0])},
                                           20, 50, 200))

    def test_donchian_needs_a_defined_channel_and_trend(self):
        self.assertIsNone(tm._current_setup("donchian", flat_bars(30), 20, 50, 200))

    def test_donchian_reads_the_same_breakout_as_the_scanner(self):
        n = 400
        c = 1.20 * np.exp(-np.cumsum(np.full(n, 0.001)))
        bars = {"c": c, "h": c + 0.0002, "l": c - 0.0002, "t": np.arange(n) * 3600}
        self.assertEqual(tm._current_setup("donchian", bars, 20, 50, 200), "short")

    def test_donchian_long_when_price_breaks_above_in_an_uptrend(self):
        n = 400
        c = 1.0 * np.exp(np.cumsum(np.full(n, 0.001)))
        bars = {"c": c, "h": c + 0.0002, "l": c - 0.0002, "t": np.arange(n) * 3600}
        self.assertEqual(tm._current_setup("donchian", bars, 20, 50, 200), "long")

    def test_rsi_setup_mirrors_the_trigger(self):
        bars = {"c": np.array([1.0, 1.1])}
        with mock.patch.object(tm.md, "rsi", return_value=np.array([50.0, 30.0])):
            self.assertEqual(tm._current_setup("rsi", bars, 20, 50, 200), "long")
        with mock.patch.object(tm.md, "rsi", return_value=np.array([50.0, 70.0])):
            self.assertEqual(tm._current_setup("rsi", bars, 20, 50, 200), "short")
        with mock.patch.object(tm.md, "rsi", return_value=np.array([50.0, 50.0])):
            self.assertIsNone(tm._current_setup("rsi", bars, 20, 50, 200))
        with mock.patch.object(tm.md, "rsi", return_value=np.array([np.nan, 30.0])):
            self.assertIsNone(tm._current_setup("rsi", bars, 20, 50, 200))
        with mock.patch.object(tm.md, "rsi", return_value=np.array([50.0, np.nan])):
            self.assertIsNone(tm._current_setup("rsi", bars, 20, 50, 200))

    def test_bollinger_setup_mirrors_the_trigger(self):
        band = (np.zeros(2), np.array([1.1, 1.1]), np.array([0.95, 0.95]))
        with mock.patch.object(tm.md, "bollinger", return_value=band):
            self.assertEqual(tm._current_setup("bollinger", {"c": np.array([1.0, 0.9])},
                                               20, 50, 200), "long")
        with mock.patch.object(tm.md, "bollinger", return_value=band):
            self.assertEqual(tm._current_setup("bollinger", {"c": np.array([1.0, 1.2])},
                                               20, 50, 200), "short")
        with mock.patch.object(tm.md, "bollinger", return_value=band):
            self.assertIsNone(tm._current_setup("bollinger", {"c": np.array([1.0, 1.0])},
                                               20, 50, 200))
        nan_band = (np.zeros(2), np.array([np.nan, np.nan]), np.array([0.95, 0.95]))
        with mock.patch.object(tm.md, "bollinger", return_value=nan_band):
            self.assertIsNone(tm._current_setup("bollinger",
                                               {"c": np.array([1.0, 1.2])}, 20, 50, 200))

    def test_an_unknown_family_is_a_programming_error(self):
        with self.assertRaises(ValueError):
            tm._current_setup("weird", {"c": np.array([1.0, 1.0])}, 20, 50, 200)


class OutcomeCounts(unittest.TestCase):
    def test_every_trade_lands_in_exactly_one_bucket(self):
        trades = [{"outcome": o} for o in
                  ("target", "stop", "session", "horizon", "neither", None, "weird")]
        c = tm._outcome_counts(trades)
        self.assertEqual(sum(c.values()), len(trades))
        self.assertEqual(set(c), {"target", "stop", "session", "horizon", "neither"})

    def test_nothing_is_all_zeros(self):
        self.assertEqual(set(tm._outcome_counts([]).values()), {0})


# ---------------------------------------------------------------- analyse

class AnalyseEdges(unittest.TestCase):
    def setUp(self):
        self.bars = wavy_bars()
        self.tick = a_tick()

    def _analyse(self, bars=None, strategy="donchian", **kw):
        bars = self.bars if bars is None else bars
        kw.setdefault("horizon", 32)
        kw.setdefault("sides", "long")
        kw.setdefault("bars_n", len(bars["c"]))
        with mock.patch.object(md, "connect"), \
                mock.patch.object(md, "broker_offset", return_value=0), \
                mock.patch.object(md, "fetch", return_value=bars), \
                mock.patch.object(md.mt5, "symbol_info_tick", return_value=self.tick), \
                mock.patch.object(md, "symbol_info", return_value=None), \
                mock.patch.object(md, "account_currency", return_value=""):
            return tm.analyse("FIXTURE", "M15", strategy, **kw)

    def test_the_horizon_defaults_per_timeframe(self):
        doc = self._analyse(sides="short", horizon=None)   # the wavy fixture only shorts Donchian
        self.assertIsNotNone(doc)
        self.assertIn("96 bars", doc["rule"])

    def test_a_cached_series_is_copied_not_mutated(self):
        with mock.patch.object(md, "fetch_cached", return_value=self.bars) as cached, \
                mock.patch.object(md, "connect"), \
                mock.patch.object(md, "broker_offset", return_value=0), \
                mock.patch.object(md.mt5, "symbol_info_tick", return_value=self.tick), \
                mock.patch.object(md, "symbol_info", return_value=None), \
                mock.patch.object(md, "account_currency", return_value=""):
            doc = tm.analyse("FIXTURE", "M15", "donchian", horizon=32, sides="short",
                             bars_n=len(self.bars["c"]), bars_cache={},
                             close_utc="17:00")
        self.assertIsNotNone(doc)
        cached.assert_called_once()
        self.assertEqual(doc["entry_window_utc_minutes"], (300, 1020))
        # the per-family window lives on the copy, never on the shared cache
        self.assertNotIn("entry_window_utc", self.bars)

    def test_a_cache_miss_returns_nothing(self):
        with mock.patch.object(md, "fetch_cached", return_value=None), \
                mock.patch.object(md, "connect"), \
                mock.patch.object(md, "broker_offset", return_value=0):
            self.assertIsNone(tm.analyse("FIXTURE", "M15", "donchian", horizon=32,
                                        bars_n=100, bars_cache={}))

    def test_an_invalid_session_close_is_refused(self):
        for bad in ("24:00", "12:60", "-1:00"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self._analyse(close_utc=bad)

    def test_no_valid_quote_means_no_document(self):
        with mock.patch.object(md, "tick_spread", return_value=None):
            self.assertIsNone(self._analyse())

    def test_no_signal_means_no_document(self):
        self.assertIsNone(self._analyse(flat_bars(300)))

    def test_rsi_and_bollinger_dispatch_to_their_own_scanners(self):
        for strategy in ("rsi", "bollinger"):
            with self.subTest(strategy=strategy):
                doc = self._analyse(strategy=strategy)
                self.assertIsNotNone(doc)
                self.assertEqual(doc["strategy"], strategy)

    def test_a_registry_entry_with_no_scanner_is_refused(self):
        # Keeps the registry and the dispatch chain from drifting apart: a
        # family listed as live but with no scanner must raise, not return a
        # document with no trades and no explanation.
        with mock.patch.object(tm, "LIVE", (*tm.LIVE, "macd")):
            with self.assertRaises(ValueError):
                self._analyse(strategy="macd")


# ---------------------------------------------------------------- CLI

def a_document() -> dict:
    return {
        "symbol": "XAUUSD", "timeframe": "H1", "bars": 500, "span_days": 5.2,
        "rule": "rule text",
        "history": {"occurrences": 4, "target": 1, "stop": 2, "neither": 1,
                    "win_rate": 0.25, "avg_R": -0.1, "avg_mae_R": 0.4,
                    "max_drawdown_R": -1.2},
        "significance": {"break_even": 0.4, "z": 5.0, "t_stat_R": 4.5,
                         "z_crit_bonferroni": 3.2, "gate": "z", "naive_crit": 1.96},
        "mc": None,
        "current": {"side": "long", "proposed_entry": 1.1, "proposed_stop": 1.09,
                    "proposed_target": 1.12},
    }


class TheCli(unittest.TestCase):
    @staticmethod
    def run_main(argv, doc):
        with mock.patch.object(sys, "argv", ["timemachine_mt5.py", *argv]), \
                mock.patch.object(tm, "analyse", return_value=doc):
            return tm.main.__wrapped__()

    def test_no_document_exits_one(self):
        with contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(self.run_main([], None), 1)
        self.assertIn("no setups or no data", err.getvalue())

    def test_json_prints_the_document(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(self.run_main(["--json"], a_document()), 0)
        self.assertEqual(json.loads(out.getvalue())["symbol"], "XAUUSD")

    def test_text_mode_reports_every_block_and_the_verdict(self):
        doc = a_document()
        doc["mc"] = {"replays": 10000, "seed": 19, "limitations": "scenario only",
                     "p_target": 0.3, "p_stop": 0.5, "p_neither": 0.2, "avg_R": -0.1}
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(self.run_main([], doc), 0)
        text = out.getvalue()
        for part in ("Time Machine", "HISTORY", "win rate", "MONTE CARLO",
                     "CURRENT", "PASS"):
            self.assertIn(part, text)

    def test_the_t_gate_is_the_one_printed(self):
        doc = a_document()
        doc["significance"].update(gate="t", t_stat_R=5.0)
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.run_main([], doc)
        self.assertIn("t=+5.00", out.getvalue())

    def test_a_negative_cost_is_refused_by_argparse(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as cm:
            self.run_main(["--spread-scale", "-1"], a_document())
        self.assertEqual(cm.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
