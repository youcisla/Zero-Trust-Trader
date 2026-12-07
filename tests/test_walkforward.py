"""The split an out-of-sample claim needs: no test bar in any train set.

A walk-forward window that overlaps its test block is a backtest with extra
steps, and a label that looks ahead leaks across the boundary even when the
index ranges are disjoint. These pin the purge gap and the coverage.
"""

from __future__ import annotations

import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import walkforward as wf  # noqa: E402


class PurgedWindows(unittest.TestCase):
    def test_every_test_block_is_purged_from_its_training_side(self):
        windows = wf.purged_windows(1000, 4, lookahead=10)
        self.assertEqual(len(windows), 4)
        for w in windows:
            self.assertGreaterEqual(w["test"][0] - w["train"][1], 10,
                                    "a label looking 10 bars ahead would see the test")
            self.assertLess(w["train"][0], w["train"][1])
            self.assertLess(w["test"][0], w["test"][1])

    def test_test_blocks_are_contiguous_and_reach_the_end(self):
        windows = wf.purged_windows(1000, 4, lookahead=1)
        for earlier, later in zip(windows, windows[1:]):
            self.assertEqual(earlier["test"][1], later["test"][0])
        self.assertEqual(windows[-1]["test"][1], 1000)
        self.assertEqual(windows[0]["train"][0], 0)

    def test_expanding_by_default_and_rolling_when_asked(self):
        expanding = wf.purged_windows(1000, 4)
        self.assertEqual(expanding[0]["train"][0], 0)
        self.assertEqual(expanding[1]["train"][0], 0)
        rolling = wf.purged_windows(1000, 4, rolling=100)
        self.assertTrue(all(w["train"][1] - w["train"][0] == 100 for w in rolling))

    def test_a_split_that_cannot_exist_is_refused_not_bent(self):
        for args in ((0, 4), (100, 0), (100, 4, 0), (50, 4, 20), (1000, 500)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                wf.purged_windows(*args)


if __name__ == "__main__":
    unittest.main()
