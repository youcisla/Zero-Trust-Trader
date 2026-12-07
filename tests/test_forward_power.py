"""The forward sample is declared from arithmetic, not from the result."""
from __future__ import annotations

import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import forward_power as fp  # noqa: E402


class ThePowerCalculation(unittest.TestCase):
    def test_a_known_case(self):
        # one-sided alpha 5%: (1.6449 + 0.8416)^2 * (1/0.1)^2 = ~619
        self.assertAlmostEqual(fp.n_for_power(0.1, 1.0), 619, delta=2)
        self.assertAlmostEqual(fp.n_for_power(0.1, 1.0, power=0.9), 857, delta=3)

    def test_a_larger_edge_needs_fewer_trades(self):
        self.assertLess(fp.n_for_power(0.2, 1.0), fp.n_for_power(0.1, 1.0))

    def test_more_dispersion_needs_more_trades(self):
        self.assertGreater(fp.n_for_power(0.1, 2.0), fp.n_for_power(0.1, 1.0))

    def test_an_edge_at_or_below_zero_is_refused(self):
        for mu in (0.0, -0.1):
            with self.subTest(mu=mu), self.assertRaises(ValueError):
                fp.n_for_power(mu, 1.0)

    def test_cli_refuses_zero_edge(self):
        self.assertEqual(fp.main(["--mu", "0", "--sigma", "1"]), 1)


if __name__ == "__main__":
    unittest.main()
