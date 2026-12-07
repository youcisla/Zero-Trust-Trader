"""Edge coverage for forward_log: refusals, the CLI, and settlement via main.

The rules themselves are pinned in test_forward_log.py; these pin the paths
around them - a malformed log line, the append that must create its directory,
the three commands through main(), and settlement driven by a patched bars
provider so the live terminal is never touched.
"""

from __future__ import annotations

import contextlib
import copy
import io
import json
import pathlib
import runpy
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import _forward_fixtures as ffi  # noqa: E402
import forward_log as fl  # noqa: E402

SPEC = fl.load_spec()
BAR_T = 1_000_000
NOW = "2026-12-07T01:00:00Z"


def candidate(symbol="EURUSD", family="donchian", side="long", bar_t=BAR_T):
    mid, risk = 100.0, 1.5
    entry = mid + 0.01 if side == "long" else mid
    return {
        "symbol": symbol, "strategy": family, "timeframe": "M15",
        "current": {"side": side, "reference_ask": mid + 0.01, "reference_bid": mid,
                    "proposed_entry": entry,
                    "proposed_stop": entry - risk if side == "long" else entry + risk,
                    "risk": risk, "atr14": 1.0},
        "significance": {"z": 2.0, "t_stat_R": 2.1, "z_crit_bonferroni": 5.1,
                         "n_tests": 221546},
        "permutation": {"p_value": 0.031},
        "data": {"last_t": bar_t},
    }


def payload(*results, scan_id="scan1"):
    return {"scan_id": scan_id, "gate": "t", "permutations": 1000, "seed": 19,
            "results": list(results)}


def bars(n=120, stop_hit=False, short_stop_hit=False, offset=0):
    t = np.arange(n, dtype=float) * 900 + BAR_T - 60 * 900
    c = np.full(n, 100.0)
    h = np.full(n, 100.5)
    l = np.full(n, 99.5)
    i0 = 60
    if stop_hit:
        l[i0 + 2] = 98.0    # below the long stop at 98.51
        h[i0 + 2] = 100.2
    if short_stop_hit:
        h[i0 + 2] = 103.0   # above the short stop at 101.5
    return {"symbol": "SYN", "tf": "M15", "offset": offset, "t": t, "o": c.copy(),
            "h": h, "l": l, "c": c, "v": np.ones(n)}


def write_rows(path: pathlib.Path, rows: list[dict]) -> pathlib.Path:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    return path


class ReadRows(unittest.TestCase):
    def test_a_log_that_does_not_exist_reads_as_empty(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(fl.read_rows(pathlib.Path(d) / "none.jsonl"), [])

    def test_blank_lines_are_skipped_and_valid_rows_returned(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            log.write_text('{"event": "open", "signal_id": "a", "symbol": "EURUSD"}\n\n'
                           '{"event": "close", "signal_id": "a", "R": 0.5}\n',
                           encoding="utf-8")
            rows = fl.read_rows(log)
        self.assertEqual([r["event"] for r in rows], ["open", "close"])

    def test_a_line_that_is_not_json_is_refused_with_its_line_number(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            log.write_text('{"event": "open", "signal_id": "a", "symbol": "EURUSD"}\nnot json\n',
                           encoding="utf-8")
            with self.assertRaises(fl.Refused) as caught:
                fl.read_rows(log)
        self.assertIn("line 2 is not JSON", str(caught.exception))

    def test_a_row_that_is_not_an_open_or_close_row_is_refused(self):
        for bad in ("[1, 2]", '{"event": "note"}'):
            with self.subTest(bad=bad), tempfile.TemporaryDirectory() as d:
                log = pathlib.Path(d) / "signals.jsonl"
                log.write_text(bad + "\n", encoding="utf-8")
                with self.assertRaises(fl.Refused) as caught:
                    fl.read_rows(log)
                self.assertIn("line 1 is not an open/close row",
                              str(caught.exception))


class AppendRows(unittest.TestCase):
    def test_empty_rows_write_nothing_not_even_the_directory(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "missing" / "signals.jsonl"
            fl.append_rows([], log)
            self.assertFalse(log.parent.exists())

    def test_it_creates_the_directory_and_appends_sorted_json_lines(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "a" / "b" / "signals.jsonl"
            fl.append_rows([{"event": "open", "signal_id": "x"},
                            {"event": "close", "signal_id": "x", "R": -1.0}], log)
            fl.append_rows([{"event": "open", "signal_id": "y"}], log)
            lines = log.read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(lines), 3)
        self.assertEqual(lines[0],
                         json.dumps({"event": "open", "signal_id": "x"},
                                    sort_keys=True))
        self.assertEqual(json.loads(lines[2])["signal_id"], "y")


class OpenBySymbol(unittest.TestCase):
    def test_mixed_rows_yield_only_opens_without_a_close(self):
        rows = [
            {"event": "open", "signal_id": "a", "symbol": "EURUSD"},
            {"event": "close", "signal_id": "a"},
            {"event": "open", "signal_id": "b", "symbol": "XAUUSD"},
            {"event": "close", "signal_id": "zzz"},
            {"event": "open", "signal_id": "b", "symbol": "XAUUSD"},
        ]
        opens = fl.open_by_symbol(rows)
        self.assertEqual(set(opens), {"b"})
        self.assertIs(opens["b"], rows[-1])   # a repeated open keeps the latest row


class RecordEdges(unittest.TestCase):
    def test_a_scan_on_another_timeframe_is_refused(self):
        row = candidate()
        row["timeframe"] = "H1"
        with self.assertRaises(fl.Refused) as caught:
            fl.record(payload(row), SPEC, [], NOW)
        self.assertIn("is not M15", str(caught.exception))

    def test_a_family_the_spec_never_froze_is_refused(self):
        with self.assertRaises(fl.Refused) as caught:
            fl.record(payload(candidate(family="macd")), SPEC, [], NOW)
        self.assertIn("macd is not in the spec", str(caught.exception))

    def test_a_spec_without_a_sample_size_is_refused(self):
        spec = copy.deepcopy(SPEC)
        spec["statistics"]["n_min"] = 0
        with self.assertRaises(fl.Refused) as caught:
            fl.record(payload(candidate()), spec, [], NOW)
        self.assertIn("no n_min", str(caught.exception))

    def test_a_candidate_without_a_side_is_skipped(self):
        self.assertEqual(fl.record(payload(candidate(side="flat")), SPEC, [], NOW), [])

    def test_a_candidate_with_an_impossible_quote_is_skipped(self):
        for ask, bid in ((100.0, 100.0), ("x", 100.0), (100.01, None)):
            row = candidate()
            row["current"]["reference_ask"], row["current"]["reference_bid"] = ask, bid
            with self.subTest(ask=ask, bid=bid):
                self.assertEqual(fl.record(payload(row), SPEC, [], NOW), [])

    def test_a_candidate_with_an_unusable_entry_stop_or_risk_is_skipped(self):
        for field, value in (("proposed_entry", float("nan")),
                             ("proposed_stop", "oops"),
                             ("risk", 0.0)):
            row = candidate()
            row["current"][field] = value
            with self.subTest(field=field, value=value):
                self.assertEqual(fl.record(payload(row), SPEC, [], NOW), [])

    def test_a_signal_id_already_in_the_log_is_skipped(self):
        rows = [{"event": "close", "signal_id": "scan1:EURUSD:donchian:long"}]
        self.assertEqual(fl.record(payload(candidate()), SPEC, rows, NOW), [])


class SettleEdges(unittest.TestCase):
    def _open(self, side="long"):
        return fl.record(payload(candidate("SYN", "donchian", side)), SPEC, [],
                         NOW)

    def test_the_bar_the_scan_saw_must_exist_in_the_series(self):
        moved = bars()
        moved["t"] = moved["t"] + 1   # the recorded bar_t is no longer present
        self.assertEqual(fl.settle(self._open(), SPEC, lambda symbol: moved), [])

    def test_a_trade_that_reaches_its_horizon_is_settled(self):
        # offset BAR_T keeps the broker clock before the session close, so the
        # horizon is what ends the trade
        closed = fl.settle(self._open(), SPEC, lambda symbol: bars(offset=BAR_T))
        self.assertEqual(len(closed), 1)
        self.assertEqual(closed[0]["exit_reason"], "horizon")
        self.assertNotAlmostEqual(closed[0]["R"], -1.0, places=6)

    def test_a_session_close_settles_the_trade(self):
        # offset -18000 s pushes the broker minute-of-day past the 17:00 close
        closed = fl.settle(self._open(), SPEC, lambda symbol: bars(offset=-18000))
        self.assertEqual(len(closed), 1)
        self.assertEqual(closed[0]["exit_reason"], "session")

    def test_a_short_trade_stopped_on_the_ask_settles_at_minus_one(self):
        closed = fl.settle(self._open("short"), SPEC,
                           lambda symbol: bars(short_stop_hit=True))
        self.assertEqual(len(closed), 1)
        self.assertEqual(closed[0]["exit_reason"], "stop")
        self.assertAlmostEqual(closed[0]["R"], -1.0, places=6)


class SuspectedBugs(unittest.TestCase):
    def test_an_open_row_without_its_identity_is_refused_not_a_keyerror(self):
        # A row without signal_id/symbol is refused with a message, not a bare
        # KeyError from a later subscript.
        rows = [{"event": "open"}]
        with self.assertRaises(fl.Refused):
            fl.record(payload(), SPEC, rows, NOW)


class MainRecord(unittest.TestCase):
    def test_record_appends_to_the_log_and_reports_the_open_count(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "nested" / "signals.jsonl"
            results = pathlib.Path(d) / "tier3_results.json"
            doc = payload(candidate())
            doc["spec"] = ffi.scan_spec()
            doc["generated_utc"] = "2026-12-07 10:01:44"
            results.write_text(json.dumps(doc), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                rc = fl.main(["record", "--log", str(log),
                              "--results", str(results)])
            lines = log.read_text(encoding="utf-8").splitlines()
        self.assertEqual(rc, 0)
        self.assertIn("recorded 1 shadow signal(s); 1 open", out.getvalue())
        self.assertEqual(len(lines), 1)
        self.assertEqual(json.loads(lines[0])["signal_utc"],
                         "2026-12-07T10:01:44Z")

    def test_record_refuses_a_spec_that_does_not_verify(self):
        with tempfile.TemporaryDirectory() as d:
            spec = pathlib.Path(d) / "spec.json"
            doc = json.loads(fl.SPEC.read_text(encoding="utf-8"))
            doc["statistics"]["n_min"] = 1
            spec.write_text(json.dumps(doc), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                rc = fl.main(["record", "--spec", str(spec),
                              "--log", str(pathlib.Path(d) / "log.jsonl")])
        self.assertEqual(rc, 1)
        self.assertIn("refused: forward spec does not verify", out.getvalue())

    def test_record_refuses_when_the_scan_artifact_is_missing(self):
        with tempfile.TemporaryDirectory() as d:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                rc = fl.main(["record", "--log", str(pathlib.Path(d) / "log.jsonl"),
                              "--results", str(pathlib.Path(d) / "nope.json")])
        self.assertEqual(rc, 1)
        self.assertIn("refused: no scan artifact at nope.json", out.getvalue())

    def test_record_refuses_an_unreadable_scan_artifact(self):
        with tempfile.TemporaryDirectory() as d:
            results = pathlib.Path(d) / "tier3_results.json"
            results.write_text("{not json", encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                rc = fl.main(["record", "--log", str(pathlib.Path(d) / "log.jsonl"),
                              "--results", str(results)])
        self.assertEqual(rc, 1)
        self.assertIn("refused:", out.getvalue())


class MainSettle(unittest.TestCase):
    @contextlib.contextmanager
    def _terminal(self, fetch):
        with mock.patch("process_lock.acquire", return_value=True), \
             mock.patch("process_lock.release") as release, \
             mock.patch("marketdata.connect"), \
             mock.patch("marketdata.broker_offset", return_value=0), \
             mock.patch("marketdata.fetch", side_effect=fetch) as fetched, \
             mock.patch("marketdata.release_auto_selected") as released:
            yield fetched, release, released

    def _log(self, d, rows):
        return write_rows(pathlib.Path(d) / "signals.jsonl", rows)

    def test_a_stop_settles_and_a_second_settle_adds_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            log = self._log(d, fl.record(payload(candidate("SYN")), SPEC, [], NOW))
            with self._terminal(lambda *a: bars(stop_hit=True)):
                self.assertEqual(fl.main(["settle", "--log", str(log)]), 0)
            rows = [json.loads(line) for line in
                    log.read_text(encoding="utf-8").splitlines()]
            self.assertEqual([r["event"] for r in rows], ["open", "close"])
            self.assertEqual(rows[1]["exit_reason"], "stop")

            with self._terminal(lambda *a: bars(stop_hit=True)):
                self.assertEqual(fl.main(["settle", "--log", str(log)]), 0)
            self.assertEqual(len(log.read_text(encoding="utf-8").splitlines()), 2)

    def test_a_horizon_not_yet_reached_is_not_settled(self):
        with tempfile.TemporaryDirectory() as d:
            log = self._log(d, fl.record(payload(candidate("SYN")), SPEC, [], NOW))
            with self._terminal(lambda *a: bars(n=70)):
                self.assertEqual(fl.main(["settle", "--log", str(log)]), 0)
            self.assertEqual(len(log.read_text(encoding="utf-8").splitlines()), 1)

    def test_two_open_rows_on_one_symbol_fetch_the_bars_once(self):
        first = fl.record(payload(candidate("SYN"), scan_id="s1"), SPEC, [], NOW)
        second = fl.record(payload(candidate("SYN"), scan_id="s2"), SPEC, [], NOW)
        with tempfile.TemporaryDirectory() as d:
            log = self._log(d, first + second)
            with self._terminal(lambda *a: bars(stop_hit=True)) as (fetched, _, _):
                self.assertEqual(fl.main(["settle", "--log", str(log)]), 0)
            self.assertEqual(fetched.call_count, 1)
            self.assertEqual(len(log.read_text(encoding="utf-8").splitlines()), 4)


class MainStatus(unittest.TestCase):
    def _status(self, log):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = fl.main(["status", "--log", str(log)])
        return rc, out.getvalue()

    def test_status_with_nothing_logged(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            log.write_text("", encoding="utf-8")
            rc, out = self._status(log)
        self.assertEqual(rc, 0)
        self.assertIn("open 0 | closed 0 | n_min", out)
        self.assertIn("mean R -", out)

    def test_status_means_the_closed_R(self):
        rows = [
            {"event": "open", "signal_id": "a", "symbol": "EURUSD"},
            {"event": "close", "signal_id": "a", "R": 1.5},
            {"event": "open", "signal_id": "e", "symbol": "XAUUSD"},
        ]
        with tempfile.TemporaryDirectory() as d:
            rc, out = self._status(write_rows(pathlib.Path(d) / "signals.jsonl",
                                              rows))
        self.assertEqual(rc, 0)
        self.assertIn("open 1 | closed 1 | n_min", out)
        self.assertIn("mean R +1.5000", out)

    def test_a_close_that_cannot_be_a_settled_trade_is_refused(self):
        # A null or non-numeric R, or a close with no open, is corruption:
        # status must not quietly average around it.
        for bad in ({"event": "close", "signal_id": "b", "R": 0.5},
                    {"event": "close", "signal_id": "a", "R": None},
                    {"event": "close", "signal_id": "a", "R": "n/a"}):
            with self.subTest(bad=bad), tempfile.TemporaryDirectory() as d:
                rows = [{"event": "open", "signal_id": "a", "symbol": "EURUSD"}, bad]
                rc, out = self._status(write_rows(pathlib.Path(d) / "signals.jsonl", rows))
                self.assertEqual(rc, 1)
                self.assertIn("refused", out)


class MainRefusals(unittest.TestCase):
    def test_a_log_path_that_cannot_be_read_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                rc = fl.main(["status", "--log", d])   # a directory, not a file
        self.assertEqual(rc, 1)
        self.assertIn("refused:", out.getvalue())

    def test_the_module_entry_point_exits_with_main_status(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            log.write_text("", encoding="utf-8")
            with mock.patch.object(sys, "argv",
                                  ["forward_log", "status", "--log", str(log)]), \
                 contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaises(SystemExit) as caught:
                    runpy.run_module("forward_log", run_name="__main__")
        self.assertEqual(caught.exception.code, 0)


if __name__ == "__main__":
    unittest.main()
