"""The composed gate must be a gate on noise, not just on paper.

The unit tests prove each piece: the t formula, the permutation add-one, the
Bonferroni quantile. None of them proves the *composition* - scan, statistic,
null, both gates - still falsely declares an edge at about its nominal rate when
there is nothing to find. That is the property the whole project claims, so it is
measured here on seeded synthetic random walks.

Limit, stated rather than hidden: with a handful of fixed seeds this catches a
gross miscalibration (a gate that passes most noise), not a 2x error in alpha.
A larger run belongs in a nightly job, not in the 30-second suite.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import timemachine_mt5 as tm  # noqa: E402

BARS = 900
HORIZON = 24
PERMUTATIONS = 60
MARKETS = 5


def noise_market(seed: int) -> dict:
    """A seeded random walk with no exploitable structure, shaped like M15 bars."""
    rng = np.random.default_rng(seed)
    close = 100.0 * np.exp(np.cumsum(rng.normal(0.0, 0.0015, BARS)))
    open_ = np.concatenate(([100.0], close[:-1]))
    high = np.maximum(open_, close) * (1 + np.abs(rng.normal(0, 0.0007, BARS)))
    low = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.0007, BARS)))
    return {"symbol": "SYN", "tf": "M15", "offset": 0,
            "t": np.arange(BARS, dtype=float) * 900,
            "o": open_, "h": high, "l": low, "c": close, "v": np.ones(BARS)}


def families(bars: dict):
    """The three production scanners, on the production parameters."""
    yield tm.scan_donchian(bars, 20, 1.5, 1.5, HORIZON, "both", spread=0.0)
    yield tm.scan_rsi(bars, 14, 35.0, 65.0, 1.5, 1.5, HORIZON, "both", 0.0)
    yield tm.scan_bollinger(bars, 20, 2.0, 1.5, 1.5, HORIZON, "both", 0.0)


class NoEdgeDeclaresNothing(unittest.TestCase):
    def test_the_composed_gate_passes_noise_at_about_its_nominal_rate(self):
        candidates = survivors = 0
        for seed in range(MARKETS):
            bars = noise_market(seed)
            for trades in families(bars):
                if not trades:
                    continue
                rs = [t["R"] for t in trades]
                sig = tm.significance(sum(1 for r in rs if r > 0) / len(rs), len(rs),
                                      1.5, rs, 1, use_t=True)
                perm = tm.permutation_test(bars, trades, 1.5, 1.5, HORIZON,
                                           PERMUTATIONS, 19, 0.0, None, True, True)
                if perm is None:
                    continue
                candidates += 1
                if sig["passes_corrected"] and perm["passes"]:
                    survivors += 1
        self.assertGreaterEqual(candidates, MARKETS * 2, "too few candidates were measurable")
        # Nominal 5%: at 24 tests the chance of 4 or more is ~2%. A gate that
        # passes a third of pure noise is broken, and this fails on it.
        self.assertLessEqual(
            survivors, 4,
            f"{survivors} of {candidates} noise candidates passed both gates")


if __name__ == "__main__":
    unittest.main()
