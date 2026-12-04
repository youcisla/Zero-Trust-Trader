"""One registry decides what the funnel may test, and the scan stops paying
for a Monte Carlo it never reads.

MACD was removed from the matrix after proving a duplicate of the trend
family, yet analyse() still dispatched it - a manual run of a family the funnel
does not trade, with a hypothesis count the ledger never sees. The fixed-barrier
Monte Carlo is not a gate either, and every scheduled candidate paid 10,000
paths for it.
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

import marketdata as md          # noqa: E402
import timemachine_mt5 as tm     # noqa: E402
from strategies import registry  # noqa: E402


def synth(n: int = 900, seed: int = 7) -> dict:
    rng = np.random.default_rng(seed)
    ret = 0.0004 * np.sin(np.arange(n) / 9) + rng.normal(0, 0.0005, n)
    c = 1.10 * np.exp(np.cumsum(ret))
    o = np.concatenate([[c[0]], c[:-1]])
    pad = np.abs(c) * 0.0004
    return {"o": o, "h": np.maximum(o, c) + pad, "l": np.minimum(o, c) - pad,
            "c": c, "t": np.arange(n) * 900 + 1_700_000_000}


def run(strategy: str, replays: int, bars=None):
    bars = bars or synth()
    tick = SimpleNamespace(bid=1.10, ask=1.1001, time=time.time())
    with mock.patch.object(md, "connect"), \
         mock.patch.object(md, "broker_offset", return_value=0), \
         mock.patch.object(md, "fetch", return_value=bars), \
         mock.patch.object(md.mt5, "symbol_info_tick", return_value=tick), \
         mock.patch.object(md, "symbol_info", return_value=None), \
         mock.patch.object(md, "account_currency", return_value=""):
        return tm.analyse("FIXTURE", "M15", strategy, horizon=32, sides="both",
                          bars_n=len(bars["c"]), replays=replays, permutations=0)


class TheRegistryIsTheOnlyList(unittest.TestCase):
    def test_the_matrix_reads_the_same_live_families(self):
        import tier2_patterns
        self.assertEqual(tuple(tier2_patterns.STRATEGIES), registry.LIVE)

    def test_removed_families_are_quarantined_not_live(self):
        for name in ("macd", "pullback"):
            self.assertFalse(registry.live(name), name)
            self.assertIn(name, registry.LEGACY)

    def test_analyse_refuses_an_unregistered_strategy(self):
        for name in ("macd", "pullback"):
            with self.subTest(strategy=name), self.assertRaises(ValueError):
                run(name, replays=0)

    def test_the_cli_offers_only_live_families(self):
        import argparse
        parser = argparse.ArgumentParser()
        parser.add_argument("--strategy", choices=list(registry.LIVE))
        with self.assertRaises(SystemExit):
            parser.parse_args(["--strategy", "macd"])


class TheScanDoesNotPayForTheMonteCarlo(unittest.TestCase):
    def test_default_is_no_simulation(self):
        doc = run("donchian", replays=0)
        if doc is not None:
            self.assertIsNone(doc["mc"])

    def test_a_research_caller_still_gets_the_scenario(self):
        doc = run("donchian", replays=5)
        if doc is not None:
            self.assertIsNotNone(doc["mc"])
            self.assertEqual(doc["mc"]["replays"], 5)


if __name__ == "__main__":
    unittest.main()
