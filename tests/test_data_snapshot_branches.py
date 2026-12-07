"""Branch coverage for data_snapshot.bars_fingerprint.

The existing suite in test_cost_model.py covers the happy path, the changed-bar
case and fetch-shaped column views. These tests close the remaining branches:
a missing key, a strided (non-contiguous) array, empty or absent timestamps,
and the identity property a fingerprint exists for.
"""
from __future__ import annotations

import hashlib
import unittest

import numpy as np

import data_snapshot


def bars(n: int = 8) -> dict:
    base = np.column_stack([np.arange(n), np.arange(n) + 1.0,
                            np.arange(n) - 1.0, np.arange(n) + 2.0,
                            np.arange(n, dtype=np.int64)])
    return {"o": base[:, 0], "h": base[:, 1], "l": base[:, 2],
            "c": base[:, 3], "t": base[:, 4]}


class TheFingerprintBranches(unittest.TestCase):
    def test_a_missing_key_is_skipped_not_hashed(self):
        # The "o" branch is never entered; the digest is exactly the present keys.
        full = bars()
        without_o = {k: v for k, v in full.items() if k != "o"}
        expected = hashlib.sha256()
        for key in ("h", "l", "c", "t"):
            expected.update(key.encode())
            expected.update(np.ascontiguousarray(without_o[key]).tobytes())
        fp = data_snapshot.bars_fingerprint(without_o)
        self.assertEqual(fp["bars_sha256"], expected.hexdigest()[:32])
        self.assertEqual(fp["bars"], len(full["c"]))

    def test_a_strided_array_hashes_like_its_contiguous_copy(self):
        # arr[::2] is a non-contiguous view: a memoryview of it cannot be cast
        # to bytes, so the ascontiguousarray path must produce the same digest
        # as the materialised copy.
        strided = np.arange(20, dtype=float)[::2]
        self.assertFalse(strided.flags["C_CONTIGUOUS"])
        bars_strided = {"c": strided, "t": np.arange(10, dtype=np.int64)}
        bars_copy = {"c": np.ascontiguousarray(strided),
                     "t": np.arange(10, dtype=np.int64)}
        self.assertEqual(data_snapshot.bars_fingerprint(bars_strided),
                         data_snapshot.bars_fingerprint(bars_copy))

    def test_empty_arrays_have_no_bounds(self):
        fp = data_snapshot.bars_fingerprint({"c": np.array([], dtype=float),
                                            "t": np.array([], dtype=np.int64)})
        self.assertEqual((fp["bars"], fp["first_t"], fp["last_t"]), (0, None, None))

    def test_absent_timestamps_have_no_bounds(self):
        fp = data_snapshot.bars_fingerprint({"c": np.arange(3, dtype=float)})
        self.assertEqual((fp["bars"], fp["first_t"], fp["last_t"]), (3, None, None))

    def test_no_bars_at_all_is_an_empty_fingerprint(self):
        fp = data_snapshot.bars_fingerprint({})
        self.assertEqual((fp["bars"], fp["first_t"], fp["last_t"]), (0, None, None))
        self.assertEqual(fp["bars_sha256"], hashlib.sha256().hexdigest()[:32])

    def test_identity_is_stable_and_a_one_bar_change_breaks_it(self):
        series = bars()
        again = {k: v.copy() for k, v in series.items()}
        self.assertEqual(data_snapshot.bars_fingerprint(series),
                         data_snapshot.bars_fingerprint(again))
        changed = {k: v.copy() for k, v in series.items()}
        changed["c"][3] += 1e-9
        self.assertNotEqual(data_snapshot.bars_fingerprint(series)["bars_sha256"],
                            data_snapshot.bars_fingerprint(changed)["bars_sha256"])


if __name__ == "__main__":
    unittest.main()
