"""Edge cases for backup_market_watch.py: the command path, restore, refusals.

test_backup_tool.py already proves that the module imports and that
artifact_symbols() returns a set. This file drives main() against a fake
terminal (nothing here touches a real one) and exercises the artifact parsers'
failure paths, the empty Market Watch, duplicate/reordered entries and the
restore refusals.

Host independence: paths come from tempfile/pathlib, the written file is read
back through json.loads (so a Windows CRLF translation cannot matter) and the
only ordering the tests pin is Python's locale-independent string ordering.
Fixtures stay ASCII because the writer uses the platform's default encoding.
"""

from __future__ import annotations

import contextlib
import datetime
import io
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]
import _mt5stub  # noqa: E402

_mt5stub.install()
import backup_market_watch as bmw  # noqa: E402


class FakeTerminal:
    """A MetaTrader5 stand-in: records calls, returns what the test sets."""

    def __init__(self, symbols=(), select_result=True, initialize_result=True):
        self.symbols = symbols
        self.select_result = select_result
        self.initialize_result = initialize_result
        self.selected: list[tuple[str, bool]] = []
        self.initialized = 0
        self.shutdowns = 0

    def initialize(self):
        self.initialized += 1
        return self.initialize_result

    def last_error(self):
        return (0, "not running")

    def shutdown(self):
        self.shutdowns += 1

    def symbols_get(self):
        return self.symbols

    def symbol_select(self, name, enable=True):
        self.selected.append((name, enable))
        if callable(self.select_result):
            return self.select_result(name)
        return self.select_result


def sym(name, visible=True):
    return types.SimpleNamespace(
        name=name, visible=visible, path=f"{name}.m", description=f"{name} fixture"
    )


def _run(tmp, terminal, argv=(), out=None):
    """Call bmw.main() with the tree and the terminal redirected."""
    target = Path(tmp) / "my_market_watch.json" if out is None else Path(out)
    buf = io.StringIO()
    with (
        mock.patch.object(bmw, "HERE", Path(tmp)),
        mock.patch.object(bmw, "OUT", target),
        mock.patch.object(bmw, "mt5", terminal),
        mock.patch.object(sys, "argv", ["backup_market_watch.py", *argv]),
        contextlib.redirect_stdout(buf),
    ):
        rc = bmw.main()
    return rc, buf.getvalue()


class ArtifactSymbols(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        patcher = mock.patch.object(bmw, "HERE", self.dir)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write(self, name, doc):
        text = doc if isinstance(doc, str) else json.dumps(doc)
        (self.dir / name).write_text(text, encoding="utf-8")

    def read(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            names = bmw.artifact_symbols()
        return names, buf.getvalue()

    def test_reads_every_artifact_shape_and_ignores_lookalike_files(self):
        self.write(
            "tier1_universe_2026.json",
            {"symbols": [{"symbol": "EURUSD"}, {"symbol": "XAUUSD"}]},
        )
        self.write(
            "tier1_universe_old.json",
            {"symbols": [{"symbol": "EURUSD"}, {"symbol": "BTCUSD"}]},
        )
        # Only tier1_universe*.json is in the glob; this must not be read.
        self.write("tier1_notes.json", "not json at all")
        self.write(
            "tier2_candidates.json",
            {
                "top": [{"symbol": "US30"}, "junk", {"no": "symbol"}],
                "all_hits": None,
                "deduped": [{"symbol": "NAS100"}],
            },
        )
        self.write(
            "tier3_results.json", {"results": [{"symbol": "GER40"}, 7, {"symbol": ""}]}
        )

        names, out = self.read()

        self.assertEqual(
            names, {"EURUSD", "XAUUSD", "BTCUSD", "US30", "NAS100", "GER40"}
        )
        self.assertEqual(out, "")

    def test_missing_tier2_and_tier3_artifacts_are_not_an_error(self):
        self.write("tier1_universe_2026.json", {"symbols": [{"symbol": "EURUSD"}]})
        names, out = self.read()
        self.assertEqual(names, {"EURUSD"})
        self.assertNotIn("!", out)

    def test_malformed_tier1_file_is_reported_and_skipped(self):
        self.write("tier1_universe_bad.json", "{not json")
        self.write("tier1_universe_good.json", {"symbols": [{"symbol": "EURUSD"}]})

        names, out = self.read()

        self.assertEqual(names, {"EURUSD"})
        self.assertIn("tier1_universe_bad.json", out)

    def test_malformed_tier2_and_tier3_files_are_reported_and_skipped(self):
        self.write("tier2_candidates.json", "{not json")
        self.write("tier3_results.json", "[1, 2")

        names, out = self.read()

        self.assertEqual(names, set())
        self.assertIn("tier2_candidates.json", out)
        self.assertIn("tier3_results.json", out)

    def test_a_bad_tier1_row_keeps_the_names_already_added(self):
        # The try wraps the whole file, so the first bad row abandons the rest
        # of that file but does not undo what was already collected.
        self.write(
            "tier1_universe_x.json", {"symbols": [{"symbol": "AAA"}, {"nope": 1}]}
        )

        names, out = self.read()

        self.assertEqual(names, {"AAA"})
        self.assertIn("tier1_universe_x.json", out)

    def test_a_non_dict_tier2_artifact_is_reported_and_skipped(self):
        # A valid-JSON but non-dict artifact (a list) used to reach doc.get()
        # and kill the backup. It is now named like any other bad artifact.
        self.write("tier2_candidates.json", [{"symbol": "EURUSD"}])

        names, text = self.read()
        self.assertIn("tier2_candidates.json: not a JSON object", text)
        self.assertEqual(names, set())


class CommandPath(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def test_backup_writes_only_visible_symbols_we_do_not_own(self):
        (self.dir / "tier1_universe_2026.json").write_text(
            json.dumps({"symbols": [{"symbol": "EURUSD"}]}), encoding="utf-8"
        )
        (self.dir / "tier2_candidates.json").write_text(
            json.dumps({"top": [{"symbol": "XAUUSD"}]}), encoding="utf-8"
        )
        terminal = FakeTerminal(
            symbols=[
                sym("ZZZ"),
                sym("EURUSD"),
                sym("HIDDEN", visible=False),
                sym("AAA"),
            ]
        )

        rc, out = _run(self.dir, terminal)

        self.assertEqual(rc, 0)
        self.assertIn("2 personal symbols", out)
        doc = json.loads((self.dir / "my_market_watch.json").read_text())
        self.assertEqual(doc["count"], 2)
        self.assertEqual([r["name"] for r in doc["symbols"]], ["AAA", "ZZZ"])
        self.assertEqual(doc["symbols"][0]["path"], "AAA.m")
        self.assertEqual(doc["symbols"][0]["description"], "AAA fixture")
        self.assertIn("--restore", doc["_note"])
        self.assertRegex(doc["saved_utc"], r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")
        self.assertEqual(terminal.shutdowns, 1)

    def test_saved_utc_is_utc_and_deterministic(self):
        fixed = datetime.datetime(2026, 12, 7, 10, 30, 0, tzinfo=datetime.timezone.utc)
        with mock.patch.object(datetime, "datetime") as clock:
            clock.now.return_value = fixed
            _run(self.dir, FakeTerminal(symbols=[sym("AAA")]))
            clock.now.assert_called_once_with(datetime.timezone.utc)
        doc = json.loads((self.dir / "my_market_watch.json").read_text())
        self.assertEqual(doc["saved_utc"], "2026-12-07 10:30:00")

    def test_empty_market_watch_writes_an_empty_backup(self):
        rc, out = _run(self.dir, FakeTerminal(symbols=()))

        self.assertEqual(rc, 0)
        self.assertIn("0 personal symbols", out)
        doc = json.loads((self.dir / "my_market_watch.json").read_text())
        self.assertEqual(doc["count"], 0)
        self.assertEqual(doc["symbols"], [])

    def test_reordered_and_duplicate_entries_are_sorted_not_deduped(self):
        # sorted() is code-point order, identical on Windows and Linux (and not
        # locale-aware): uppercase before lowercase. Market Watch cannot hold
        # duplicates, so the tool only sorts - it never dedupes.
        terminal = FakeTerminal(
            symbols=[sym("eurusd"), sym("XAUUSD"), sym("EURUSD"), sym("eurusd")]
        )

        _run(self.dir, terminal)

        doc = json.loads((self.dir / "my_market_watch.json").read_text())
        self.assertEqual(
            [r["name"] for r in doc["symbols"]],
            ["EURUSD", "XAUUSD", "eurusd", "eurusd"],
        )

    def test_a_dead_terminal_refuses_with_a_message(self):
        # initialize() is now checked: symbols_get() is None when the terminal
        # is down, and iterating it used to die with a TypeError.
        terminal = FakeTerminal(symbols=None, initialize_result=False)

        rc, text = _run(self.dir, terminal)

        self.assertEqual(rc, 2)
        self.assertIn("terminal unavailable", text)
        self.assertFalse((self.dir / "my_market_watch.json").exists())

    def test_a_write_failure_propagates_and_writes_nothing(self):
        target = self.dir / "missing" / "my_market_watch.json"
        terminal = FakeTerminal(symbols=[sym("AAA")])

        with self.assertRaises(OSError):
            _run(self.dir, terminal, out=target)

        self.assertFalse(target.exists())

    def test_the_script_entry_point_exits_through_system_exit(self):
        # Run the file as a script with --help: argparse exits before the
        # terminal is touched or anything is written, so the __main__ guard is
        # covered without dropping a backup into the repository.
        import runpy

        buf = io.StringIO()
        with (
            mock.patch.object(sys, "argv", ["backup_market_watch.py", "--help"]),
            contextlib.redirect_stdout(buf),
        ):
            with self.assertRaises(SystemExit) as raised:
                runpy.run_path(
                    str(ROOT / "backup_market_watch.py"), run_name="__main__"
                )
        self.assertEqual(raised.exception.code, 0)
        self.assertIn("--restore", buf.getvalue())


class Restore(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.out = self.dir / "my_market_watch.json"

    def test_restore_without_a_backup_refuses(self):
        terminal = FakeTerminal()

        rc, out = _run(self.dir, terminal, argv=["--restore"])

        self.assertEqual(rc, 1)
        self.assertIn("no backup at", out)
        self.assertEqual(terminal.selected, [])

    def test_restore_selects_every_saved_symbol_and_counts_successes(self):
        self.out.write_text(
            json.dumps(
                {"symbols": [{"name": "AAA"}, {"name": "BBB"}, {"name": "CCC"}]}
            ),
            encoding="utf-8",
        )
        terminal = FakeTerminal(select_result=lambda name: name != "BBB")

        rc, out = _run(self.dir, terminal, argv=["--restore"])

        self.assertEqual(rc, 0)
        self.assertIn("restored 2/3", out)
        self.assertEqual(
            terminal.selected, [("AAA", True), ("BBB", True), ("CCC", True)]
        )

    def test_restore_with_a_corrupt_backup_refuses_cleanly(self):
        self.out.write_text("{not json", encoding="utf-8")

        rc, text = _run(self.dir, FakeTerminal(), argv=["--restore"])

        self.assertEqual(rc, 1)
        self.assertIn("backup unreadable", text)


if __name__ == "__main__":
    unittest.main()
