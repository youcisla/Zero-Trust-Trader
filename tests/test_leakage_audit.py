"""The leakage detector passes causal features and flags future-looking ones.

A detector that never fires is worthless, so the controls matter more than the
live set: centered windows and shift(-1) must be caught, and a causal lag must
not be.
"""
from __future__ import annotations

import pathlib
import sys
import unittest

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import leakage_audit as la  # noqa: E402


class TheAuditFiresWhereItShould(unittest.TestCase):
    def setUp(self):
        self.bars = la.synthetic()
        self.result = la.audit(self.bars)

    def test_every_live_indicator_is_causal(self):
        for name, bad in self.result["live"].items():
            self.assertEqual(bad, [], name)

    def test_centered_rolling_is_flagged(self):
        bad, _ = self.result["controls"]["centered_rolling"]
        self.assertTrue(bad)

    def test_shift_minus_one_is_flagged(self):
        bad, _ = self.result["controls"]["shift_minus_one"]
        self.assertTrue(bad)

    def test_a_causal_lag_is_not_flagged(self):
        bad, _ = self.result["controls"]["causal_lag"]
        self.assertEqual(bad, [])

    def test_the_whole_audit_passes(self):
        self.assertTrue(self.result["ok"])

    def test_a_feature_that_reads_the_next_bar_fails_the_live_set(self):
        leak = lambda b: np.concatenate([b["c"][1:], [np.nan]])  # noqa: E731
        self.assertTrue(la.disagreements(leak, self.bars))


if __name__ == "__main__":
    unittest.main()
