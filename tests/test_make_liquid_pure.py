"""The universe reduction: which artifact wins, how rows are ranked and deduped.

`make_liquid` is the only place that decides what the intraday scan can see, and
its interesting logic is pure once the terminal is stubbed.
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import _mt5stub  # noqa: E402

_mt5stub.install()

import make_liquid as ml  # noqa: E402


def row(symbol: str, volume: float, klass: str = "FX") -> dict:
    return {"symbol": symbol, "class": klass, "spread_pct_atr": 1.0,
            "mean_tick_volume": volume}


class NewestUniverse(unittest.TestCase):
    def test_an_empty_artifact_never_shadows_a_full_one(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "tier1_universe_20260101T000000Z.json").write_text(
                json.dumps({"symbols": [{"symbol": "EURUSD"}]}), encoding="utf-8")
            (root / "tier1_universe_20260102T000000Z.json").write_text(
                json.dumps({"symbols": []}), encoding="utf-8")
            original = ml.HERE
            ml.HERE = root
            try:
                self.assertEqual(ml.newest_universe().name,
                                 "tier1_universe_20260101T000000Z.json")
            finally:
                ml.HERE = original


class Order(unittest.TestCase):
    def test_benchmarks_come_first_then_turnover(self):
        measured = [row("AAA", 5), row("XAUUSD", 1), row("BBB", 9), row("EURUSD", 2)]
        names = [r["symbol"] for r in ml.order(measured)]
        self.assertEqual(names[:2], ["EURUSD", "XAUUSD"])
        self.assertEqual(names[2:], ["BBB", "AAA"])


class Dedupe(unittest.TestCase):
    def test_a_clone_is_dropped_and_a_distinct_series_kept(self):
        rows = [row("A", 9), row("CLONE", 8), row("B", 7)]
        t = np.arange(120, dtype=float)
        base = {"t": t, "c": 100.0 + np.arange(120, dtype=float) % 2}
        other = {"t": t, "c": 100.0 + (np.arange(120) * 7 % 11).astype(float)}
        cache = {("A", "M15", 3000, None): base,
                 ("CLONE", "M15", 3000, None): dict(base),
                 ("B", "M15", 3000, None): other}
        kept, dropped = ml.dedupe(rows, "M15", 0.7, pool=3, bars_cache=cache)
        self.assertEqual([r["symbol"] for r in kept], ["A", "B"])
        self.assertEqual(dropped, 1)

    def test_a_symbol_without_history_is_not_silently_kept(self):
        rows = [row("A", 9), row("MISSING", 8)]
        cache = {("A", "M15", 3000, None): {"t": [1.0, 2.0], "c": [1.0, 2.0]},
                 ("MISSING", "M15", 3000, None): None}
        kept, dropped = ml.dedupe(rows, "M15", 0.7, pool=2, bars_cache=cache)
        self.assertEqual([r["symbol"] for r in kept], ["A"])
        self.assertEqual(dropped, 1)


if __name__ == "__main__":
    unittest.main()
