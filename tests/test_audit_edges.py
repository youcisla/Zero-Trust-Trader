"""Edge coverage for audit.py: the append-only trail and its never-raise write.

Every case points ``audit.AUDIT`` at a temporary path, so the real
``audit.jsonl`` is never read or written, and the MT5 terminal is not involved.

The pinned invariants are the ones the rest of the tree relies on: one JSON
object per line, a UTC second-precision stamp, append-only across writes, and a
write that can fail without raising or damaging what is already on disk.
"""

from __future__ import annotations

import io
import json
import pathlib
import re
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import audit  # noqa: E402

TS = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")


class _Opaque:
    """A value json cannot serialise, with a stable string form."""

    def __str__(self) -> str:
        return "opaque"


class _AuditCase(unittest.TestCase):
    """Redirects the module-level AUDIT path into a throwaway directory."""

    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.tmp = pathlib.Path(self._dir.name)
        self.path = self.tmp / "audit.jsonl"
        patcher = mock.patch.object(audit, "AUDIT", self.path)
        patcher.start()
        self.addCleanup(patcher.stop)

    def records(self) -> list[dict]:
        return [json.loads(line) for line in
                self.path.read_text(encoding="utf-8").splitlines()]


class Write(_AuditCase):
    def test_the_file_and_its_first_line_appear_when_absent(self):
        self.assertFalse(self.path.exists())
        audit.write("verdict", verdict="STAND_DOWN")
        self.assertTrue(self.path.is_file())
        self.assertEqual(len(self.records()), 1)

    def test_the_stamp_is_utc_to_the_second(self):
        before = datetime.now(timezone.utc).replace(microsecond=0)
        audit.write("tick")
        after = datetime.now(timezone.utc)
        stamp = self.records()[0]["ts"]
        self.assertRegex(stamp, TS)
        parsed = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        self.assertLessEqual(before, parsed)
        self.assertLessEqual(parsed, after)

    def test_the_line_is_compact_json_with_ts_before_event(self):
        audit.write("verdict", verdict="PROPOSAL")
        line = self.path.read_text(encoding="utf-8").rstrip("\n")
        self.assertTrue(line.startswith('{"ts":"'))
        self.assertIn('"event":"verdict"', line)
        self.assertNotIn(": ", line)
        self.assertNotIn(", ", line)

    def test_extra_fields_are_kept_verbatim(self):
        audit.write("verdict", run="05:00", verdict="PROPOSAL",
                    problems=["pinned account missing", "clock skew"],
                    z=4.53, ok=True, nothing=None)
        rec = self.records()[0]
        self.assertEqual(rec["event"], "verdict")
        self.assertEqual(rec["run"], "05:00")
        self.assertEqual(rec["verdict"], "PROPOSAL")
        self.assertEqual(rec["problems"], ["pinned account missing", "clock skew"])
        self.assertEqual(rec["z"], 4.53)
        self.assertIs(rec["ok"], True)
        self.assertIsNone(rec["nothing"])

    def test_non_json_serialisable_values_are_stringified_not_refused(self):
        when = datetime(2026, 12, 7, 12, 30, tzinfo=timezone.utc)
        audit.write("mixed", obj=_Opaque(), when=when, tags={"b", "a"},
                    blob=b"\x00\x01", where=pathlib.Path("x") / "y")
        rec = self.records()[0]
        self.assertEqual(rec["obj"], "opaque")
        self.assertEqual(rec["when"], "2026-12-07 12:30:00+00:00")
        self.assertIsInstance(rec["tags"], str)
        self.assertIsInstance(rec["blob"], str)
        self.assertIsInstance(rec["where"], str)

    def test_an_embedded_newline_does_not_split_the_record(self):
        audit.write("note", text="first\nsecond")
        self.assertEqual(len(self.path.read_text(encoding="utf-8").splitlines()), 1)
        self.assertEqual(audit.tail(1)[0]["text"], "first\nsecond")

    def test_non_ascii_round_trips_through_the_utf8_file(self):
        audit.write("unicode", label="caf\u00e9 \u2615")
        self.assertEqual(audit.tail(1)[0]["label"], "caf\u00e9 \u2615")

    def test_two_writes_append_and_never_rewrite(self):
        audit.write("first", n=1)
        head = self.path.read_bytes()
        audit.write("second", n=2)
        self.assertTrue(self.path.read_bytes().startswith(head))
        self.assertEqual([r["event"] for r in self.records()], ["first", "second"])

    def test_a_write_into_a_missing_directory_is_swallowed(self):
        missing = self.tmp / "no" / "such" / "dir" / "audit.jsonl"
        err = io.StringIO()
        with mock.patch.object(audit, "AUDIT", missing), redirect_stderr(err):
            audit.write("verdict", verdict="STAND_DOWN")   # must not raise
        self.assertIn("audit write failed", err.getvalue())
        self.assertFalse(missing.exists())
        self.assertFalse(missing.parent.exists())

    def test_a_write_onto_a_directory_is_swallowed(self):
        self.path.mkdir()
        err = io.StringIO()
        with redirect_stderr(err):
            audit.write("verdict")   # must not raise
        self.assertIn("audit write failed", err.getvalue())
        self.assertEqual(list(self.path.iterdir()), [])

    def test_a_failing_write_is_swallowed_and_leaves_the_file_untouched(self):
        self.path.write_text('{"keep":true}\n', encoding="utf-8")
        fh = mock.MagicMock()
        fh.__enter__.return_value = fh
        fh.__exit__.return_value = False
        fh.write.side_effect = OSError("disk full")
        err = io.StringIO()
        with mock.patch.object(pathlib.Path, "open", return_value=fh), redirect_stderr(err):
            audit.write("verdict", verdict="STAND_DOWN")   # must not raise
        self.assertIn("audit write failed", err.getvalue())
        self.assertEqual(self.path.read_text(encoding="utf-8"), '{"keep":true}\n')
        (line,) = fh.write.call_args.args   # one call, so a record is never half-written by us
        self.assertTrue(line.endswith("\n"))
        self.assertIn('"event":"verdict"', line)

    def test_a_non_finite_float_writes_no_row_a_strict_parser_cannot_read(self):
        # Bare Infinity/NaN is Python JSON that serde_json in the dashboard
        # rejects; allow_nan=False refuses the row instead of writing it.
        audit.write("one")
        audit.write("z", value=float("inf"))
        lines = self.path.read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(lines), 1)
        self.assertEqual(json.loads(lines[0])["event"], "one")

    def test_write_never_raises_even_for_a_circular_field(self):
        """The dumps is inside the try: a circular field is swallowed."""
        loop = {}
        loop["self"] = loop
        audit.write("loop", data=loop)


class Tail(_AuditCase):
    def test_a_missing_file_is_an_empty_tail(self):
        self.assertEqual(audit.tail(), [])
        self.assertEqual(audit.tail(5), [])

    def test_an_empty_file_is_an_empty_tail(self):
        self.path.write_text("", encoding="utf-8")
        self.assertEqual(audit.tail(), [])

    def test_only_the_last_n_records_are_returned(self):
        for i in range(5):
            audit.write("e", i=i)
        self.assertEqual([r["i"] for r in audit.tail(2)], [3, 4])

    def test_asking_for_more_than_exists_returns_everything(self):
        audit.write("one")
        audit.write("two")
        self.assertEqual([r["event"] for r in audit.tail(100)], ["one", "two"])

    def test_the_default_is_twenty(self):
        for i in range(25):
            audit.write("e", i=i)
        got = audit.tail()
        self.assertEqual(len(got), 20)
        self.assertEqual(got[0]["i"], 5)

    def test_a_corrupt_line_becomes_a_raw_record_and_does_not_stop_the_tail(self):
        self.path.write_text('{"ok":1}\nnot json\n{"ok":2}\n', encoding="utf-8")
        self.assertEqual(audit.tail(3), [{"ok": 1}, {"raw": "not json"}, {"ok": 2}])

    def test_a_blank_line_is_a_raw_record(self):
        self.path.write_text("\n", encoding="utf-8")
        self.assertEqual(audit.tail(), [{"raw": ""}])

    def test_undecodable_bytes_do_not_raise(self):
        self.path.write_bytes(b'{"ok":1}\n\xff\xfe\n')
        first, second = audit.tail()
        self.assertEqual(first, {"ok": 1})
        self.assertIn("raw", second)

    def test_crlf_lines_parse(self):
        self.path.write_bytes(b'{"ok":1}\r\n{"ok":2}\r\n')
        self.assertEqual(audit.tail(), [{"ok": 1}, {"ok": 2}])

    def test_tail_zero_is_nothing_not_the_whole_file(self):
        # list[-0:] is the whole list; tail(0) now means zero rows.
        audit.write("one")
        audit.write("two")
        self.assertEqual(audit.tail(0), [])

    def test_a_non_finite_float_writes_no_unparseable_row(self):
        # Python emits bare NaN/Infinity; serde_json in the dashboard rejects it.
        import json
        audit.write("one")
        audit.write("nan", value=float("nan"))
        for line in audit.AUDIT.read_text(encoding="utf-8").splitlines():
            json.loads(line, parse_constant=lambda c: (_ for _ in ()).throw(ValueError(c)))


class CommandLine(_AuditCase):
    """`python audit.py [n]` prints the tail, executed against a temporary copy.

    The source executed is byte-identical to audit.py and compiled under
    audit.py's own filename (so coverage attributes it correctly), but
    ``__file__`` points at a throwaway copy: HERE - and therefore AUDIT -
    resolves inside the temp directory, never to the real audit.jsonl.
    """

    def _run(self, *argv: str) -> str:
        src = pathlib.Path(audit.__file__).read_text(encoding="utf-8")
        copy = self.tmp / "audit.py"
        copy.write_text(src, encoding="utf-8")
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["audit.py", *argv]), redirect_stdout(out):
            exec(compile(src, audit.__file__, "exec"),
                 {"__name__": "__main__", "__file__": str(copy)})
        return out.getvalue()

    def test_the_requested_number_of_records_is_printed(self):
        for event in ("one", "two", "three"):
            audit.write(event)
        out = self._run("2")
        self.assertIn('"two"', out)
        self.assertIn('"three"', out)
        self.assertNotIn('"one"', out)

    def test_no_argument_prints_the_default_twenty(self):
        for i in range(25):
            audit.write("e", i=i)
        out = self._run()
        self.assertEqual(out.count('"event": "e"'), 20)
        self.assertIn('"i": 5\n', out)
        self.assertNotIn('"i": 4\n', out)


if __name__ == "__main__":
    unittest.main()
