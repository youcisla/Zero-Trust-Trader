"""Edge coverage for trials_total.py: merges, chains, anchors and refusals.

The base suites (test_trials_total, test_ledger, test_ledger_anchor,
test_gate_immutability) already pin the happy paths and the headline tamper
cases. This file fills the branches they never reach: the per-scan merge
arithmetic, a second reconciliation row, the unsigned/broken chain states, every
refusal state, unreadable anchors and the CLI entry point.

Every test owns a temp LOG and HERE: the real funnel_history.log and
ledger_head.json are never read or written, and the trading terminal is never
touched.
"""

from __future__ import annotations

import contextlib
import io
import json
import pathlib
import runpy
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import trials_total as tt  # noqa: E402

KEY = b"k" * 32


class LedgerCase(unittest.TestCase):
    """A test tree: tt.LOG and tt.HERE point into one temp directory."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = pathlib.Path(self.tmp.name)
        self.log = self.dir / "funnel_history.log"
        self._orig_log, self._orig_here = tt.LOG, tt.HERE
        tt.LOG, tt.HERE = self.log, self.dir
        self.addCleanup(setattr, tt, "LOG", self._orig_log)
        self.addCleanup(setattr, tt, "HERE", self._orig_here)

    def write(self, *lines: str) -> pathlib.Path:
        self.log.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return self.log

    def chain(self, *bodies: str, key: bytes = KEY) -> pathlib.Path:
        for body in bodies:
            prev = self.log.read_text(encoding="utf-8") if self.log.exists() else ""
            self.log.write_text(
                prev + tt.sign_line(body, self.log, key) + "\n", encoding="utf-8"
            )
        return self.log

    def anchor_path(self) -> pathlib.Path:
        return tt._anchor_path(self.log)


class ReadLinesEdges(LedgerCase):
    def test_a_missing_ledger_reads_as_no_lines(self):
        self.assertEqual(tt.read_lines(), [])

    def test_an_explicit_path_is_split_into_lines(self):
        self.write("one", "two")
        self.assertEqual(tt.read_lines(self.log), ["one", "two"])


class TotalMergeArithmetic(LedgerCase):
    """One scan counts once: max(bare row, sum of hashed rows), never their sum."""

    def test_hashed_rows_of_one_scan_sum_and_the_bare_row_is_a_floor(self):
        rows = [
            "FAILED tier3 total_tests=40 scan_id=s",
            "total_tests=100 scan_id=s spec_hash=aaaa1111 data_hash=bbbb2222",
            "total_tests=60 scan_id=s spec_hash=cccc3333 data_hash=bbbb2222",
        ]
        # hashed: 100 + 60 = 160 (two hypotheses), bare: 40 -> 160.
        self.assertEqual(tt.total(lines=rows)[1], 160)

    def test_a_bare_row_larger_than_the_hashed_sum_wins(self):
        rows = [
            "FAILED tier3 total_tests=150 scan_id=s",
            "total_tests=100 scan_id=s spec_hash=aaaa1111 data_hash=bbbb2222",
        ]
        # max(100, 150) = 150: the FAILED row already counted the whole scan.
        self.assertEqual(tt.total(lines=rows)[1], 150)

    def test_the_same_identity_takes_the_max_not_the_sum(self):
        rows = [
            "total_tests=100 scan_id=s spec_hash=aaaa1111 data_hash=bbbb2222",
            "total_tests=30 scan_id=s spec_hash=aaaa1111 data_hash=bbbb2222",
        ]
        # A rerun of the same hypothesis is not a second trial.
        self.assertEqual(tt.total(lines=rows)[1], 100)

    def test_two_scans_never_share_a_bucket(self):
        rows = ["total_tests=10 scan_id=a", "total_tests=20 scan_id=b"]
        self.assertEqual(tt.total(lines=rows)[1], 30)


class ReconciliationEdges(LedgerCase):
    def test_two_reconciled_scans_use_one_chain_check(self):
        rows = [
            "FAILED total_tests=UNKNOWN scan_id=one",
            "TRIALS_RECONCILED total_tests=150 scan_id=one",
            "FAILED total_tests=UNKNOWN scan_id=two",
            "TRIALS_RECONCILED total_tests=70 scan_id=two",
        ]
        with mock.patch.object(tt, "ledger_key", return_value=None):
            self.assertEqual(tt.total(lines=rows)[1], 220)

    def test_a_signed_reconciliation_on_a_broken_chain_is_refused(self):
        self.chain(
            "FAILED total_tests=UNKNOWN scan_id=one",
            "TRIALS_RECONCILED total_tests=150 scan_id=one",
        )
        rows = self.log.read_text(encoding="utf-8").splitlines()
        body, _sig = rows[0].rsplit(tt.SIG_PREFIX, 1)
        rows[0] = body + tt.SIG_PREFIX + "0" * 16  # edit a signed row: chain breaks
        with (
            mock.patch.object(tt, "ledger_key", return_value=KEY),
            self.assertRaises(ValueError) as caught,
        ):
            tt.total(lines=rows)
        self.assertIn("verified ledger signature", str(caught.exception))


class RequiredTrialsEdges(LedgerCase):
    def test_zero_is_a_valid_scan_count(self):
        self.write("total_tests=7 | STAND_DOWN")
        self.assertEqual(tt.required_trials(0), tt.LEGACY_TRIALS + 7)

    def test_an_unverifiable_ledger_still_stops_the_scan(self):
        self.write("total_tests=UNKNOWN scan_id=one")
        with self.assertRaises(ValueError):
            tt.required_trials(5)


class SignatureEdges(LedgerCase):
    def test_last_sig_reads_the_newest_signed_row_and_accepts_lines(self):
        self.write("a", tt.sign_line("b", self.log, KEY), "c")
        expected = tt.last_sig(self.log)
        self.assertNotEqual(expected, "genesis")
        self.assertEqual(
            expected,
            tt.last_sig(lines=self.log.read_text(encoding="utf-8").splitlines()),
        )

    def test_last_sig_of_an_unsigned_ledger_is_genesis(self):
        self.write("a", "b")
        self.assertEqual(tt.last_sig(self.log), "genesis")

    def test_line_sig_binds_both_prev_and_body(self):
        base = tt.line_sig(KEY, "prev", "body")
        self.assertEqual(len(base), 16)
        self.assertNotEqual(base, tt.line_sig(KEY, "other-prev", "body"))
        self.assertNotEqual(base, tt.line_sig(KEY, "prev", "other-body"))


class ChainStateEdges(LedgerCase):
    def test_signed_rows_without_a_key_are_reported_not_trusted(self):
        self.chain("a total_tests=10")
        state, detail = tt.chain_state(tt.read_lines(), None)
        self.assertEqual(state, "unsigned")
        self.assertIn("no key", detail)

    def test_the_public_state_needs_no_countable_ledger(self):
        # total() would raise on this row; the chain alone must still answer.
        self.assertEqual(
            tt.chain_state(["FAILED total_tests=UNKNOWN scan_id=one"], None)[0],
            "unsigned",
        )

    def test_a_tampered_chain_is_broken(self):
        self.chain("a total_tests=10", "b total_tests=20")
        rows = self.log.read_text(encoding="utf-8").splitlines()
        rows[0] = rows[0].replace("total_tests=10", "total_tests=11")
        self.assertEqual(tt.chain_state(rows, KEY)[0], "broken")


class DotenvEdges(LedgerCase):
    def test_a_dotenv_without_the_key_line_is_no_key(self):
        (self.dir / ".env").write_text("OTHER=1\n", encoding="utf-8")
        self.assertIsNone(tt.ledger_key({}))


class AnchorLoadRefusals(LedgerCase):
    def _anchor(self, text: str) -> pathlib.Path:
        p = self.anchor_path()
        p.write_text(text, encoding="utf-8")
        return p

    def test_a_non_object_anchor_is_refused(self):
        self._anchor("[]")
        with self.assertRaises(ValueError) as caught:
            tt._load_anchor(self.log)
        self.assertIn("not an object", str(caught.exception))

    def test_malformed_json_is_refused(self):
        self._anchor("{not json")
        with self.assertRaises(ValueError):
            tt._load_anchor(self.log)

    def test_missing_fields_are_refused(self):
        self._anchor('{"count": 1}')
        with self.assertRaises(ValueError):
            tt._load_anchor(self.log)

    def test_a_non_numeric_count_is_refused(self):
        self._anchor('{"count": "many", "signed_tail": "t", "sig": "s"}')
        with self.assertRaises(ValueError):
            tt._load_anchor(self.log)

    def test_verify_reports_an_unreadable_anchor_as_broken(self):
        self._anchor("{not json")
        state, detail = tt.verify(self.log, KEY)
        self.assertEqual(state, "broken")
        self.assertIn("anchor is unreadable", detail)


class AnchorWrite(LedgerCase):
    def test_a_keyless_write_is_none_and_creates_nothing(self):
        with mock.patch.object(tt, "ledger_key", return_value=None):
            self.assertIsNone(tt.write_anchor(5, "tail"))
        self.assertFalse(self.anchor_path().exists())

    def test_a_write_leaves_a_parsable_anchor_and_no_temp_file(self):
        rec = tt.write_anchor(10, "tail", key=KEY, path=self.log)
        self.assertEqual(rec["count"], 10)
        self.assertEqual(
            json.loads(self.anchor_path().read_text(encoding="utf-8"))["count"], 10
        )
        self.assertFalse(self.anchor_path().with_suffix(".json.tmp").exists())

    def test_a_failed_replace_keeps_the_previous_anchor_intact(self):
        tt.write_anchor(10, "tail", key=KEY, path=self.log)
        before = self.anchor_path().read_text(encoding="utf-8")
        with mock.patch.object(tt.os, "replace", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                tt.write_anchor(999, "newer", key=KEY, path=self.log)
        self.assertEqual(self.anchor_path().read_text(encoding="utf-8"), before)


class RefusalMatrix(LedgerCase):
    def test_always_refusing_states_ignore_key_and_anchor(self):
        for state in ("broken", "truncated", "rollback"):
            for key in (None, KEY):
                with self.subTest(state=state, key=key):
                    self.assertTrue(tt.refuses(state, self.log, key))

    def test_a_state_the_gate_does_not_know_is_allowed(self):
        self.assertFalse(tt.refuses("ok", self.log, KEY))
        self.assertFalse(tt.refuses("signed", self.log, KEY))

    def test_empty_and_unsigned_refuse_only_when_anchored_and_keyed(self):
        for state in ("unsigned", "empty"):
            with self.subTest(state=state, anchor=False):
                self.assertFalse(tt.refuses(state, self.log, KEY))
                with mock.patch.object(tt, "ledger_key", return_value=None):
                    self.assertFalse(tt.refuses(state, self.log))
        tt.write_anchor(1, "genesis", key=KEY, path=self.log)
        for state in ("unsigned", "empty"):
            with self.subTest(state=state, anchor=True):
                self.assertTrue(tt.refuses(state, self.log, KEY))
                with mock.patch.object(tt, "ledger_key", return_value=None):
                    self.assertFalse(tt.refuses(state, self.log))


class VerifyEdges(LedgerCase):
    def test_a_missing_ledger_without_an_anchor_is_empty(self):
        self.assertEqual(tt.verify(self.log, KEY), ("empty", "no ledger yet"))

    def test_supplied_lines_are_used_and_a_missing_file_stays_empty(self):
        # lines are trusted as given: the path is not read again.
        self.assertEqual(
            tt.verify(self.log, KEY, lines=["a total_tests=10"])[0], "empty"
        )

    def test_signed_rows_without_a_key_are_unsigned(self):
        self.chain("a total_tests=10")
        with mock.patch.object(tt, "ledger_key", return_value=None):
            state, detail = tt.verify(self.log)
        self.assertEqual(state, "unsigned")
        self.assertIn("no key", detail)

    def test_an_uncountable_signed_ledger_is_broken_not_a_crash(self):
        self.chain("FAILED total_tests=UNKNOWN scan_id=one")
        state, detail = tt.verify(self.log, KEY)
        self.assertEqual(state, "broken")
        self.assertIn("cannot count the ledger", detail)

    def test_rows_appended_after_the_anchor_are_not_truncation(self):
        self.chain("a total_tests=10")
        self.assertEqual(tt.verify(self.log, KEY)[0], "ok")  # anchor: tail=a
        self.chain("b total_tests=20")  # crash before the anchor write
        state, detail = tt.verify(self.log, KEY)
        self.assertEqual(state, "ok")
        self.assertIn("chain intact", detail)


class SuspectedBugStringAnchorCount(LedgerCase):
    """trials_total.py:248 validates int(count) but returns the raw value.

    The anchor signature is computed over an f-string, so count 10 and "10"
    sign identically. An attacker who edits only the type keeps the signature
    valid; verify() then compares int < str at line 357 and raises TypeError
    instead of reporting the anchor broken. Marked expectedFailure until the
    loaded count is normalized.
    """

    def test_a_string_count_in_a_correctly_signed_anchor_is_broken_not_a_crash(self):
        self.chain("a total_tests=10")
        self.assertEqual(tt.verify(self.log, KEY)[0], "ok")  # seeds the anchor
        rec = json.loads(self.anchor_path().read_text(encoding="utf-8"))
        rec["count"] = str(rec["count"])  # same signature input, different type
        self.anchor_path().write_text(json.dumps(rec), encoding="utf-8")
        self.assertEqual(tt.verify(self.log, KEY)[0], "broken")


class MainBlock(LedgerCase):
    """The CLI runs as a script against a temp copy of the tree; nothing real is read."""

    def _run_main(self, summary) -> str:
        script = self.dir / "trials_total.py"
        script.write_text(
            pathlib.Path(tt.__file__).read_text(encoding="utf-8"), encoding="utf-8"
        )
        self.write("total_tests=42 | STAND_DOWN")
        stub = mock.Mock()
        stub.summary = summary
        out = io.StringIO()
        with (
            mock.patch.dict(sys.modules, {"research_ledger": stub}),
            contextlib.redirect_stdout(out),
        ):
            runpy.run_path(str(script), run_name="__main__")
        return out.getvalue()

    def test_main_prints_total_chain_and_research_summary(self):
        text = self._run_main(
            lambda: {"records": 3, "promoted": 1, "failed": 1, "policy_version": 4}
        )
        self.assertEqual(text.splitlines()[0], str(tt.LEGACY_TRIALS + 42))
        self.assertIn("# chain=unsigned", text)
        self.assertIn("# research=3 promoted=1 failed=1 policy=v4", text)

    def test_main_reports_research_unavailable(self):
        def boom():
            raise ValueError("no ledger")

        self.assertIn("# research=unavailable (no ledger)", self._run_main(boom))


if __name__ == "__main__":
    unittest.main()
