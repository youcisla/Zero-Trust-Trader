"""Edge and refusal paths of tier3_deep._main and its two outer guards.

The gate arithmetic lives in test_tier3_gates, the empty-shortlist accounting in
test_tier3_empty, the locked knobs in test_gate_immutability and the real-ledger
refusals in test_audit_statistics. This file covers what those leave: the
horizon refusal, the CLI validation refusals, the ledger states tier3_deep must
refuse (or merely report), the no-candidate payload, a candidate whose
analyse() returns None, the correlation filter and survivor ordering.

Offline: tm.analyse and the marketdata entry points are patched, and
HERE/OUT/TIER2 point into a temporary directory, so nothing is written into the
tree and no terminal is touched.
"""

from __future__ import annotations

import contextlib
import io
import json
import pathlib
import sys
import tempfile
import types
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import _mt5stub  # noqa: E402

_mt5stub.install()

import strategy_spec  # noqa: E402
import tier3_deep as t3  # noqa: E402
import timemachine_mt5 as tm  # noqa: E402
import trials_total as tt  # noqa: E402


def doc(symbol: str, *, z: float = 3.0, t: float = 2.0, gate: str = "z",
        naive: bool = True, corrected: bool = True, perm: bool = True,
        strategy: str = "donchian") -> dict:
    """The shape tm.analyse returns, with every field the report line reads."""
    return {
        "symbol": symbol,
        "strategy": strategy,
        "history": {"occurrences": 60, "n_decided": 50, "win_rate": 0.42,
                    "avg_R": 0.15, "max_drawdown_R": -2.5},
        "significance": {"passes_naive": naive, "passes_corrected": corrected,
                         "z": z, "t_stat_R": t, "gate": gate},
        "permutation": {"passes": perm, "p_value": 0.01 if perm else 0.40},
    }


class _MainCase(unittest.TestCase):
    """Run tier3_deep._main offline, against temp paths, with the gates stubbed."""

    def run_main(self, tier2: dict | None, argv: list[str] = (), *,
                 docs: list | None = None, verify: tuple = ("ok", "fixture"),
                 refuses: bool | None = None, required=100,
                 correlation=None, report=None) -> types.SimpleNamespace:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = pathlib.Path(tmp.name)
        src = root / "tier2_candidates.json"
        if tier2 is not None:
            src.write_text(json.dumps(tier2), encoding="utf-8")
        out = root / "tier3_results.json"
        logged: list[dict] = []

        def capture_log(source, payload):
            logged.append({"payload": payload, "artifact_existed": out.exists()})

        analyse = mock.MagicMock(side_effect=docs if docs is not None else [])
        required_patch = (mock.patch.object(tt, "required_trials", side_effect=required)
                          if isinstance(required, Exception)
                          else mock.patch.object(tt, "required_trials",
                                                 return_value=required))
        patches = [
            mock.patch.object(t3, "OUT", out),
            mock.patch.object(t3, "HERE", root),
            mock.patch.object(t3.tm, "analyse", analyse),
            mock.patch.object(t3.tm, "source_provenance",
                              return_value={"source_revision": "r",
                                            "source_content_sha256": "s"}),
            mock.patch.object(t3.md, "connect"),
            mock.patch.object(t3.md, "release_auto_selected", return_value=0),
            mock.patch.object(tt, "read_lines", return_value=[]),
            mock.patch.object(tt, "verify", return_value=verify),
            required_patch,
            mock.patch.object(t3, "log_run", side_effect=capture_log),
        ]
        if refuses is not None:
            patches.append(mock.patch.object(tt, "refuses", return_value=refuses))
        if correlation is not None:
            patches.append(mock.patch.object(t3, "correlation", side_effect=correlation))
        fake_report = mock.MagicMock()
        fake_report.write_report.return_value = "report"
        if isinstance(report, Exception):
            fake_report.write_report.side_effect = report
        patches.append(mock.patch.dict(sys.modules, {"report": fake_report}))

        buf = io.StringIO()
        with contextlib.ExitStack() as stack:
            for p in patches:
                stack.enter_context(p)
            with contextlib.redirect_stdout(buf):
                rc = t3._main(["--tier2", str(src), *argv])
        return types.SimpleNamespace(rc=rc, out=out, stdout=buf.getvalue(),
                                     logged=logged, analyse=analyse, root=root)


class HorizonIsOnlyMeaningfulOnM15(_MainCase):
    def test_non_m15_without_horizon_refuses_before_reading_tier2(self):
        run = self.run_main(None, ["--tf", "H1"])
        self.assertEqual(run.rc, 1)
        self.assertIn("--horizon is required with --tf H1", run.stdout)
        self.assertFalse(run.out.exists())

    def test_m15_defaults_to_32_bars(self):
        run = self.run_main({"top": [{"symbol": "AAA"}], "total_tests": 1},
                            docs=[doc("AAA")])
        self.assertEqual(run.rc, 0)
        self.assertEqual(run.analyse.call_args.args[8], 32)

    def test_an_explicit_horizon_is_forwarded_unchanged(self):
        run = self.run_main({"top": [{"symbol": "AAA"}], "total_tests": 1},
                            ["--horizon", "48"], docs=[doc("AAA")])
        self.assertEqual(run.analyse.call_args.args[8], 48)


class CliValidationRefusals(_MainCase):
    def test_a_negative_cost_is_refused(self):
        for flag in ("--spread-scale", "--slippage"):
            with self.subTest(flag=flag):
                run = self.run_main(None, [flag, "-0.5"])
                self.assertEqual(run.rc, 1)
                self.assertIn(f"{flag} must be >= 0", run.stdout)

    def test_a_malformed_scan_id_is_refused(self):
        run = self.run_main({"top": [], "total_tests": 1}, ["--scan-id", "bad id!"])
        self.assertEqual(run.rc, 1)
        self.assertIn("invalid --scan-id", run.stdout)
        self.assertFalse(run.out.exists())

    def test_a_stale_tier2_identity_is_refused_before_any_deep_test(self):
        run = self.run_main({"top": [{"symbol": "AAA"}], "total_tests": 1,
                             "scan_id": "old"}, ["--scan-id", "new"],
                            docs=[doc("AAA")])
        self.assertEqual(run.rc, 1)
        self.assertIn("scan identity does not match", run.stdout)
        self.assertFalse(run.out.exists())
        run.analyse.assert_not_called()
        self.assertEqual(run.logged, [])


class BadTotalTests(_MainCase):
    def test_a_missing_or_malformed_count_is_refused(self):
        top = [{"symbol": "AAA"}, {"symbol": "BBB"}]
        # True is a bool, not an int: type() is what refuses it, not isinstance.
        for value in (None, "2", -1, 1, True):
            src = {"top": top}
            if value is not None:
                src["total_tests"] = value
            with self.subTest(total_tests=value):
                run = self.run_main(src, docs=[doc("AAA"), doc("BBB")])
                self.assertEqual(run.rc, 1)
                self.assertIn("total_tests must be a nonnegative integer", run.stdout)
                self.assertFalse(run.out.exists())
                run.analyse.assert_not_called()
                self.assertEqual(run.logged, [])


class LedgerStates(_MainCase):
    def test_a_refusing_chain_state_writes_nothing(self):
        for state in ("broken", "truncated", "rollback"):
            with self.subTest(state=state):
                run = self.run_main({"top": [], "total_tests": 1},
                                    verify=(state, f"{state} detail"))
                self.assertEqual(run.rc, 1)
                self.assertIn(f"ledger chain {state}", run.stdout)
                self.assertIn("refusing", run.stdout)
                self.assertFalse(run.out.exists())
                self.assertEqual(run.logged, [])

    def test_an_unsigned_chain_is_reported_but_does_not_stop_a_keyless_scan(self):
        run = self.run_main({"top": [], "total_tests": 90},
                            verify=("unsigned", "no signed rows"),
                            refuses=False, required=6690)
        self.assertEqual(run.rc, 0)
        self.assertIn("ledger chain unsigned: no signed rows", run.stdout)
        self.assertTrue(run.out.exists())

    def test_a_required_trials_failure_refuses_the_scan(self):
        run = self.run_main({"top": [], "total_tests": 90},
                            required=ValueError("unresolved scan trial count"))
        self.assertEqual(run.rc, 1)
        self.assertIn("cannot establish cumulative trials", run.stdout)
        self.assertIn("unresolved scan trial count", run.stdout)
        self.assertFalse(run.out.exists())

    def test_an_explicit_trials_count_above_the_minimum_is_used(self):
        run = self.run_main({"top": [], "total_tests": 90}, ["--trials", "600"],
                            required=500)
        self.assertEqual(run.rc, 0)
        payload = json.loads(run.out.read_text())
        self.assertEqual(payload["trials_cumulative"], 600)
        self.assertEqual(payload["z_crit_corrected"], tm.bonferroni_z(600))

    def test_an_understated_trials_argument_is_refused(self):
        run = self.run_main({"top": [], "total_tests": 90}, ["--trials", "499"],
                            required=500)
        self.assertEqual(run.rc, 1)
        self.assertIn("--trials understates authoritative cumulative count", run.stdout)
        self.assertFalse(run.out.exists())
        self.assertEqual(run.logged, [])


class NoCandidatesPayload(_MainCase):
    TIER2 = {"top": [], "total_tests": 90, "symbols_tested": 45,
             "strategies_tested": 2, "triggering": 0, "scan_id": "scan-a",
             "strategies": ["donchian"]}

    def test_payload_shape_and_the_ledger_row_precedes_the_artifact(self):
        run = self.run_main(self.TIER2, ["--scan-id", "scan-a"], required=6690)
        self.assertEqual(run.rc, 0)
        self.assertEqual(run.logged[0]["artifact_existed"], False,
                         "the ledger row must exist before the artifact claims it")
        self.assertTrue(run.out.exists())
        payload = json.loads(run.out.read_text())
        self.assertEqual(payload["scan_id"], "scan-a")
        self.assertEqual(payload["trials_declared"], 90)
        self.assertEqual(payload["trials_cumulative"], 6690)
        self.assertEqual(payload["z_crit_corrected"], tm.bonferroni_z(6690))
        self.assertEqual(payload["seed"], 19)
        self.assertEqual(payload["gate"], "z")
        self.assertEqual(payload["permutations"], tm.PERMUTATIONS)
        self.assertEqual(payload["corr_max"], 0.7)
        self.assertEqual(payload["results"], [])
        self.assertEqual(payload["passed_both_gates"], [])
        self.assertEqual(payload["survivors"], [])
        self.assertEqual(payload["correlation_filtered"], [])
        self.assertTrue(payload["stood_down"])
        self.assertIn("generated_utc", payload)
        self.assertEqual(payload["spec_hash"],
                         strategy_spec.spec_hash(payload["spec"]))
        self.assertEqual(payload["data_hash"],
                         strategy_spec.spec_hash(payload["data_manifest"]))
        self.assertEqual(run.logged[0]["payload"], payload)

    def test_t_gate_is_recorded_in_the_payload_and_the_spec(self):
        run = self.run_main(self.TIER2, ["--scan-id", "scan-a", "--t-gate"],
                            required=6690)
        payload = json.loads(run.out.read_text())
        self.assertEqual(payload["gate"], "t")
        self.assertEqual(payload["spec"]["gate"], "t")


class AnalyseMayReturnNone(_MainCase):
    def test_none_is_skipped_and_a_lone_candidate_stands_down(self):
        run = self.run_main({"top": [{"symbol": "AAA"}], "total_tests": 1},
                            docs=[None])
        self.assertEqual(run.rc, 2)
        self.assertIn("AAA/donchian: no current setup", run.stdout)
        payload = json.loads(run.out.read_text())
        self.assertEqual(payload["results"], [])
        self.assertTrue(payload["stood_down"])

    def test_none_does_not_hide_the_next_candidate(self):
        run = self.run_main({"top": [{"symbol": "AAA"}, {"symbol": "BBB"}],
                             "total_tests": 2}, docs=[None, doc("BBB")])
        self.assertEqual(run.rc, 0)
        payload = json.loads(run.out.read_text())
        self.assertEqual([d["symbol"] for d in payload["results"]], ["BBB"])
        self.assertEqual(payload["survivors"], ["BBB"])


class NoSurvivorNotes(_MainCase):
    def test_both_trap_notes_are_printed_and_the_run_exits_two(self):
        docs = [
            doc("NAIVE", z=2.5, naive=True, corrected=False),
            doc("NULL", z=4.0, corrected=True, perm=False),
            doc("WEAK", z=1.0, naive=False, corrected=False, perm=False),
        ]
        run = self.run_main({"top": [{"symbol": d["symbol"]} for d in docs],
                             "total_tests": 3}, docs=docs)
        self.assertEqual(run.rc, 2)
        self.assertIn("NAIVE/donchian cleared a naive 1.96", run.stdout)
        self.assertIn("multiple-comparisons trap", run.stdout)
        self.assertIn("NULL/donchian cleared the z gate but the permutation test",
                      run.stdout)
        self.assertNotIn("NOTE: WEAK", run.stdout)


class CorrelationFilter(_MainCase):
    def test_a_correlated_pair_keeps_the_higher_statistic(self):
        run = self.run_main({"top": [{"symbol": "AAA"}, {"symbol": "BBB"}],
                             "total_tests": 2},
                            docs=[doc("AAA", z=6.0), doc("BBB", z=5.0)],
                            correlation=lambda a, b, tf="H1", cache=None: 0.91)
        self.assertEqual(run.rc, 0)
        payload = json.loads(run.out.read_text())
        self.assertEqual(payload["survivors"], ["AAA"])
        self.assertEqual(payload["passed_both_gates"], ["AAA", "BBB"])
        dropped = payload["correlation_filtered"][0]
        self.assertEqual(dropped["symbol"], "BBB")
        self.assertEqual(dropped["kept_instead"], "AAA")
        self.assertEqual(dropped["correlation"], 0.91)
        self.assertEqual(dropped["reason"], "correlated or unverifiable")
        self.assertIn("dropped BBB: corr 0.91 with AAA", run.stdout)

    def test_an_unverifiable_pair_is_dropped_but_an_independent_one_survives(self):
        docs = [doc("AAA", z=6.0), doc("BBB", z=5.0), doc("CCC", z=4.0)]
        rho = {("BBB", "AAA"): None, ("CCC", "AAA"): 0.05}
        run = self.run_main({"top": [{"symbol": d["symbol"]} for d in docs],
                             "total_tests": 3}, docs=docs,
                            correlation=lambda a, b, tf="H1", cache=None: rho[(a, b)])
        payload = json.loads(run.out.read_text())
        self.assertEqual(payload["survivors"], ["AAA", "CCC"])
        self.assertEqual(payload["correlation_filtered"][0]["symbol"], "BBB")
        self.assertIsNone(payload["correlation_filtered"][0]["correlation"])


class SurvivorsAreSortedByTheGateStatistic(_MainCase):
    def test_z_order_is_descending_and_a_failed_null_is_excluded(self):
        docs = [doc("MID", z=3.0), doc("HIGH", z=5.0), doc("LOW", z=4.0),
                doc("FAIL", z=9.0, perm=False)]
        run = self.run_main(
            {"top": [{"symbol": d["symbol"]} for d in docs], "total_tests": 4},
            docs=docs, correlation=lambda *a, **k: 0.0)
        payload = json.loads(run.out.read_text())
        self.assertEqual(payload["survivors"], ["HIGH", "LOW", "MID"])
        self.assertEqual(payload["passed_both_gates"], ["HIGH", "LOW", "MID"])
        self.assertNotIn("FAIL", payload["passed_both_gates"])
        self.assertFalse(payload["stood_down"])

    def test_t_gate_sorts_by_t_not_z(self):
        docs = [doc("A", z=9.0, t=2.0, gate="t"),
                doc("B", z=1.0, t=5.0, gate="t"),
                doc("C", z=5.0, t=3.0, gate="t")]
        run = self.run_main({"top": [{"symbol": d["symbol"]} for d in docs],
                             "total_tests": 3}, ["--t-gate"], docs=docs,
                            correlation=lambda *a, **k: 0.0)
        payload = json.loads(run.out.read_text())
        self.assertEqual(payload["gate"], "t")
        self.assertEqual(payload["survivors"], ["B", "C", "A"])


class ReportFailureNeverBreaksTheScan(_MainCase):
    def test_a_reporting_error_is_printed_and_the_scan_still_exits_zero(self):
        run = self.run_main({"top": [{"symbol": "AAA"}], "total_tests": 1},
                            docs=[doc("AAA")], correlation=lambda *a, **k: 0.0,
                            report=RuntimeError("boom"))
        self.assertEqual(run.rc, 0)
        self.assertIn("report: skipped (boom)", run.stdout)


class MainGuards(unittest.TestCase):
    def test_maintenance_marker_refuses_before_the_lock(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            (root / ".ztt-maintenance").touch()
            buf = io.StringIO()
            with mock.patch.object(t3, "HERE", root), \
                 mock.patch.object(t3.process_lock, "acquire") as acquire, \
                 contextlib.redirect_stdout(buf):
                self.assertEqual(t3.main(), 1)
            self.assertIn("maintenance marker present", buf.getvalue())
            acquire.assert_not_called()

    def test_a_held_lock_refuses(self):
        with tempfile.TemporaryDirectory() as d:
            buf = io.StringIO()
            with mock.patch.object(t3, "HERE", pathlib.Path(d)), \
                 mock.patch.object(t3.process_lock, "parent_holds", return_value=False), \
                 mock.patch.object(t3.process_lock, "acquire", return_value=False), \
                 mock.patch.object(t3.md, "release_auto_selected", return_value=0), \
                 contextlib.redirect_stdout(buf):
                self.assertEqual(t3.main(), 1)
            self.assertIn("another research process holds funnel.lock", buf.getvalue())

    def test_an_inherited_parent_lock_skips_acquire_and_release(self):
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.object(t3, "HERE", pathlib.Path(d)), \
                 mock.patch.object(t3.process_lock, "parent_holds", return_value=True), \
                 mock.patch.object(t3.process_lock, "acquire") as acquire, \
                 mock.patch.object(t3.process_lock, "release") as release, \
                 mock.patch.object(t3.md, "release_auto_selected", return_value=0), \
                 mock.patch.object(t3, "_main", return_value=0):
                self.assertEqual(t3.main(), 0)
            acquire.assert_not_called()
            release.assert_not_called()

    def test_an_owned_lock_is_released_even_when_the_work_raises(self):
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.object(t3, "HERE", pathlib.Path(d)), \
                 mock.patch.object(t3.process_lock, "parent_holds", return_value=False), \
                 mock.patch.object(t3.process_lock, "acquire", return_value=True), \
                 mock.patch.object(t3.process_lock, "release") as release, \
                 mock.patch.object(t3.md, "release_auto_selected", return_value=0), \
                 mock.patch.object(t3, "_main", side_effect=RuntimeError("boom")):
                with self.assertRaises(RuntimeError):
                    t3.main()
            release.assert_called_once()


class LogRunCarriesContentIdentity(unittest.TestCase):
    @staticmethod
    def _payload(**over) -> dict:
        payload = {"stood_down": True, "survivors": [], "results": [],
                   "passed_both_gates": [], "permutations": 1000,
                   "trials_declared": 90, "trials_cumulative": 6690,
                   "scan_id": "scan-a"}
        payload.update(over)
        return payload

    def test_the_row_groups_by_spec_and_data_hash_when_they_are_present(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            with mock.patch.object(t3, "HERE", root), \
                 mock.patch.object(tt, "ledger_key", return_value=None), \
                 contextlib.redirect_stderr(io.StringIO()):
                t3.log_run({"symbols_in": 5}, self._payload(
                    spec_hash="a" * 32, data_hash="b" * 32, seed=19, gate="z"))
            row = (root / "funnel_history.log").read_text(encoding="utf-8")
        self.assertIn(f"spec_hash={'a' * 32} data_hash={'b' * 32} seed=19 gate=z ", row)

    def test_a_keyed_ledger_signs_the_row_and_advances_the_anchor(self):
        key = b"k" * 32
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            with mock.patch.object(t3, "HERE", root), \
                 mock.patch.object(tt, "ledger_key", return_value=key):
                t3.log_run({"symbols_in": 5}, self._payload())
            row = (root / "funnel_history.log").read_text(encoding="utf-8")
            anchor = json.loads((root / "ledger_head.json").read_text(encoding="utf-8"))
        self.assertIn("sig=", row)
        self.assertEqual(anchor["count"], tt.LEGACY_TRIALS + 90)


if __name__ == "__main__":
    unittest.main()
