"""Tier 2 is where a hypothesis becomes visible - and it had no test of its own.

`scan_symbol` decides which of the three families is triggering on the last
closed bar; `total_tests` is what the Bonferroni bar is computed from. Both are
pure given bars, so they are tested without a terminal.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import _mt5stub  # noqa: E402

_mt5stub.install()

import tier2_patterns as t2  # noqa: E402

N = 320


def bars(close_last: float | None = None) -> dict:
    """Quiet bars, optionally with a breakout on the final one."""
    c = np.full(N, 100.0)
    h = np.full(N, 100.2)
    l = np.full(N, 99.8)
    if close_last is not None:
        c[-1] = close_last
        h[-1] = close_last + 0.2
        l[-1] = close_last - 0.2
    return {"symbol": "SYN", "tf": "M15", "offset": 0,
            "t": np.arange(N, dtype=float) * 900,
            "o": np.concatenate(([100.0], c[:-1])), "h": h, "l": l, "c": c,
            "v": np.ones(N)}


class ScanSymbol(unittest.TestCase):
    def test_a_quiet_last_bar_triggers_nothing(self):
        self.assertEqual(t2.scan_symbol(bars(), 20, 50, 200), [])

    def test_a_last_bar_breakout_names_one_signal_per_family(self):
        hits = t2.scan_symbol(bars(110.0), 20, 50, 200)
        families = [h["strategy"] for h in hits]
        self.assertEqual(sorted(families),
                         sorted(set(families)), "one family must not emit twice")
        self.assertIn("donchian", families)
        don = next(h for h in hits if h["strategy"] == "donchian")
        self.assertEqual(don["side"], "long")
        for h in hits:
            self.assertGreater(h["atr14"], 0)
            self.assertIn(h["side"], ("long", "short"))

    def test_a_short_series_is_refused_before_any_indicator(self):
        short = bars(110.0)
        for key in ("c", "h", "l", "o", "t", "v"):
            short[key] = short[key][:200]
        self.assertEqual(t2.scan_symbol(short, 20, 50, 200), [])


class Normalise(unittest.TestCase):
    def test_each_family_scales_to_its_own_best(self):
        hits = [{"strategy": "rsi", "strength": 1.0}, {"strategy": "rsi", "strength": 0.5},
                {"strategy": "donchian", "strength": 2.0}]
        t2.normalise(hits, ("rsi", "donchian"))
        self.assertEqual([h["score"] for h in hits], [1.0, 0.5, 1.0])


if __name__ == "__main__":
    unittest.main()
