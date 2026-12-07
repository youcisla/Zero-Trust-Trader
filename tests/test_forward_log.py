"""The shadow log is append-only and only logs the frozen protocol.

These pin the three things that would otherwise silently invalidate the forward
test: a scan that is not the frozen configuration is refused, a symbol cannot be
counted twice while its shadow trade is open, and settlement is deterministic
from the recorded bar - with the open row left byte-for-byte intact.
"""

from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import forward_log as fl  # noqa: E402

SPEC = fl.load_spec()
BAR_T = 1_000_000


def candidate(symbol: str, family: str, side: str, bar_t: int = BAR_T) -> dict:
    mid, risk = 100.0, 1.5
    entry = mid + 0.01 if side == "long" else mid
    return {
        "symbol": symbol, "strategy": family, "timeframe": "M15",
        "current": {"side": side, "reference_ask": mid + 0.01, "reference_bid": mid,
                    "proposed_entry": entry,
                    "proposed_stop": entry - risk if side == "long" else entry + risk,
                    "risk": risk, "atr14": 1.0},
        "significance": {"z": 2.0, "t_stat_R": 2.1, "z_crit_bonferroni": 5.1, "n_tests": 221546},
        "permutation": {"p_value": 0.031},
        "data": {"last_t": bar_t},
    }


def payload(*results, scan_id: str = "scan1") -> dict:
    return {"scan_id": scan_id, "gate": "t", "permutations": 1000, "seed": 19,
            "results": list(results)}


def bars(n: int = 120, start: int = 900, stop_hit: bool = True) -> dict:
    t = np.arange(n, dtype=float) * 900 + BAR_T - 60 * 900
    c = np.full(n, 100.0)
    h = np.full(n, 100.5)
    l = np.full(n, 99.5)
    i0 = 60
    if stop_hit:
        l[i0 + 2] = 98.0   # below the long stop at 98.5
        h[i0 + 2] = 100.2
    return {"symbol": "SYN", "tf": "M15", "offset": 0, "t": t, "o": c.copy(),
            "h": h, "l": l, "c": c, "v": np.ones(n)}


class Record(unittest.TestCase):
    def test_one_row_per_candidate_with_the_frozen_hash(self):
        rows = fl.record(payload(candidate("EURUSD", "donchian", "long"),
                                 candidate("XAUUSD", "rsi", "short")), SPEC, [], "2026-12-07T01:00:00Z")
        self.assertEqual(len(rows), 2)
        for row in rows:
            self.assertEqual(row["event"], "open")
            self.assertEqual(row["spec_hash"], SPEC["spec_hash"])
            self.assertEqual(row["bar_t"], BAR_T)
            self.assertIsNone(row["R"])
        self.assertNotEqual(rows[0]["signal_id"], rows[1]["signal_id"])

    def test_a_second_signal_on_a_busy_symbol_is_not_a_second_observation(self):
        rows = fl.record(payload(candidate("EURUSD", "donchian", "long"),
                                 candidate("EURUSD", "rsi", "short")), SPEC, [], "2026-12-07T01:00:00Z")
        self.assertEqual([r["symbol"] for r in rows], ["EURUSD"])

    def test_an_open_row_keeps_the_symbol_busy_until_it_closes(self):
        first = fl.record(payload(candidate("EURUSD", "donchian", "long")), SPEC, [],
                          "2026-12-07T01:00:00Z")
        closed = first + [{"event": "close", "signal_id": first[0]["signal_id"], "R": 1.0}]
        again = fl.record(payload(candidate("EURUSD", "donchian", "long"), scan_id="scan2"),
                          SPEC, closed, "2026-12-07T02:00:00Z")
        self.assertEqual(len(again), 1)

    def test_a_scan_that_is_not_the_frozen_configuration_is_refused(self):
        for bad in ({"gate": "z"}, {"permutations": 300}, {"seed": 7}):
            with self.subTest(bad=bad), self.assertRaises(fl.Refused):
                fl.record({**payload(candidate("EURUSD", "donchian", "long")), **bad},
                          SPEC, [], "2026-12-07T01:00:00Z")

    def test_the_same_scan_is_never_recorded_twice(self):
        # A scheduled record runs against the same artifact every 15 minutes.
        payload_doc = payload(candidate("EURUSD", "donchian", "long"))
        first = fl.record(payload_doc, SPEC, [], "2026-12-07T01:00:00Z")
        self.assertEqual(len(first), 1)
        self.assertEqual(fl.record(payload_doc, SPEC, first, "2026-12-07T01:00:00Z"), [])

    def test_a_candidate_without_an_identified_entry_bar_is_skipped(self):
        row = candidate("EURUSD", "donchian", "long")
        row["data"] = {}
        self.assertEqual(fl.record(payload(row), SPEC, [], "2026-12-07T01:00:00Z"), [])

    def test_a_tampered_spec_is_refused_before_anything_is_logged(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "spec.json"
            doc = json.loads(fl.SPEC.read_text(encoding="utf-8"))
            doc["statistics"]["n_min"] = 1
            path.write_text(json.dumps(doc), encoding="utf-8")
            with self.assertRaises(fl.Refused):
                fl.load_spec(path)


class Settle(unittest.TestCase):
    def test_settle_refuses_the_terminal_when_a_scan_holds_it(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            with mock.patch("process_lock.acquire", return_value=False), \
                 mock.patch.object(fl, "settle") as settle:
                self.assertEqual(fl.main(["settle", "--log", str(log)]), 3)
                settle.assert_not_called()

    def _open(self, side="long"):
        return fl.record(payload(candidate("SYN", "donchian", side)), SPEC, [],
                         "2026-12-07T01:00:00Z")

    def test_a_stopped_trade_settles_at_minus_one_and_the_open_row_is_untouched(self):
        rows = self._open()
        before = json.dumps(rows[0], sort_keys=True)
        closed = fl.settle(rows, SPEC, lambda symbol: bars(stop_hit=True))
        self.assertEqual(len(closed), 1)
        self.assertEqual(closed[0]["exit_reason"], "stop")
        self.assertAlmostEqual(closed[0]["R"], -1.0, places=6)
        self.assertEqual(json.dumps(rows[0], sort_keys=True), before)

    def test_a_trade_still_inside_its_horizon_is_not_settled(self):
        rows = self._open()
        short = bars(n=70, stop_hit=False)   # entry at 60, horizon 32 not reached
        self.assertEqual(fl.settle(rows, SPEC, lambda symbol: short), [])

    def test_a_settled_signal_is_not_settled_twice(self):
        rows = self._open()
        closed = fl.settle(rows, SPEC, lambda symbol: bars())
        again = fl.settle(rows + closed, SPEC, lambda symbol: bars())
        self.assertEqual(again, [])

    def test_a_missing_bar_series_leaves_the_row_open(self):
        self.assertEqual(fl.settle(self._open(), SPEC, lambda symbol: None), [])


class Stamp(unittest.TestCase):
    def test_a_row_is_dated_by_the_scan_when_it_has_a_time(self):
        self.assertEqual(fl._stamp({"generated_utc": "2026-12-07 10:01:44"},
                                   "2026-12-07T10:07:00Z"), "2026-12-07T10:01:44Z")

    def test_a_missing_or_garbled_scan_time_falls_back_to_now(self):
        self.assertEqual(fl._stamp({}, "NOW"), "NOW")
        self.assertEqual(fl._stamp({"generated_utc": "not a time"}, "NOW"), "NOW")


if __name__ == "__main__":
    unittest.main()
