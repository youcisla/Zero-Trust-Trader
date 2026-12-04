"""An off-box statement must catch what a same-directory anchor cannot.

The statement is signed; deleting the newest ledger rows or editing the
statement must both be detected. An unsigned statement is reported as such,
never treated as agreement.
"""
from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import trials_total as tt  # noqa: E402
import tools.anchor_ledger as al  # noqa: E402

KEY = b"k" * 32
ROWS = ["2026-12-04T09:00:00Z | total_tests=10 scan_id=a | STAND_DOWN",
        "2026-12-04T09:15:00Z | total_tests=20 scan_id=b | STAND_DOWN"]


def write_log(path: pathlib.Path, bodies) -> None:
    for body in bodies:
        prev = path.read_text(encoding="utf-8") if path.exists() else ""
        path.write_text(prev + tt.sign_line(body, path, KEY) + "\n", encoding="utf-8")


class TheOffBoxStatement(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = pathlib.Path(self.tmp.name)
        self.log = self.dir / "funnel_history.log"
        self.anchor = self.dir / "anchor.json"
        write_log(self.log, ROWS)

    def tearDown(self):
        self.tmp.cleanup()

    def test_a_fresh_statement_verifies(self):
        rec = al.build(self.log, KEY)
        # The anchor records the same total the gate uses: legacy + logged.
        self.assertEqual(rec["count"], tt.LEGACY_TRIALS + 30)
        self.anchor.write_text(json.dumps(rec), encoding="utf-8")
        state, detail = al.verify(self.anchor, self.log, KEY)
        self.assertEqual(state, "ok", detail)

    def test_removing_the_newest_rows_is_detected(self):
        rec = al.build(self.log, KEY)
        self.anchor.write_text(json.dumps(rec), encoding="utf-8")
        self.log.write_text(self.log.read_text(encoding="utf-8").splitlines(True)[0],
                            encoding="utf-8")
        state, _ = al.verify(self.anchor, self.log, KEY)
        self.assertIn(state, ("rollback", "truncated"))

    def test_deleting_an_unsigned_row_is_detected(self):
        # A FAILED row with no counts leaves total count and chain tail intact.
        self.log.write_text(self.log.read_text(encoding="utf-8")
                            + "FAILED tier2 rc=1 | boom\n", encoding="utf-8")
        rec = al.build(self.log, KEY)
        self.anchor.write_text(json.dumps(rec), encoding="utf-8")
        lines = self.log.read_text(encoding="utf-8").splitlines(True)
        self.log.write_text("".join(lines[:-1]), encoding="utf-8")
        self.assertEqual(al.verify(self.anchor, self.log, KEY)[0], "truncated")

    def test_a_statement_that_anchored_an_unsigned_chain_is_not_ok(self):
        rec = al.build(self.log, KEY)
        rec["chain"] = "unsigned"
        rec["sig"] = al._sig(KEY, rec)
        self.anchor.write_text(json.dumps(rec), encoding="utf-8")
        self.assertEqual(al.verify(self.anchor, self.log, KEY)[0], "unsigned")

    def test_publishing_onto_the_source_is_refused(self):
        from unittest import mock
        out = self.dir / "anchor.json"
        with mock.patch.object(tt, "LOG", self.log), \
             mock.patch.object(tt, "ledger_key", return_value=KEY):
            code = al.main(["emit", "--out", str(out), "--publish", str(self.dir)])
        self.assertEqual(code, 2)

    def test_editing_the_statement_is_detected(self):
        rec = al.build(self.log, KEY)
        rec["count"] += 100
        self.anchor.write_text(json.dumps(rec), encoding="utf-8")
        self.assertEqual(al.verify(self.anchor, self.log, KEY)[0], "broken")

    def test_an_unsigned_statement_is_reported_not_trusted(self):
        from unittest import mock
        with mock.patch.object(tt, "ledger_key", return_value=None):
            rec = al.build(self.log)
        self.assertNotIn("sig", rec)
        self.anchor.write_text(json.dumps(rec), encoding="utf-8")
        state, _ = al.verify(self.anchor, self.log, KEY)
        self.assertEqual(state, "unsigned")

    def test_an_unreadable_statement_is_unreadable(self):
        self.anchor.write_text("{not json", encoding="utf-8")
        self.assertEqual(al.verify(self.anchor, self.log, KEY)[0], "unreadable")

    def test_a_statement_without_rows_is_unreadable_not_a_crash(self):
        rec = al.build(self.log, KEY)
        rec.pop("rows")
        self.anchor.write_text(json.dumps(rec), encoding="utf-8")
        self.assertEqual(al.verify(self.anchor, self.log, KEY)[0], "unreadable")

    def test_publish_copies_to_the_second_failure_domain(self):
        out = self.dir / "out" / "anchor.json"
        publish = self.dir / "offbox"
        from unittest import mock
        with mock.patch.object(tt, "LOG", self.log), \
             mock.patch.object(tt, "ledger_key", return_value=KEY):
            code = al.main(["emit", "--out", str(out), "--publish", str(publish)])
        self.assertEqual(code, 0)
        self.assertTrue((publish / "anchor.json").exists())


if __name__ == "__main__":
    unittest.main()
