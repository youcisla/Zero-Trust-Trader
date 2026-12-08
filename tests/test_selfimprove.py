"""The self-improvement ledger: trial counting, ranking, and promotion gates.

No bridge and no MT5: every evaluator is a deterministic fake, and the
terminal stub exists only so ``selfimprove`` can import ``timemachine_mt5``.
"""

from __future__ import annotations

import contextlib
import io
import json
import random
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import selfimprove as si  # noqa: E402
from tools.walkforward import purged_windows  # noqa: E402

BARS, WINDOWS, LOOKAHEAD = 240, 3, 2
WINDOW_LIST = purged_windows(BARS, WINDOWS, LOOKAHEAD)
TRAIN_RANGES = {window["train"] for window in WINDOW_LIST}


class FakeEvaluator:
    """Deterministic day-keyed R records: a per-candidate edge plus seeded noise.

    Every window gets the same day names and trade count, so a test can
    recompute a trial row by calling the fake directly with the same inputs.
    """

    def __init__(self, edges=None, sd=0.4, trades_per_day=2, days=4):
        self.edges = dict(edges or {})
        self.sd = sd
        self.trades_per_day = trades_per_day
        self.days = days

    def __call__(self, params, indices):
        edge = self.edges.get(si.canonical(params), 0.0)
        rng = random.Random(f"{si.canonical(params)}|{indices}")
        records = []
        for d in range(self.days):
            day = f"2026-01-{d + 1:02d}"
            for _ in range(self.trades_per_day):
                records.append({"day": day, "R": rng.gauss(edge, self.sd)})
        return records


def day_sums(records):
    sums = {}
    for record in records:
        sums[record["day"]] = sums.get(record["day"], 0.0) + record["R"]
    return sums


def trade_row(params, sums, *, sample="test", window=1):
    """A trial row with exactly one trade per day, so mean_R is the day-sum mean."""
    values = list(sums.values())
    return {"window": window, "params": dict(params), "sample": sample,
            "mean_R": sum(values) / len(values), "n": len(values),
            "spec_hash": si.spec_hash(params), "day_sums": dict(sums)}


def window_days(window, specs):
    """{day: R} for one window; specs is [(count, R), ...] with unique days."""
    out = {}
    number = 0
    for count, value in specs:
        for _ in range(count):
            number += 1
            out[f"2026-03-{window * 10 + number:02d}"] = value
    return out


def incumbent_rows():
    return [trade_row({"arm": "old"}, window_days(w, [(5, 0.2), (5, -0.1)]),
                      window=w) for w in (1, 2, 3)]


class TestParamSpace(unittest.TestCase):
    def test_grid_is_every_combination_sorted(self):
        space = si.ParamSpace({"b": [0.2, 0.1], "a": [2, 1]})
        self.assertEqual(space.grid(), [
            {"a": 1, "b": 0.1}, {"a": 1, "b": 0.2},
            {"a": 2, "b": 0.1}, {"a": 2, "b": 0.2},
        ])
        self.assertEqual(space.grid(), space.grid())

    def test_to_dict_is_json_serialisable(self):
        space = si.ParamSpace({"a": [1, 2]})
        self.assertEqual(json.loads(json.dumps(space.to_dict())), {"a": [1, 2]})

    def test_from_json_refuses_non_object(self):
        with self.assertRaises(ValueError):
            si.ParamSpace.from_json("[1, 2]")
        with self.assertRaises(ValueError):
            si.ParamSpace.from_json("not json")

    def test_refuses_empty_space(self):
        with self.assertRaises(ValueError):
            si.ParamSpace({}).grid()

    def test_refuses_non_list(self):
        with self.assertRaises(ValueError):
            si.ParamSpace({"a": 1}).grid()

    def test_refuses_empty_choices(self):
        with self.assertRaises(ValueError):
            si.ParamSpace({"a": []}).grid()

    def test_refuses_non_json_choices(self):
        with self.assertRaises(ValueError):
            si.ParamSpace({"a": [object()]}).grid()


class TestEvaluate(unittest.TestCase):
    def setUp(self):
        self.candidates = si.ParamSpace({"x": [1, 2], "y": [0.5]}).grid()
        self.fake = FakeEvaluator()

    def test_one_trial_per_candidate_window_and_sample(self):
        rows = si.evaluate(self.candidates, WINDOW_LIST, self.fake)
        self.assertEqual(len(rows), len(self.candidates) * len(WINDOW_LIST) * 2)
        keys = [(row["window"], si.canonical(row["params"]), row["sample"])
                for row in rows]
        self.assertEqual(len(keys), len(set(keys)))
        for window in range(1, len(WINDOW_LIST) + 1):
            for candidate in self.candidates:
                samples = [row["sample"] for row in rows
                           if row["window"] == window
                           and si.canonical(row["params"]) == si.canonical(candidate)]
                self.assertEqual(samples, ["train", "test"])

    def test_row_shape_and_values(self):
        rows = si.evaluate(self.candidates, WINDOW_LIST, self.fake)
        row = rows[0]
        self.assertEqual(set(row), {"window", "params", "sample", "mean_R", "n",
                                    "spec_hash", "day_sums"})
        expected = self.fake(self.candidates[0], WINDOW_LIST[0]["train"])
        self.assertEqual(row["params"], self.candidates[0])
        self.assertEqual(row["sample"], "train")
        self.assertEqual(row["n"], len(expected))
        self.assertAlmostEqual(row["mean_R"],
                               sum(r["R"] for r in expected) / len(expected))
        self.assertEqual(row["day_sums"], day_sums(expected))
        self.assertEqual(row["spec_hash"], si.spec_hash(self.candidates[0]))

    def test_jsonl_ledger_round_trip_and_append(self):
        rows = si.evaluate(self.candidates, WINDOW_LIST, self.fake)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "trials.jsonl"
            self.assertEqual(si.write_trials(path, rows), len(rows))
            self.assertEqual(si.read_trials(path), rows)
            si.write_trials(path, rows)
            self.assertEqual(len(si.read_trials(path)), 2 * len(rows))
            si.write_trials(path, rows, append=False)
            self.assertEqual(si.read_trials(path), rows)

    def test_streams_rows_to_the_ledger(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "trials.jsonl"
            rows = si.evaluate(self.candidates, WINDOW_LIST, self.fake, out=path)
            self.assertEqual(si.read_trials(path), rows)

    def test_empty_sample_is_still_a_trial(self):
        rows = si.evaluate([{"a": 1}], WINDOW_LIST[:1], lambda params, indices: [])
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["n"], 0)
        self.assertEqual(rows[0]["mean_R"], 0.0)
        self.assertEqual(rows[0]["day_sums"], {})

    def test_refuses_a_bad_evaluator_sample(self):
        bad_samples = [
            None,
            [1.0, float("nan")],
            [True],
            ["1.0"],
            [1.0, {"day": "2026-01-01", "R": 1.0}],
            [{"day": "01/01/2026", "R": 1.0}],
            [{"day": "2026-01-01", "R": 1.0, "extra": 2}],
        ]
        for sample in bad_samples:
            with self.subTest(sample=sample), self.assertRaises(ValueError):
                si.evaluate([{"a": 1}], WINDOW_LIST[:1],
                            lambda params, indices, s=sample: s)


class TestRankAndSelect(unittest.TestCase):
    def test_ranks_out_of_sample_only(self):
        rows = [trade_row({"p": "a"}, {"2026-01-01": 0.1}),
                trade_row({"p": "b"}, {"2026-01-01": 0.2}),
                trade_row({"p": "c"}, {"2026-01-01": 99.0}, sample="train")]
        ranked = si.rank(rows, min_trades=1)
        self.assertEqual([row["params"] for row in ranked], [{"p": "b"}, {"p": "a"}])
        self.assertEqual(si.select(rows, min_trades=1), {"p": "b"})

    def test_min_trades_excludes_the_noisy(self):
        rows = [trade_row({"p": "thin"}, {"2026-01-01": 5.0}),
                trade_row({"p": "solid"}, {"2026-01-01": 0.1, "2026-01-02": 0.1})]
        self.assertEqual(si.select(rows, min_trades=2), {"p": "solid"})
        self.assertIsNone(si.select(rows, min_trades=100))

    def test_ties_break_deterministically(self):
        rows = [trade_row({"p": "b"}, {"2026-01-01": 0.5}),
                trade_row({"p": "a"}, {"2026-01-01": 0.5})]
        self.assertEqual(si.select(rows, min_trades=1), {"p": "a"})
        self.assertEqual(si.select(list(reversed(rows)), min_trades=1), {"p": "a"})

    def test_candidate_rows_report_the_green_day_rate(self):
        candidates = si.ParamSpace({"x": [1]}).grid()
        rows = si.evaluate(candidates, WINDOW_LIST, FakeEvaluator())
        ranked = si.rank(rows, min_trades=1)
        self.assertEqual(set(ranked[0]), {"params", "mean_R", "n", "t",
                                          "green_day_rate"})
        pooled = {}
        for row in rows:
            if row["sample"] == "test":
                for day, value in row["day_sums"].items():
                    pooled[day] = pooled.get(day, 0.0) + value
        expected = sum(1 for value in pooled.values() if value > 0) / len(pooled)
        self.assertAlmostEqual(ranked[0]["green_day_rate"], expected)


class TestPromote(unittest.TestCase):
    def test_pure_noise_never_promotes(self):
        candidates = si.ParamSpace({"arm": [0, 1, 2]}).grid()
        rows = si.evaluate(candidates, WINDOW_LIST,
                           FakeEvaluator(sd=0.5, trades_per_day=3, days=6))
        ranked = si.rank(rows, min_trades=10)
        ok, reason = si.promote(ranked[-1]["params"], ranked[0]["params"],
                                rows, len(rows), min_trades=10)
        self.assertFalse(ok, reason)

    def test_genuine_edge_promotes(self):
        candidates = si.ParamSpace({"mu": [0.0, 0.8]}).grid()
        edges = {si.canonical(c): c["mu"] for c in candidates}
        rows = si.evaluate(candidates, WINDOW_LIST, FakeEvaluator(edges, sd=0.3))
        ok, reason = si.promote({"mu": 0.0}, {"mu": 0.8}, rows, len(rows),
                                min_trades=10)
        self.assertTrue(ok, reason)
        self.assertIn("clears", reason)

    def test_lucky_in_sample_is_refused(self):
        def evaluator(params, indices):
            rng = random.Random(f"{si.canonical(params)}|{indices}")
            if params["mode"] == "lucky":
                edge = 4.0 if tuple(indices) in TRAIN_RANGES else -0.3
            else:
                edge = 0.05
            return [{"day": f"2026-02-{d + 1:02d}", "R": rng.gauss(edge, 0.2)}
                    for d in range(5) for _ in range(4)]

        candidates = si.ParamSpace({"mode": ["lucky", "steady"]}).grid()
        rows = si.evaluate(candidates, WINDOW_LIST, evaluator)
        ok, reason = si.promote({"mode": "steady"}, {"mode": "lucky"}, rows,
                                len(rows), min_trades=10)
        self.assertFalse(ok)
        self.assertIn("in-sample", reason)

    def test_green_day_guard_refuses_a_better_mean(self):
        incumbent, challenger = {"arm": "old"}, {"arm": "new"}
        rows = incumbent_rows() + [
            trade_row(challenger, window_days(1, [(5, 1.0), (5, -0.05)]), window=1),
            trade_row(challenger, window_days(2, [(4, 1.0), (6, -0.05)]), window=2),
            trade_row(challenger, window_days(3, [(3, 1.0), (7, -0.05)]), window=3),
        ]
        # mean R 0.37 vs 0.05 and a large t, but green days 0.40 vs 0.50.
        ok, reason = si.promote(incumbent, challenger, rows, 30)
        self.assertFalse(ok)
        self.assertIn("green-day", reason)

    def test_improving_both_promotes(self):
        incumbent, challenger = {"arm": "old"}, {"arm": "new"}
        rows = incumbent_rows() + [
            trade_row(challenger, window_days(1, [(7, 0.5), (3, -0.2)]), window=1),
            trade_row(challenger, window_days(2, [(6, 0.5), (4, -0.2)]), window=2),
            trade_row(challenger, window_days(3, [(5, 0.5), (5, -0.2)]), window=3),
        ]
        ok, reason = si.promote(incumbent, challenger, rows, 30)
        self.assertTrue(ok, reason)

    def test_minimum_sample_refuses(self):
        thin = {"arm": "thin"}
        rows = incumbent_rows() + [
            trade_row(thin, window_days(1, [(3, 5.0)]), window=1)]
        ok, reason = si.promote({"arm": "old"}, thin, rows, 10)
        self.assertFalse(ok)
        self.assertIn("required", reason)

    def test_incumbent_must_be_measured(self):
        ok, reason = si.promote({"arm": "ghost"}, {"arm": "old"},
                                incumbent_rows(), 10)
        self.assertFalse(ok)
        self.assertIn("incumbent", reason)

    def test_challenger_must_be_measured(self):
        ok, reason = si.promote({"arm": "old"}, {"arm": "ghost"},
                                incumbent_rows(), 10)
        self.assertFalse(ok)
        self.assertIn("challenger", reason)

    def test_significance_refuses_a_volatile_mean(self):
        incumbent, challenger = {"arm": "old"}, {"arm": "jumpy"}
        # Incumbent green days are low on purpose, so only the t can refuse.
        rows = [trade_row(incumbent, window_days(w, [(2, 0.25), (8, 0.0)]),
                          window=w) for w in (1, 2, 3)] + [
            trade_row(challenger, window_days(1, [(1, 5.0)]), window=1),
            trade_row(challenger, window_days(2, [(1, -2.0)]), window=2),
            trade_row(challenger, window_days(3, [(1, -2.4)]), window=3),
        ]
        ok, reason = si.promote(incumbent, challenger, rows, 10, min_trades=3)
        self.assertFalse(ok)
        self.assertIn("Bonferroni", reason)

    def test_missing_days_refuses(self):
        plain = {"arm": "plain"}
        row = {"window": 1, "params": plain, "sample": "test", "mean_R": 1.0,
               "n": 10, "spec_hash": si.spec_hash(plain), "day_sums": {}}
        ok, reason = si.promote({"arm": "old"}, plain, incumbent_rows() + [row], 10,
                                min_trades=5)
        self.assertFalse(ok)
        self.assertIn("day", reason)


EVAL_MODULE = """
def evaluate(params, indices):
    start, _end = indices
    out = []
    for d in range(4):
        for _ in range(3):
            out.append({"day": f"2026-05-{d + 1:02d}",
                        "R": params["mu"] + start / 1000.0 + d * 0.01})
    return out
"""


class TestCli(unittest.TestCase):
    def run_main(self, argv):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = si.main(argv)
        return code, stdout.getvalue(), stderr.getvalue()

    def test_refuses_without_an_evaluator(self):
        with tempfile.TemporaryDirectory() as tmp:
            space = Path(tmp) / "space.json"
            space.write_text(json.dumps({"mu": [0.0, 1.0]}), encoding="utf-8")
            out = Path(tmp) / "trials.jsonl"
            code, _, stderr = self.run_main(
                ["--space", str(space), "--out", str(out), "--report"])
            self.assertEqual(code, 2)
            self.assertIn("evaluator", stderr)
            self.assertFalse(out.exists())

    def test_refuses_an_unknown_evaluator(self):
        with tempfile.TemporaryDirectory() as tmp:
            space = Path(tmp) / "space.json"
            space.write_text(json.dumps({"mu": [0.0]}), encoding="utf-8")
            out = Path(tmp) / "trials.jsonl"
            code, _, stderr = self.run_main(
                ["--space", str(space), "--out", str(out),
                 "--evaluator", "no_such_module_anywhere:evaluate", "--bars", "240"])
            self.assertEqual(code, 2)
            self.assertIn("refused", stderr)

    def test_runs_with_an_injected_evaluator(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "fake_eval.py").write_text(EVAL_MODULE, encoding="utf-8")
            space = Path(tmp) / "space.json"
            space.write_text(json.dumps({"mu": [0.0, 1.0]}), encoding="utf-8")
            out = Path(tmp) / "trials.jsonl"
            sys.path.insert(0, tmp)
            try:
                code, stdout, stderr = self.run_main(
                    ["--space", str(space), "--out", str(out), "--report",
                     "--evaluator", "fake_eval:evaluate", "--bars", "240",
                     "--windows", "3", "--lookahead", "2",
                     "--incumbent", json.dumps({"mu": 0.0}),
                     "--trials-cumulative", "12"])
            finally:
                sys.path.remove(tmp)
                sys.modules.pop("fake_eval", None)
            self.assertEqual(code, 0, stderr)
            self.assertIn("trials=12", stdout)
            self.assertIn("mean_R", stdout)
            self.assertRegex(stdout, r"(?m)^(PROMOTE|REFUSE) ")
            self.assertEqual(len(si.read_trials(out)), 12)


class TestDeterminism(unittest.TestCase):
    def test_evaluate_is_deterministic(self):
        candidates = si.ParamSpace({"x": [2, 1], "y": [0.5]}).grid()
        first = si.evaluate(candidates, WINDOW_LIST, FakeEvaluator())
        second = si.evaluate(candidates, WINDOW_LIST, FakeEvaluator())
        self.assertEqual(first, second)


if __name__ == "__main__":
    unittest.main()
