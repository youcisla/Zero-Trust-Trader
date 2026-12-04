"""The stability grid is the local neighbourhood, not the whole parameter space."""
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

import tools.stability as st  # noqa: E402


def fake_analyse(*args, **kwargs):
    return {"history": {"n_decided": 10, "avg_R": 0.1},
            "significance": {"gate": "z", "z": 2.5, "passes_corrected": False}}


class TheStabilityGrid(unittest.TestCase):
    def test_cells_is_the_cartesian_product_of_the_chosen_dims(self):
        self.assertEqual(len(st.cells(["donchian"])), 3)
        self.assertEqual(len(st.cells(["donchian", "atr"])), 9)
        self.assertIn({"donchian": 25, "atr": 2.0}, st.cells(["donchian", "atr"]))

    def test_every_cell_runs_once_per_candidate(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "tier3.json"
            path.write_text(json.dumps({"results": [
                {"symbol": "EURUSD", "strategy": "donchian"}]}), encoding="utf-8")
            with unittest.mock.patch.object(st.tm, "analyse", side_effect=fake_analyse) as ana, \
                 unittest.mock.patch.object(st.research_ledger, "LOG",
                                            pathlib.Path(d) / "research_history.log"):
                code = st.main(["--tier3", str(path), "--dims", "donchian,atr"])
        self.assertEqual(code, 0)
        self.assertEqual(ana.call_count, 9)

    def test_an_unknown_dimension_is_refused(self):
        with tempfile.TemporaryDirectory() as d, \
             unittest.mock.patch.object(st.research_ledger, "LOG",
                                        pathlib.Path(d) / "research_history.log"):
            self.assertNotEqual(st.main(["--dims", "donchian,sharpe"]), 0)

    def test_an_empty_artifact_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "tier3.json"
            path.write_text(json.dumps({"results": []}), encoding="utf-8")
            with unittest.mock.patch.object(st.research_ledger, "LOG",
                                            pathlib.Path(d) / "research_history.log"):
                self.assertNotEqual(st.main(["--tier3", str(path)]), 0)


if __name__ == "__main__":
    unittest.main()
