"""Edge shapes for the daily funnel report; no terminal and no real ledger.

Complements tests/test_reporting.py: that file pins the winner path and the
refusals around it. This one walks the ledger tail reader, every branch of
why_failed(), and each artifact shape main() can meet -- empty deep tier,
stand-down summary, full listing, stale and unverifiable evidence -- asserting
the exit code and the rendered section for each.
"""

from __future__ import annotations

import contextlib
import io
import json
import runpy
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import report_funnel


def stamp(hours: float = 0) -> str:
    """An ISO UTC timestamp offset from now, tz-aware."""
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat()


def ledger(scan_id: str = "fixture", verdict: str = "PROPOSAL") -> str:
    return (
        f"2026-11-10T14:00:00Z | universe=1 tested=1 total_tests=100 "
        f"trials=100 cumulative=2305 scan_id={scan_id} | {verdict}\n"
    )


def row(
    symbol: str = "FIXTURE",
    strategy: str = "donchian",
    gate: str = "z",
    z: float = 4.6,
    t_stat: float | None = None,
    p: float = 0.01,
    passes_corrected: bool = True,
    passes_naive: bool = True,
    mean_R: float = 0.1,
    n: int = 40,
    win: float = 0.25,
    maxdd: float = -3.1,
    permutation="default",
    with_gate: bool = True,
) -> dict:
    """One tier-3 result row; every field valid unless the test overrides it."""
    sig = {
        "z": z,
        "passes_corrected": passes_corrected,
        "passes_naive": passes_naive,
        "z_crit_bonferroni": 4.5,
    }
    if with_gate:
        sig["gate"] = gate
    if t_stat is not None:
        sig["t_stat_R"] = t_stat
    if permutation == "default":
        permutation = {"passes": True, "p_value": p}
    return {
        "symbol": symbol,
        "strategy": strategy,
        "significance": sig,
        "permutation": permutation,
        "history": {
            "avg_R": mean_R,
            "n_decided": n,
            "win_rate": win,
            "max_drawdown_R": maxdd,
        },
        "current": {
            "side": "long",
            "proposed_entry": 1.1,
            "proposed_stop": 1.09,
            "risk": 0.01,
        },
        "tier2": {"class": "FX", "spread_pct_atr": 1.5},
    }


def stage(
    scan_id: str = "fixture",
    when="default",
    stood_down: bool = False,
    survivors="default",
    results="default",
    **overrides,
) -> dict:
    doc = {
        "scan_id": scan_id,
        "generated_utc": stamp() if when == "default" else when,
        "stood_down": stood_down,
        "survivors": ["FIXTURE"] if survivors == "default" else survivors,
        "trials_declared": 100,
        "trials_cumulative": 2305,
        "z_crit_corrected": 4.5,
        "results": [row()] if results == "default" else results,
    }
    doc.update(overrides)
    return doc


class _Base(unittest.TestCase):
    def _run(self, ledger_text=None, doc=None, raw_doc=None, argv=()):
        """Run main() against a temp ledger and artifact, return (rc, stdout)."""
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            log = root / "funnel_history.log"
            artifact = root / "tier3_results.json"
            if ledger_text is not None:
                log.write_text(ledger_text, encoding="utf-8")
            if raw_doc is not None:
                artifact.write_text(raw_doc, encoding="utf-8")
            elif doc is not None:
                artifact.write_text(json.dumps(doc), encoding="utf-8")
            out = io.StringIO()
            with (
                mock.patch.object(report_funnel, "LOG", log),
                mock.patch.object(report_funnel, "T3", artifact),
                mock.patch("sys.argv", ["report_funnel.py", *argv]),
                contextlib.redirect_stdout(out),
            ):
                rc = report_funnel.main()
            return rc, out.getvalue()


class TestLastRunSelection(unittest.TestCase):
    """The ledger is append-only and unbounded; only its tail may be read."""

    def _last_run(self, content):
        with tempfile.TemporaryDirectory() as d:
            log = Path(d) / "funnel_history.log"
            if content is not None:
                if isinstance(content, bytes):
                    log.write_bytes(content)
                else:
                    log.write_text(content, encoding="utf-8")
            with mock.patch.object(report_funnel, "LOG", log):
                return report_funnel.last_run()

    def test_a_missing_ledger_has_no_last_run(self):
        self.assertIsNone(self._last_run(None))

    def test_a_blank_ledger_has_no_last_run(self):
        self.assertIsNone(self._last_run("\n   \n\t\n"))

    def test_the_newest_nonblank_row_wins(self):
        self.assertEqual(self._last_run("first\nsecond\n\n  \n"), "second")

    def test_a_ledger_larger_than_the_tail_window_still_finds_the_newest_row(self):
        content = "x" * 20_000 + "\n" + "older\n" + "newest scan_id=fixture\n"
        self.assertGreater(len(content), 16384)
        self.assertEqual(self._last_run(content), "newest scan_id=fixture")

    def test_invalid_utf8_is_replaced_not_fatal(self):
        self.assertEqual(self._last_run(b"caf\xe9 | FAILED\n"), "caf\ufffd | FAILED")


class TestWhyFailed(unittest.TestCase):
    """Each refusal sentence names the gate, the number and the bar it missed."""

    def test_a_permutation_rejection_is_named_before_the_z_story(self):
        r = row(
            gate="t", z=8.0, t_stat=5.0, permutation={"passes": False, "p_value": 0.2}
        )
        text = report_funnel.why_failed(r)
        self.assertIn("cleared the 4.50 t bar", text)
        self.assertIn("permutation test says p=0.2", text)

    def test_a_naive_pass_that_misses_the_corrected_bar_is_explained(self):
        r = row(gate="z", z=2.5, passes_naive=True, passes_corrected=False)
        self.assertIn(
            "beats a naive 1.96 but not the corrected 4.50", report_funnel.why_failed(r)
        )

    def test_a_negative_statistic_says_positive_evidence_is_absent(self):
        r = row(z=-1.0, passes_naive=False, passes_corrected=False)
        self.assertIn("is negative", report_funnel.why_failed(r))

    def test_a_weak_positive_statistic_names_the_bar_it_missed(self):
        r = row(z=1.0, passes_naive=False, passes_corrected=False)
        self.assertIn(
            "does not establish an edge against the 4.50 bar",
            report_funnel.why_failed(r),
        )

    def test_the_t_gate_prefers_its_own_critical_value(self):
        r = row(gate="t", z=9.0, t_stat=3.0, passes_naive=False, passes_corrected=False)
        r["significance"]["t_crit"] = 3.8
        text = report_funnel.why_failed(r)
        self.assertIn("t=+3.00", text)
        self.assertIn("3.80", text)

    def test_a_permutation_that_did_not_reject_is_not_blamed(self):
        for permutation in ({"passes": True, "p_value": 0.01}, {"p_value": 0.01}, None):
            with self.subTest(permutation=permutation):
                r = row(
                    z=2.0,
                    passes_naive=False,
                    passes_corrected=False,
                    permutation=permutation,
                )
                self.assertNotIn("permutation", report_funnel.why_failed(r))


class TestEntryStates(_Base):
    """Every way main() can end, with its exit code and its one-line message."""

    def test_an_empty_ledger_is_an_error_exit_with_a_plain_message(self):
        rc, text = self._run(ledger_text="")
        self.assertEqual(rc, 2)
        self.assertIn("no runs logged yet", text)

    def test_a_missing_ledger_is_the_same_state_as_an_empty_one(self):
        rc, text = self._run()
        self.assertEqual(rc, 2)
        self.assertIn("no runs logged yet", text)

    def test_an_unreadable_ledger_is_reported_not_raised(self):
        # A directory: exists() is true, open() raises OSError.
        with tempfile.TemporaryDirectory() as d:
            out = io.StringIO()
            with (
                mock.patch.object(report_funnel, "LOG", Path(d)),
                mock.patch("sys.argv", ["report_funnel.py"]),
                contextlib.redirect_stdout(out),
            ):
                rc = report_funnel.main()
            self.assertEqual(rc, 2)
            self.assertIn("ledger is unreadable", out.getvalue())

    def test_a_failed_row_reports_the_stamp_and_the_reason(self):
        rc, text = self._run(
            ledger_text="2026-11-10T14:00:00Z | FAILED terminal disconnected\n"
        )
        self.assertEqual(rc, 2)
        self.assertIn("FAILED at 2026-11-10T14:00:00Z", text)
        self.assertIn("terminal disconnected", text)

    def test_a_failed_row_is_truncated_to_one_readable_line(self):
        rc, text = self._run(ledger_text=f"2026-11-10T14:00:00Z | FAILED {'x' * 500}\n")
        self.assertEqual(rc, 2)
        self.assertEqual(len(text.split(": ", 1)[1].strip()), 200)

    def test_a_missing_stage_artifact_is_unreadable_not_a_ticket(self):
        rc, text = self._run(ledger_text=ledger())
        self.assertEqual(rc, 2)
        self.assertIn("tier3_results.json is unreadable", text)

    def test_malformed_json_is_unreadable(self):
        rc, text = self._run(ledger_text=ledger(), raw_doc="{not json")
        self.assertEqual(rc, 2)
        self.assertIn("tier3_results.json is unreadable", text)

    def test_a_non_object_artifact_is_refused_as_mismatched_evidence(self):
        rc, text = self._run(ledger_text=ledger(), raw_doc=json.dumps([1, 2]))
        self.assertEqual(rc, 2)
        self.assertIn("historical or mismatched", text)

    def test_a_ledger_row_without_a_scan_id_is_refused_as_mismatched(self):
        rc, text = self._run(
            ledger_text="2026-11-10T14:00:00Z | universe=1 tested=1\n", doc=stage()
        )
        self.assertEqual(rc, 2)
        self.assertIn("historical or mismatched", text)

    def test_a_future_timestamp_is_unverifiable(self):
        rc, text = self._run(ledger_text=ledger(), doc=stage(when=stamp(0.5)))
        self.assertEqual(rc, 2)
        self.assertIn("timestamp unverifiable", text)

    def test_a_numeric_timestamp_is_unverifiable_not_a_crash(self):
        rc, text = self._run(ledger_text=ledger(), doc=stage(when=12345))
        self.assertEqual(rc, 2)
        self.assertIn("timestamp unverifiable", text)

    def test_a_stale_artifact_is_labelled_and_not_reported_as_current(self):
        rc, text = self._run(ledger_text=ledger(), doc=stage(when=stamp(-5)))
        self.assertEqual(rc, 2)
        self.assertIn("[STALE", text)
        self.assertIn("5h old", text)
        self.assertIn("historical evidence only", text)

    def test_a_naive_stamp_is_read_as_utc_when_it_is_fresh(self):
        naive = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
        rc, text = self._run(ledger_text=ledger(), doc=stage(when=naive))
        self.assertEqual(rc, 0, text)
        self.assertIn("MT5 FUNNEL WINNER", text)


class TestProposalEvidence(_Base):
    """A survivor is a proposal only while every gate still agrees with it."""

    def test_each_contradiction_between_survivor_and_evidence_refuses(self):
        mutations = (
            lambda r: r["significance"].update(passes_corrected=False),
            lambda r: r.update(permutation={"passes": False, "p_value": 0.2}),
            lambda r: r["history"].update(avg_R=-0.1),
            lambda r: r["history"].update(avg_R=float("nan")),
        )
        for mutate in mutations:
            with self.subTest(mutate=mutate):
                r = row()
                mutate(r)
                rc, text = self._run(ledger_text=ledger(), doc=stage(results=[r]))
                self.assertEqual(rc, 2, text)
                self.assertIn("contradicts gate/positive-return evidence", text)

    def test_a_winner_missing_from_results_is_flagged_for_a_human(self):
        # verified_survivors can only return symbols it found in results, so the
        # defensive branch needs the gate verdict to disagree with the rows.
        doc = stage(results=[row(symbol="OTHER")])
        with mock.patch("report.verified_survivors", return_value=["FIXTURE"]):
            rc, text = self._run(ledger_text=ledger(), doc=doc)
        self.assertEqual(rc, 0, text)
        self.assertIn("Winner FIXTURE reported but absent from results", text)

    def test_the_winner_ticket_renders_every_section(self):
        rc, text = self._run(
            ledger_text=ledger(),
            doc=stage(
                results=[row(gate="z", z=5.2, p=0.01, n=40, win=0.25, maxdd=-3.1)]
            ),
        )
        self.assertEqual(rc, 0, text)
        self.assertIn("MT5 FUNNEL WINNER — FIXTURE/donchian", text)
        self.assertIn("Side        LONG", text)
        self.assertIn("Lot         0.01", text)
        self.assertIn("Entry       1.1", text)
        self.assertIn("Stop        1.09", text)
        self.assertIn("Exit policy protective trailing", text)
        self.assertIn("Risk        0.01 per unit at FX spread 1.5% of ATR", text)
        self.assertIn("Max loss    unknown", text)
        self.assertIn("Evidence    z=+5.20 vs corrected 4.50", text)
        self.assertIn("perm p=0.01", text)
        self.assertIn("n=40", text)
        self.assertIn("win 25.0%", text)
        self.assertIn("maxDD -3.10R", text)
        self.assertIn("Trials      100 this scan; 2305 cumulative", text)
        self.assertIn("ACTION", text)

    def test_a_t_gate_ticket_uses_the_t_critical_value(self):
        r = row(gate="t", z=9.0, t_stat=5.0)
        r["significance"]["t_crit"] = 3.8
        rc, text = self._run(ledger_text=ledger(), doc=stage(results=[r]))
        self.assertEqual(rc, 0, text)
        self.assertIn("Evidence    t=+5.00 vs corrected 3.80", text)


class TestStandDownRendering(_Base):
    """The other artifact kind: no survivor, and either no rows or a ranking."""

    def test_an_empty_deep_tier_is_a_clean_stand_down(self):
        rc, text = self._run(
            ledger_text=ledger(), doc=stage(stood_down=True, survivors=[], results=[])
        )
        self.assertEqual(rc, 0)
        self.assertIn("stood down before the deep tier", text)

    def test_stood_down_wins_over_a_leftover_survivor_list(self):
        rc, text = self._run(
            ledger_text=ledger(), doc=stage(stood_down=True, survivors=["FIXTURE"])
        )
        self.assertEqual(rc, 0)
        self.assertIn("STAND DOWN", text)
        self.assertNotIn("WINNER", text)

    def test_the_stand_down_summary_names_the_best_candidate(self):
        rows = [row(symbol="WEAK", z=2.0), row(symbol="STRONG", z=3.4)]
        rc, text = self._run(
            ledger_text=ledger(), doc=stage(stood_down=True, survivors=[], results=rows)
        )
        self.assertEqual(rc, 0, text)
        self.assertIn("STAND DOWN", text)
        self.assertIn("2 candidates deep-tested", text)
        self.assertIn("100 scan trials, 2305 cumulative, z bar 4.50", text)
        self.assertIn("Best candidate STRONG/donchian", text)

    def test_the_best_candidate_is_chosen_by_its_own_gate_metric(self):
        rows = [
            row(symbol="ZGATE", gate="z", z=3.0),
            row(symbol="TGATE", gate="t", z=1.0, t_stat=4.0),
        ]
        rc, text = self._run(
            ledger_text=ledger(), doc=stage(stood_down=True, survivors=[], results=rows)
        )
        self.assertEqual(rc, 0, text)
        self.assertIn("Best candidate TGATE", text)

    def test_full_lists_every_candidate_sorted_by_metric(self):
        rows = [
            row(symbol="A", gate="z", z=1.0, permutation=None),
            row(symbol="B", gate="t", t_stat=5.0),
            row(symbol="C", gate="z", z=3.0, with_gate=False),
        ]
        rc, text = self._run(
            ledger_text=ledger(),
            doc=stage(stood_down=True, survivors=[], results=rows),
            argv=["--full"],
        )
        self.assertEqual(rc, 0, text)
        self.assertIn("All tested:", text)
        listed = [
            ln.split()[0].split("/")[0]
            for ln in text.splitlines()
            if ln.startswith("  ")
        ]
        self.assertEqual(listed, ["B", "C", "A"])
        self.assertIn("p nan", text)  # A carries no permutation block
        self.assertIn("n   40", text)


class TestScriptEntry(unittest.TestCase):
    def test_running_as_a_script_exits_through_argparse(self):
        # An unknown option stops before the ledger or the terminal is touched.
        with (
            mock.patch("sys.argv", ["report_funnel.py", "--no-such-option"]),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            with self.assertRaises(SystemExit) as caught:
                runpy.run_path(report_funnel.__file__, run_name="__main__")
        self.assertEqual(caught.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
