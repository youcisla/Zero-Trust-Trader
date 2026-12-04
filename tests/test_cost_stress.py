"""The stress grid covers every shortlist entry once per cost cell."""
from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest
import unittest.mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import tools.cost_stress as cs  # noqa: E402


def fake_analyse(*args, **kwargs):
    assert not kwargs["slippage_in_spreads"] < 0
    return {"history": {"n_decided": 10, "avg_R": 0.1},
            "significance": {"gate": "z", "z": 2.5, "z_crit_bonferroni": 3.0,
                             "passes_corrected": False}}


class TheStressGrid(unittest.TestCase):
    def test_scenarios_is_the_cartesian_grid(self):
        self.assertEqual(cs.scenarios([0.5, 1], [0, 1]),
                         [(0.5, 0), (0.5, 1), (1, 0), (1, 1)])

    def test_each_cell_runs_once_per_shortlist_entry(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "tier3.json"
            path.write_text(json.dumps({"results": [
                {"symbol": "EURUSD", "strategy": "donchian"},
                {"symbol": "XAUUSD", "strategy": "rsi"}]}), encoding="utf-8")
            with unittest.mock.patch.object(cs.tm, "analyse", side_effect=fake_analyse) as ana, \
                 unittest.mock.patch.object(cs.research_ledger, "LOG",
                                            pathlib.Path(d) / "research_history.log"):
                code = cs.main(["--tier3", str(path), "--scales", "0.5,2",
                                "--slippage-spreads", "0"])
        self.assertEqual(code, 0)
        self.assertEqual(ana.call_count, 4)
        self.assertEqual({c.kwargs["spread_scale"] for c in ana.call_args_list},
                         {0.5, 2.0})

    def test_an_artifact_with_no_results_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "tier3.json"
            path.write_text(json.dumps({"results": []}), encoding="utf-8")
            with unittest.mock.patch.object(cs.research_ledger, "LOG",
                                            pathlib.Path(d) / "research_history.log"):
                self.assertNotEqual(cs.main(["--tier3", str(path)]), 0)


if __name__ == "__main__":
    unittest.main()
