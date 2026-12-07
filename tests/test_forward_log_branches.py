"""The last two refusal branches in read_rows.

A row that is a well-formed open/close row but carries no identity is refused
with a message, not accepted and then blown up by a later subscript. The two
guards are separate: every row needs a string signal_id, and an open row also
needs a symbol to be settled on. The rest of the log rules are pinned in
test_forward_log.py and test_forward_log_edges.py.
"""

from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import forward_log as fl  # noqa: E402


def write_log(directory: str, rows: list[dict]) -> pathlib.Path:
    log = pathlib.Path(directory) / "signals.jsonl"
    log.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    return log


class ReadRowsIdentity(unittest.TestCase):
    def test_a_row_without_a_string_signal_id_is_refused(self):
        for bad in ({"event": "open", "symbol": "EURUSD"},            # absent
                    {"event": "close", "signal_id": 7}):             # not a str
            with self.subTest(bad=bad), tempfile.TemporaryDirectory() as d:
                with self.assertRaises(fl.Refused) as caught:
                    fl.read_rows(write_log(d, [bad]))
                self.assertIn("line 1 has no signal_id", str(caught.exception))

    def test_an_open_row_without_a_symbol_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(fl.Refused) as caught:
                fl.read_rows(write_log(d, [{"event": "open", "signal_id": "a"}]))
        self.assertIn("line 1 has no symbol", str(caught.exception))

    def test_a_close_row_needs_no_symbol(self):
        # The symbol guard belongs to open rows only: a close row is identified
        # by its signal_id alone.
        with tempfile.TemporaryDirectory() as d:
            rows = fl.read_rows(write_log(d, [
                {"event": "open", "signal_id": "a", "symbol": "EURUSD"},
                {"event": "close", "signal_id": "a", "R": 0.5}]))
        self.assertEqual([r["event"] for r in rows], ["open", "close"])


if __name__ == "__main__":
    unittest.main()
