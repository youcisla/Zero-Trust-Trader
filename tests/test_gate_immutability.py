"""A failing candidate must not be made to pass by changing CLI inputs.

The permutation gate is a guarantee conditioned on ONE null: a saved candidate
scores p=0.042 at seed 25 and p=0.060 at the default 19, same bars and trades.
Retrying seeds until one passes is uncounted multiple testing, so the seed is
locked exactly like --permutations.

The ledger half is the same idea one level up: a reused scan_id with changed
parameters must count as a new trial, or an idempotent rerun and a fresh
hypothesis become indistinguishable.
"""

from __future__ import annotations

import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import _mt5stub  # noqa: E402

_mt5stub.install()

import strategy_spec  # noqa: E402
import tier3_deep  # noqa: E402
import trials_total as tt  # noqa: E402


class SeedIsLocked(unittest.TestCase):
    def test_default_seed_parses(self):
        self.assertEqual(tier3_deep._parser().parse_args([]).seed, 19)

    def test_any_other_seed_is_refused(self):
        # 25, 36 and 77 are the seeds that flip a real saved candidate
        for seed in (0, 1, 5, 25, 36, 77):
            with self.subTest(seed=seed), self.assertRaises(SystemExit):
                tier3_deep._parser().parse_args(["--seed", str(seed)])

    def test_permutations_are_locked_too(self):
        with self.assertRaises(SystemExit):
            tier3_deep._parser().parse_args(["--permutations", "300"])


def _spec(**over):
    a = tier3_deep._parser().parse_args([])
    for key, value in over.items():
        setattr(a, key, value)
    return strategy_spec.build_spec(a, {"strategies": ["donchian"]})


class SpecHashTracksWhatWasTested(unittest.TestCase):
    def test_identical_specs_hash_identically(self):
        self.assertEqual(strategy_spec.spec_hash(_spec()),
                         strategy_spec.spec_hash(_spec()))

    def test_each_verdict_bearing_input_changes_the_hash(self):
        base = strategy_spec.spec_hash(_spec())
        for field, value in {"atr_k": 2.0, "rr": 2.0, "horizon": 48,
                             "donchian": 30, "ema_fast": 21, "ema_slow": 250,
                             "t_gate": True, "session_close": "16:00",
                             "bars": 5000, "slippage": 0.0002,
                             "spread_scale": 2.0}.items():
            with self.subTest(field=field):
                self.assertNotEqual(
                    base, strategy_spec.spec_hash(_spec(**{field: value})))

    def test_data_manifest_ignores_the_run_timestamp(self):
        src = {"symbols_tested": 10, "total_tests": 30,
               "strategies": ["donchian"], "generated_utc": "A",
               "top": [{"symbol": "EURUSD", "strategy": "donchian", "side": "long"}]}
        a = tier3_deep._parser().parse_args([])
        first = strategy_spec.spec_hash(strategy_spec.build_data_manifest(a, src))
        src["generated_utc"] = "B"
        second = strategy_spec.spec_hash(strategy_spec.build_data_manifest(a, src))
        self.assertEqual(first, second)


class ReusedScanIdCannotHideANewHypothesis(unittest.TestCase):
    ROW = ("2026-12-04T09:00:00Z | tested=10 total_tests=30 scan_id=run-a "
           "spec_hash={spec} data_hash={data} | STAND_DOWN")

    def _logged(self, *rows):
        return tt.total(lines=list(rows))[1]

    def test_same_id_and_same_content_counts_once(self):
        row = self.ROW.format(spec="a" * 32, data="b" * 32)
        self.assertEqual(self._logged(row, row), 30)

    def test_same_id_with_changed_spec_counts_twice(self):
        one = self.ROW.format(spec="a" * 32, data="b" * 32)
        two = self.ROW.format(spec="c" * 32, data="b" * 32)
        self.assertEqual(self._logged(one, two), 60)

    def test_failed_row_for_the_same_scan_does_not_double_count(self):
        # tier3 writes its row before the artifact; a crash after that makes
        # run_funnel append a FAILED row for the same scan, without hashes.
        row = self.ROW.format(spec="a" * 32, data="b" * 32)
        failed = "FAILED tier3 rc=1 total_tests=30 scan_id=run-a"
        self.assertEqual(self._logged(row, failed), 30)
        self.assertEqual(self._logged(failed, row), 30)

    def test_rows_without_hashes_still_group_by_scan_id(self):
        row = "2026-11-05T13:00:00Z | tested=10 total_tests=30 scan_id=run-a | STAND_DOWN"
        self.assertEqual(self._logged(row, row), 30)


if __name__ == "__main__":
    unittest.main()
