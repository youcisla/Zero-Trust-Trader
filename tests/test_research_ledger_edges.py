"""Edge coverage for research_ledger: digests, refusals, verify states, main guard.

Every test redirects the ledger to a temp directory (``path=`` or a patched
``LOG``), so the real ``research_history.log`` is never written.
"""

from __future__ import annotations

import ast
import contextlib
import io
import json
import pathlib
import sys
import tempfile
import unittest
import unittest.mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import research_ledger as rl  # noqa: E402

KEY = b"k" * 32
SIG = rl.tt.SIG_PREFIX


class LedgerCase(unittest.TestCase):
    """A temp ledger plus a pinned signing key; nothing touches the real tree."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = pathlib.Path(self.tmp.name)
        self.log = self.dir / "research_history.log"
        self.addCleanup(self.tmp.cleanup)
        self.key_patch = unittest.mock.patch.object(
            rl.tt, "ledger_key", return_value=KEY
        )
        self.key_patch.start()
        self.addCleanup(self.key_patch.stop)


class DigestTests(unittest.TestCase):
    def test_none_is_not_hashed(self):
        self.assertIsNone(rl._digest(None))

    def test_non_json_objects_are_stringified_before_hashing(self):
        obj = {"when": pathlib.Path("somewhere")}
        self.assertEqual(
            rl._digest(obj), rl._digest({"when": str(pathlib.Path("somewhere"))})
        )

    def test_digest_is_stable_and_input_sensitive(self):
        self.assertEqual(rl._digest({"a": 1}), rl._digest({"a": 1}))
        self.assertNotEqual(rl._digest({"a": 1}), rl._digest({"a": 2}))
        self.assertEqual(len(rl._digest({})), 32)


class AppendTests(LedgerCase):
    def test_lock_refusal_raises_and_writes_nothing(self):
        with unittest.mock.patch.object(rl.process_lock, "acquire", return_value=False):
            with self.assertRaisesRegex(RuntimeError, "locked by another writer"):
                rl._append({"tool": "x"}, self.log)
        self.assertFalse(self.log.exists())

    def test_a_signed_row_carries_a_signature(self):
        rl._append({"tool": "x"}, self.log)
        self.assertIn(SIG, self.log.read_text(encoding="utf-8"))
        self.assertEqual(rl.verify(self.log, KEY)[0], "ok")

    def test_a_keyless_row_is_written_unsigned(self):
        with unittest.mock.patch.object(rl.tt, "ledger_key", return_value=None):
            rl._append({"tool": "x"}, self.log)
        self.assertNotIn(SIG, self.log.read_text(encoding="utf-8"))
        self.assertEqual(rl.verify(self.log, None)[0], "unsigned")

    def test_an_explicit_path_does_not_publish_a_summary(self):
        rl._append({"tool": "x"}, self.log)
        self.assertFalse((self.dir / "research_summary.json").exists())

    def test_appending_to_the_default_log_publishes_the_summary(self):
        with unittest.mock.patch.object(rl, "LOG", self.log):
            rl._append({"tool": "x"})
        info = json.loads(
            (self.dir / "research_summary.json").read_text(encoding="utf-8")
        )
        self.assertEqual((info["records"], info["chain"]), (1, "ok"))


class WriteSummaryTests(LedgerCase):
    def test_writes_counts_and_policy_beside_the_log(self):
        rl._append({"tool": "x"}, self.log)
        rl._write_summary(self.log)
        info = json.loads(
            (self.dir / "research_summary.json").read_text(encoding="utf-8")
        )
        self.assertEqual(info["records"], 1)
        self.assertEqual(info["policy_version"], rl.POLICY_VERSION)
        self.assertFalse((self.dir / "research_summary.json.tmp").exists())

    def test_a_failing_summary_is_swallowed(self):
        with unittest.mock.patch.object(
            rl, "summary", side_effect=OSError("disk full")
        ):
            rl._write_summary(self.log)  # must not raise
        self.assertFalse((self.dir / "research_summary.json").exists())

    def test_a_failing_render_is_swallowed_too(self):
        with unittest.mock.patch.object(
            rl.json, "dumps", side_effect=ValueError("bad")
        ):
            rl._write_summary(self.log)  # must not raise
        self.assertFalse((self.dir / "research_summary.json").exists())


class TrialRunOutcomeTests(LedgerCase):
    def test_a_caller_marked_failure_keeps_its_status(self):
        with rl.trial_run("t", path=self.log) as run:
            run["status"] = "failed"
            run["result"] = {"partial": 1}
        row = rl.records(self.log)[0]
        self.assertEqual(row["status"], "failed")
        self.assertIsNotNone(row["result_sha256"])
        self.assertNotIn("result", row)

    def test_the_result_digest_is_deterministic_and_not_the_result(self):
        for _ in range(2):
            with rl.trial_run("t", path=self.log) as run:
                run["result"] = {"tested": 10}
        rows = rl.records(self.log)
        self.assertEqual(rows[0]["result_sha256"], rows[1]["result_sha256"])
        self.assertNotIn("tested", self.log.read_text(encoding="utf-8"))

    def test_no_result_means_no_digest(self):
        with rl.trial_run("t", path=self.log):
            pass
        self.assertIsNone(rl.records(self.log)[0]["result_sha256"])

    def test_system_exit_leaves_no_row(self):
        with self.assertRaises(SystemExit):
            with rl.trial_run("t", path=self.log):
                raise SystemExit(2)
        self.assertEqual(rl.records(self.log), [])

    def test_a_skip_flag_suppresses_the_row_on_a_normal_exit(self):
        # The SystemExit handler sets this flag; a caller may set it too.
        with rl.trial_run("t", path=self.log) as run:
            run["_skip"] = True
        self.assertEqual(rl.records(self.log), [])

    def test_interrupt_is_recorded_as_failed_and_reraised(self):
        with self.assertRaises(KeyboardInterrupt):
            with rl.trial_run("t", path=self.log):
                raise KeyboardInterrupt
        self.assertEqual(rl.records(self.log)[0]["status"], "failed")


class ResearchDecoratorTests(LedgerCase):
    def setUp(self):
        super().setUp()
        self.log_patch = unittest.mock.patch.object(rl, "LOG", self.log)
        self.log_patch.start()
        self.addCleanup(self.log_patch.stop)

    def test_args_kwargs_and_argv_shape_the_spec(self):
        seen = []
        real = rl._digest

        def spy(obj):
            seen.append(obj)
            return real(obj)

        @rl.research("t")
        def tool(a, flag=None):
            return 0

        with unittest.mock.patch.object(rl, "_digest", side_effect=spy):
            with unittest.mock.patch.object(sys, "argv", ["prog", "--x"]):
                tool(7, flag=True)
        self.assertEqual(seen[0]["args"], [7])
        self.assertEqual(seen[0]["kwargs"], {"flag": True})
        self.assertEqual(seen[0]["argv"], ["--x"])

    def test_the_wrapper_returns_the_value_and_keeps_the_name(self):
        @rl.research("t")
        def tool():
            return "report"

        self.assertEqual(tool(), "report")
        self.assertEqual(tool.__name__, "tool")
        # Only a nonzero *int* marks a run failed; a payload is an ok run.
        self.assertEqual(rl.records(self.log)[0]["status"], "ok")

    def test_a_nonzero_return_is_failed(self):
        @rl.research("t")
        def tool():
            return 3

        tool()
        self.assertEqual(rl.records(self.log)[0]["status"], "failed")

    def test_system_exit_from_the_tool_leaves_no_row(self):
        @rl.research("t")
        def tool():
            raise SystemExit(2)

        with self.assertRaises(SystemExit):
            tool()
        self.assertEqual(rl.records(self.log), [])


class RecordsRefusalTests(LedgerCase):
    def test_missing_log_is_empty(self):
        self.assertEqual(rl.records(self.log), [])

    def test_unreadable_row_is_refused(self):
        self.log.write_text("{not json}\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "unreadable row"):
            rl.records(self.log)

    def test_non_object_row_is_refused(self):
        self.log.write_text("[1, 2]\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "unreadable row"):
            rl.records(self.log)

    def test_object_without_a_tool_is_refused(self):
        self.log.write_text('{"status": "ok"}\n', encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "unreadable row"):
            rl.records(self.log)

    def test_the_signature_is_stripped_before_parsing(self):
        rl._append({"tool": "x"}, self.log)
        self.assertEqual(rl.records(self.log)[0]["tool"], "x")


class VerifyStateTests(LedgerCase):
    def test_a_missing_log_is_empty(self):
        self.assertEqual(rl.verify(self.log), ("empty", "no research log yet"))

    def test_a_log_without_signatures_is_unsigned(self):
        self.log.write_text('{"tool": "x"}\n', encoding="utf-8")
        self.assertEqual(rl.verify(self.log, KEY)[0], "unsigned")

    def test_signed_rows_without_a_key_cannot_be_checked(self):
        rl._append({"tool": "x"}, self.log)
        with unittest.mock.patch.object(rl.tt, "ledger_key", return_value=None):
            state, detail = rl.verify(self.log)
        self.assertEqual(state, "unsigned")
        self.assertIn("no key", detail)

    def test_the_wrong_key_breaks_the_chain_at_the_first_row(self):
        rl._append({"tool": "x"}, self.log)
        state, detail = rl.verify(self.log, b"w" * 32)
        self.assertEqual(state, "broken")
        self.assertIn("line 1", detail)

    def test_an_intact_chain_is_ok(self):
        for tool in ("one", "two"):
            rl._append({"tool": tool}, self.log)
        state, detail = rl.verify(self.log, KEY)
        self.assertEqual(state, "ok")
        self.assertIn("2 signed rows", detail)


class SummaryCountTests(LedgerCase):
    def test_counts_promotions_failures_and_the_chain(self):
        with rl.trial_run("a", promotion=True, path=self.log):
            pass
        with self.assertRaises(ValueError):
            with rl.trial_run("b", path=self.log):
                raise ValueError
        info = rl.summary(self.log)
        self.assertEqual((info["records"], info["promoted"], info["failed"]), (2, 1, 1))
        self.assertEqual(info["chain"], "ok")
        self.assertEqual(info["policy_version"], rl.POLICY_VERSION)

    def test_a_tampered_row_is_counted_but_reported_broken(self):
        rl._append({"tool": "x"}, self.log)
        text = self.log.read_text(encoding="utf-8")
        self.log.write_text(text.replace('"tool":"x"', '"tool":"y"'), encoding="utf-8")
        info = rl.summary(self.log)
        self.assertEqual(info["records"], 1)
        self.assertEqual(info["chain"], "broken")


class MainGuardTests(unittest.TestCase):
    def test_the_main_guard_prints_the_summary(self):
        source = (ROOT / "research_ledger.py").read_text(encoding="utf-8")
        tree = ast.parse(source)
        guard = next(
            n
            for n in tree.body
            if isinstance(n, ast.If) and "__main__" in ast.unparse(n.test)
        )
        code = compile(
            ast.Module(body=[guard], type_ignores=[]),
            str(ROOT / "research_ledger.py"),
            "exec",
        )
        fake = {
            "records": 3,
            "promoted": 1,
            "failed": 2,
            "chain": "ok",
            "detail": "chain intact",
            "policy_version": 1,
        }
        buf = io.StringIO()
        with unittest.mock.patch.object(rl, "summary", return_value=fake):
            namespace = {**rl.__dict__, "__name__": "__main__"}
            with contextlib.redirect_stdout(buf):
                exec(code, namespace)
        out = buf.getvalue()
        self.assertIn("research runs 3", out)
        self.assertIn("promoted 1", out)
        self.assertIn("failed 2", out)
        self.assertIn("chain=ok chain intact", out)


if __name__ == "__main__":
    unittest.main()
