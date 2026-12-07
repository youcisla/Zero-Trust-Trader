"""The direct PSR formula is pinned by hand-derivable boundary cases.

The point is not that this implementation is clever; it is that an imported
oracle must disagree with something before it can influence a decision.
"""
from __future__ import annotations

import math
import pathlib
import sys
import unittest

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import validation_crosscheck as vc  # noqa: E402


class TheDirectFormula(unittest.TestCase):
    def test_zero_sharpe_scores_one_half(self):
        self.assertAlmostEqual(vc.psr(np.array([1.0, -1.0, 1.0, -1.0])), 0.5, places=9)

    def test_a_positive_series_scores_above_a_zero_mean_one(self):
        rng = np.random.default_rng(3)
        self.assertGreater(vc.psr(rng.normal(0.05, 0.01, 2000)),
                           vc.psr(rng.normal(0.0, 0.01, 2000)))

    def test_it_is_scale_invariant(self):
        rng = np.random.default_rng(4)
        r = rng.normal(0.05, 0.01, 500)
        self.assertAlmostEqual(vc.psr(r), vc.psr(r * 100.0), places=9)

    def test_a_flat_series_is_undefined_not_a_pass(self):
        self.assertTrue(math.isnan(vc.psr(np.zeros(100))))

    def test_the_built_in_checks_pass(self):
        self.assertEqual(vc.check_direct(), [])

    def test_the_external_oracles_report_their_absence_honestly(self):
        for check in (vc.check_skfolio, vc.check_quantstats):
            state, failures = check()
            self.assertIn(state, ("absent", "ok", "failed"))
            if state == "absent":
                self.assertEqual(failures, [])


if __name__ == "__main__":
    unittest.main()
