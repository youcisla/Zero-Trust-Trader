"""The bootstrap interval must be deterministic, format-tolerant, and honest."""
from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import bootstrap_ci as bc  # noqa: E402


class Loading(unittest.TestCase):
    def test_json_array(self):
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "r.json"
            p.write_text(json.dumps([0.5, -1.0, 1.5]), encoding="utf-8")
            self.assertEqual(bc.load_rs(p).tolist(), [0.5, -1.0, 1.5])

    def test_jsonl_objects(self):
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "r.jsonl"
            p.write_text('{"R": 0.5}\n{"R": -1.0}\n', encoding="utf-8")
            self.assertEqual(bc.load_rs(p).tolist(), [0.5, -1.0])

    def test_csv_r_column(self):
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "r.csv"
            p.write_text("R,symbol\n0.5,EURUSD\n-1.0,XAUUSD\n", encoding="utf-8")
            self.assertEqual(bc.load_rs(p).tolist(), [0.5, -1.0])

    def test_csv_without_r_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "r.csv"
            p.write_text("x\n1\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                bc.load_rs(p)


class TheBootstrap(unittest.TestCase):
    def test_a_constant_series_has_a_zero_width_interval(self):
        doc = bc.summarise(np.full(200, 0.5), reps=200, seed=1)
        self.assertEqual(doc["ci95"], [0.5, 0.5])

    def test_a_positive_mean_has_a_positive_interval(self):
        rng = np.random.default_rng(3)
        doc = bc.summarise(rng.normal(0.5, 1.0, 2000), reps=1000, seed=19)
        self.assertGreater(doc["ci95"][0], 0.0)

    def test_same_seed_same_interval(self):
        rng = np.random.default_rng(7)
        rs = rng.normal(0.1, 1.0, 300)
        self.assertEqual(bc.summarise(rs, 200, 19)["ci95"],
                         bc.summarise(rs, 200, 19)["ci95"])

    def test_too_few_observations_are_refused(self):
        with self.assertRaises(ValueError):
            bc.stationary_bootstrap(np.array([1.0]), reps=10)


if __name__ == "__main__":
    unittest.main()
