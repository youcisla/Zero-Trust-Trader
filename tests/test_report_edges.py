"""Edge cases in report.py: disagreeing evidence, missing blocks, and the writer.

The two neighbouring files prove the happy path and the legibility rules; this
one pins the branches between them -- a survivor whose gate evidence is absent,
contradictory or non-finite, every gate combination a card can draw, and the
file the CLI writes.
"""

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import report


def _row(
    symbol="FIXTURE",
    *,
    gate="t",
    passes_corrected=True,
    passes_permutation=True,
    mean_R=0.1,
):
    return {
        "symbol": symbol,
        "strategy": "fixture",
        "rule": "fixture rule",
        "significance": {
            "gate": gate,
            "t_stat_R": 5.0,
            "z": 8.0,
            "t_crit": 2.1,
            "z_crit_bonferroni": 4.5,
            "passes_corrected": passes_corrected,
            "passes_naive": passes_corrected,
            "n_tests": 1234,
        },
        "permutation": {
            "passes": passes_permutation,
            "p_value": 0.01,
            "permutations": 1000,
            "null_z_mean": 0.2,
        },
        "history": {
            "avg_R": mean_R,
            "n_decided": 40,
            "win_rate": 0.25,
            "max_drawdown_R": -3.1,
        },
    }


def _doc(results, survivors=("FIXTURE",), **extra):
    doc = {
        "scan_id": "fixture",
        "generated_utc": "2026-11-14T00:00:00+00:00",
        "stood_down": False,
        "survivors": list(survivors),
        "trials_cumulative": 2305,
        "z_crit_corrected": 4.5,
        "permutations": 1000,
        "results": results,
    }
    doc.update(extra)
    return doc


class TestEsc(unittest.TestCase):
    def test_none_renders_as_the_missing_value_mark(self):
        self.assertEqual(report.esc(None), "—")

    def test_markup_is_escaped_not_rendered(self):
        self.assertEqual(
            report.esc('<b class="x">&</b>'),
            "&lt;b class=&quot;x&quot;&gt;&amp;&lt;/b&gt;",
        )


class TestVerifiedSurvivors(unittest.TestCase):
    def test_a_clean_row_is_verified(self):
        self.assertEqual(report.verified_survivors(_doc([_row()])), ["FIXTURE"])

    def test_missing_significance_verdict_is_not_verified(self):
        row = _row()
        del row["significance"]["passes_corrected"]
        self.assertEqual(report.verified_survivors(_doc([row])), [])

    def test_a_failing_permutation_contradicts_a_passing_z(self):
        row = _row(passes_permutation=False)
        self.assertEqual(report.verified_survivors(_doc([row])), [])

    def test_nan_infinite_and_boolean_mean_r_are_refused(self):
        for mean in (float("nan"), float("inf"), float("-inf"), True, False):
            with self.subTest(mean=mean):
                self.assertEqual(
                    report.verified_survivors(_doc([_row(mean_R=mean)])), []
                )

    def test_non_positive_or_missing_mean_r_is_refused(self):
        for mean in (0, -0.1, None, "0.1"):
            with self.subTest(mean=mean):
                self.assertEqual(
                    report.verified_survivors(_doc([_row(mean_R=mean)])), []
                )

    def test_non_row_and_other_symbol_entries_are_skipped(self):
        other = _row(symbol="OTHER")
        doc = _doc([None, "garbage", other, _row()])
        self.assertEqual(report.verified_survivors(doc), ["FIXTURE"])

    def test_missing_survivors_or_results_is_empty(self):
        doc = _doc([_row()])
        doc.pop("survivors")
        self.assertEqual(report.verified_survivors(doc), [])
        doc = _doc([_row()])
        doc.pop("results")
        self.assertEqual(report.verified_survivors(doc), [])


class TestVerdictBlock(unittest.TestCase):
    def test_a_stand_down_is_named_and_never_upgraded(self):
        title, cls, note = report.verdict_block(_doc([_row()], stood_down=True))
        self.assertEqual((title, cls), ("STAND DOWN", "down"))
        self.assertIn("Standing down is the result", note)

    def test_no_survivor_is_unknown_not_a_proposal(self):
        title, cls, _ = report.verdict_block(_doc([], survivors=()))
        self.assertEqual((title, cls), ("UNKNOWN", "down"))

    def test_a_survivor_with_disagreeing_evidence_is_unknown(self):
        title, cls, _ = report.verdict_block(_doc([_row(passes_permutation=False)]))
        self.assertEqual((title, cls), ("UNKNOWN", "down"))

    def test_a_fully_verified_survivor_is_a_proposal_that_names_it(self):
        title, cls, note = report.verdict_block(_doc([_row()]))
        self.assertEqual((title, cls), ("PROPOSAL", "up"))
        self.assertIn("FIXTURE", note)
        self.assertIn("approval a human types", note)

    def test_the_proposal_escapes_the_symbol(self):
        row = _row(symbol="<A&B>")
        title, _, note = report.verdict_block(_doc([row], survivors=("<A&B>",)))
        self.assertEqual(title, "PROPOSAL")
        self.assertIn("&lt;A&amp;B&gt;", note)
        self.assertNotIn("<A&B>", note)


class TestCandidateCard(unittest.TestCase):
    def test_both_gates_cleared(self):
        card = report.candidate_card(_row())
        self.assertIn("both gates cleared", card)
        self.assertIn('class="tag ok"', card)
        self.assertEqual(card.count(">passed<"), 2)

    def test_only_the_corrected_gate_passes(self):
        card = report.candidate_card(_row(passes_permutation=False))
        self.assertIn("rejected", card)
        self.assertIn('class="tag no"', card)
        self.assertEqual(card.count(">passed<"), 1)
        self.assertEqual(card.count(">failed<"), 1)

    def test_only_the_permutation_gate_passes(self):
        card = report.candidate_card(_row(passes_corrected=False))
        self.assertIn("rejected", card)
        self.assertIn("one gate held", card)
        self.assertEqual(card.count(">passed<"), 1)
        self.assertEqual(card.count(">failed<"), 1)

    def test_a_missing_permutation_block_is_a_failed_gate_not_a_crash(self):
        row = _row()
        row.pop("permutation")
        card = report.candidate_card(row)
        self.assertIn("rejected", card)
        self.assertIn("permutation p = —", card)
        self.assertIn("over — random-entry runs", card)

    def test_a_missing_significance_block_falls_back_to_the_z_gate(self):
        row = _row()
        row.pop("significance")
        card = report.candidate_card(row)
        self.assertIn("z = — against a corrected bar of —", card)
        self.assertIn("A naive 1.96 test would have said fail", card)

    def test_each_gate_reads_its_own_statistic_and_bar(self):
        self.assertIn(
            "t = 5.0 against a corrected bar of 2.1",
            report.candidate_card(_row(gate="t")),
        )
        self.assertIn(
            "z = 8.0 against a corrected bar of 4.5",
            report.candidate_card(_row(gate="z")),
        )

    def test_a_missing_win_rate_renders_unknown_not_a_percent(self):
        row = _row()
        row["history"] = {"avg_R": 0.1, "n_decided": 0}
        self.assertIn("<b>—</b><span>win rate</span>", report.candidate_card(row))

    def test_markup_in_a_field_is_escaped(self):
        card = report.candidate_card(_row(symbol="<script>"))
        self.assertIn("&lt;script&gt;", card)
        self.assertNotIn("<script>", card)


class TestPct(unittest.TestCase):
    def test_numbers_become_one_decimal_percentages(self):
        self.assertEqual(report._pct(0.25), "25.0%")
        self.assertEqual(report._pct(0), "0.0%")

    def test_non_numbers_are_none_so_the_caller_prints_unknown(self):
        for value in (None, "25%", [], {}, object()):
            with self.subTest(value=value):
                self.assertIsNone(report._pct(value))


class TestRender(unittest.TestCase):
    def test_no_results_says_nothing_reached_the_deep_pass(self):
        html = report.render(_doc([]), Path("tier3_results.json"))
        self.assertIn("No candidate reached the deep pass", html)
        self.assertIn("UNKNOWN", html)
        self.assertIn("tier3_results.json", html)

    def test_a_verified_survivor_renders_a_proposal_banner(self):
        html = report.render(_doc([_row()]), Path("tier3_results.json"))
        self.assertIn('<div class="banner up"><b>PROPOSAL</b>', html)
        self.assertIn("FIXTURE", html)

    def test_a_survivor_whose_evidence_disagrees_renders_unknown(self):
        html = report.render(_doc([_row(passes_permutation=False)]), Path("x.json"))
        self.assertIn('<div class="banner down"><b>UNKNOWN</b>', html)

    def test_provenance_falls_back_top_level_then_nested_then_not_recorded(self):
        doc = _doc([])
        doc["provenance"] = {"source_revision": "abc123"}
        self.assertIn("abc123", report.render(doc, Path("x.json")))
        doc["source_revision"] = "def456"
        html = report.render(doc, Path("x.json"))
        self.assertIn("def456", html)
        self.assertNotIn("abc123", html)
        doc.pop("source_revision")
        doc.pop("provenance")
        self.assertIn("not recorded", report.render(doc, Path("x.json")))

    def test_a_historical_document_says_its_scan_id_is_unknown(self):
        doc = _doc([])
        doc.pop("scan_id")
        self.assertIn("historical / unknown", report.render(doc, Path("x.json")))


class TestWriteReport(unittest.TestCase):
    def test_it_writes_a_stamped_html_file_into_the_output_dir(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src = root / "tier3_results.json"
            src.write_text(json.dumps(_doc([_row()])), encoding="utf-8")
            out_dir = root / "reports"
            with mock.patch.object(report, "OUT_DIR", out_dir):
                out = report.write_report(src)
            self.assertEqual(out.parent, out_dir)
            self.assertRegex(out.name, r"^run-\d{8}-\d{6}\.html$")
            raw = out.read_bytes()
            self.assertIn(b"<!doctype html>", raw)
            self.assertIn(b"tier3_results.json", raw)
            self.assertNotIn(b"\r\n", raw)


class TestMain(unittest.TestCase):
    def test_a_missing_results_file_is_an_error_without_a_traceback(self):
        with tempfile.TemporaryDirectory() as directory:
            missing = Path(directory) / "nope.json"
            out = io.StringIO()
            with (
                mock.patch.object(report, "SRC", missing),
                mock.patch("sys.argv", ["report.py"]),
                contextlib.redirect_stdout(out),
            ):
                self.assertEqual(report.main(), 1)
            self.assertIn(f"no results file at {missing}", out.getvalue())

    def test_the_default_source_is_rendered_and_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src = root / "tier3_results.json"
            src.write_text(json.dumps(_doc([_row()])), encoding="utf-8")
            out = io.StringIO()
            with (
                mock.patch.object(report, "SRC", src),
                mock.patch.object(report, "OUT_DIR", root / "reports"),
                mock.patch("sys.argv", ["report.py"]),
                contextlib.redirect_stdout(out),
            ):
                self.assertEqual(report.main(), 0)
            self.assertIn("wrote", out.getvalue())
            self.assertIn("bytes)", out.getvalue())

    def test_an_explicit_argument_overrides_the_default_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src = root / "other.json"
            src.write_text(json.dumps(_doc([])), encoding="utf-8")
            out = io.StringIO()
            with (
                mock.patch.object(report, "SRC", root / "unused.json"),
                mock.patch.object(report, "OUT_DIR", root / "reports"),
                mock.patch("sys.argv", ["report.py", str(src)]),
                contextlib.redirect_stdout(out),
            ):
                self.assertEqual(report.main(), 0)
            self.assertIn("wrote", out.getvalue())


if __name__ == "__main__":
    unittest.main()
