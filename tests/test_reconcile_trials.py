"""A crashed scan's unknown count is repairable - and only by raising it.

One `total_tests=UNKNOWN scan_id=...` row makes every later scan refuse.
`tools/reconcile_trials.py` appends the reconciled row; these tests pin that it
refuses an unknown id, a second repair, and any count that would lower the bar.
"""

from __future__ import annotations

import pathlib
import sys
import tempfile
import unittest
import unittest.mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import reconcile_trials as rec  # noqa: E402
import trials_total as tt  # noqa: E402

KEY = b"k" * 32
CRASH = "2026-12-01T10:00:00Z | universe=152 tested=152 strategies=2 total_tests=UNKNOWN scan_id=abc123 | FAILED tier2 rc=1"


class Reconcile(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.log = pathlib.Path(self.tmp.name) / "funnel_history.log"
        self.original = tt.LOG
        tt.LOG = self.log
        self.addCleanup(setattr, tt, "LOG", self.original)
        key = unittest.mock.patch.dict("os.environ", {"ZTT_LEDGER_KEY": KEY.decode()})
        key.start()
        self.addCleanup(key.stop)

    def _crash(self):
        self.log.write_text(tt.sign_line(CRASH, self.log, KEY) + "\n", encoding="utf-8")

    def _run(self, *argv):
        return rec.main(list(argv))

    def test_one_crash_blocks_every_scan_and_the_row_unblocks_it(self):
        self._crash()
        with self.assertRaises(ValueError):
            tt.total()
        self.assertEqual(self._run("--scan-id", "abc123", "--total-tests", "304"), 0)
        self.assertEqual(tt.total(), (tt.LEGACY_TRIALS, 304))

    def test_a_second_repair_is_refused(self):
        self._crash()
        self._run("--scan-id", "abc123", "--total-tests", "304")
        self.assertEqual(self._run("--scan-id", "abc123", "--total-tests", "304"), 1)

    def test_a_resolved_scan_is_refused(self):
        self._crash()
        self.log.write_text(
            self.log.read_text(encoding="utf-8")
            + tt.sign_line("2026-12-01T10:05:00Z | total_tests=400 scan_id=abc123",
                           self.log, KEY) + "\n",
            encoding="utf-8")
        self.assertEqual(self._run("--scan-id", "abc123", "--total-tests", "304"), 1)

    def test_an_unknown_scan_id_is_refused(self):
        self._crash()
        self.assertEqual(self._run("--scan-id", "nope", "--total-tests", "10"), 1)

    def test_dry_run_writes_nothing(self):
        self._crash()
        before = self.log.read_bytes()
        self.assertEqual(self._run("--scan-id", "abc123", "--total-tests", "304", "--dry-run"), 0)
        self.assertEqual(self.log.read_bytes(), before)

    def test_a_broken_chain_is_refused(self):
        self._crash()
        self.log.write_text(self.log.read_text(encoding="utf-8").replace("FAILED", "PASSED"),
                            encoding="utf-8")
        self.assertEqual(self._run("--scan-id", "abc123", "--total-tests", "304"), 1)


if __name__ == "__main__":
    unittest.main()
