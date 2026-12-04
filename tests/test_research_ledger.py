"""Every research run leaves a signed row, and a crash leaves a failed one.

This is the accounting that makes a batch sweep or a hand-run Time Machine
visible to the same discipline as the funnel. It must never lose a run, never
pretend a failed run succeeded, and never claim integrity it cannot check.
"""

from __future__ import annotations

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


class TrialRunRecordsEveryOutcome(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.log = pathlib.Path(self.tmp.name) / "research_history.log"
        self.patch = unittest.mock.patch.object(rl.tt, "ledger_key", return_value=KEY)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.tmp.cleanup()

    def test_success_is_recorded_with_a_result_digest(self):
        with rl.trial_run("batch_backtest", spec={"argv": ["--top", "5"]},
                          path=self.log) as run:
            run["result"] = {"tested": 10}
        rows = rl.records(self.log)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["tool"], "batch_backtest")
        self.assertEqual(rows[0]["status"], "ok")
        self.assertEqual(len(rows[0]["result_sha256"]), 32)
        self.assertEqual(rl.verify(self.log, KEY)[0], "ok")

    def test_crash_is_recorded_as_failed_and_re_raised(self):
        with self.assertRaises(RuntimeError):
            with rl.trial_run("edge_decay", path=self.log):
                raise RuntimeError("feed down")
        rows = rl.records(self.log)
        self.assertEqual(rows[0]["status"], "failed")
        self.assertIsNone(rows[0]["result_sha256"])

    def test_spec_is_hashed_not_stored(self):
        with rl.trial_run("ruin_20x", spec={"risk": 0.01}, path=self.log):
            pass
        self.assertEqual(len(rl.records(self.log)[0]["spec_hash"]), 32)
        self.assertNotIn("risk", self.log.read_text(encoding="utf-8"))

    def test_editing_a_row_breaks_the_chain(self):
        for tool in ("one", "two"):
            with rl.trial_run(tool, path=self.log):
                pass
        text = self.log.read_text(encoding="utf-8")
        self.log.write_text(text.replace('"tool":"two"', '"tool":"three"'),
                            encoding="utf-8")
        state, detail = rl.verify(self.log, KEY)
        self.assertEqual(state, "broken")
        self.assertIn("line 2", detail)

    def test_summary_counts_promotions_and_failures(self):
        with rl.trial_run("a", promotion=True, path=self.log):
            pass
        with self.assertRaises(ValueError):
            with rl.trial_run("b", path=self.log):
                raise ValueError
        info = rl.summary(self.log)
        self.assertEqual((info["records"], info["promoted"], info["failed"]), (2, 1, 1))


class OutcomeIsRecordedHonestly(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = pathlib.Path(self.tmp.name)
        self.log = self.dir / "research_history.log"
        self.patch = unittest.mock.patch.object(rl.tt, "ledger_key", return_value=KEY)
        self.patch.start()
        self.log_patch = unittest.mock.patch.object(rl, "LOG", self.log)
        self.log_patch.start()

    def tearDown(self):
        self.log_patch.stop()
        self.patch.stop()
        self.tmp.cleanup()

    def test_a_nonzero_return_is_a_failed_run(self):
        @rl.research("t")
        def tool():
            return 1
        tool()
        self.assertEqual(rl.records(self.log)[0]["status"], "failed")

    def test_a_zero_return_is_ok(self):
        @rl.research("t")
        def tool():
            return 0
        tool()
        self.assertEqual(rl.records(self.log)[0]["status"], "ok")

    def test_a_usage_error_leaves_no_row(self):
        with self.assertRaises(SystemExit):
            with rl.trial_run("t", path=self.log):
                raise SystemExit(2)
        self.assertEqual(rl.records(self.log), [])

    def test_the_summary_follows_the_log_directory(self):
        root = rl.HERE / "research_summary.json"
        before = root.read_bytes() if root.exists() else None
        with rl.trial_run("t", path=self.log):
            pass
        summary = json.loads((self.dir / "research_summary.json").read_text())
        self.assertEqual(summary["records"], 1)
        # The tree's own summary must not be touched by a redirected log.
        self.assertEqual(root.read_bytes() if root.exists() else None, before)


class ConcurrentAppendsKeepTheChain(unittest.TestCase):
    def test_parallel_writers_do_not_fork_the_chain(self):
        import threading
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "research_history.log"
            with unittest.mock.patch.object(rl.tt, "ledger_key", return_value=KEY):
                def writer(n):
                    for _ in range(25):
                        with rl.trial_run(f"tool-{n}", path=log):
                            pass
                threads = [threading.Thread(target=writer, args=(i,)) for i in range(8)]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join()
                self.assertEqual(len(rl.records(log)), 200)
                self.assertEqual(rl.verify(log, KEY)[0], "ok")


class KeylessTreeIsHonest(unittest.TestCase):
    def test_without_a_key_the_chain_reports_unsigned(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "research_history.log"
            with unittest.mock.patch.object(rl.tt, "ledger_key", return_value=None):
                with rl.trial_run("x", path=log):
                    pass
            self.assertEqual(rl.verify(log, None)[0], "unsigned")


if __name__ == "__main__":
    unittest.main()
