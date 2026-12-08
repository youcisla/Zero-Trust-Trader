"""Offline tests for news_edge.py: synthetic bars, synthetic items, no terminal.

The rule the whole module exists for is that a coincidence is never a trade, so
what is pinned here is the statistics, not just the plumbing: a planted edge is
detected, pure noise is not, a window that runs off the end of the series is
skipped rather than extrapolated, and changing bars after an item's window
cannot change its return. The CLI test injects its bars; nothing here reaches
MT5.
"""

from __future__ import annotations

import contextlib
import io
import json
import math
import random
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import desk_store  # noqa: E402
import news_edge as ne  # noqa: E402

BASE = 1_700_000_000.0  # an epoch that is not special


def stamp(index: float) -> str:
    when = datetime.fromtimestamp(BASE + index * 3600.0, timezone.utc)
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def series(closes) -> dict:
    return {"t": [BASE + i * 3600.0 for i in range(len(closes))], "c": list(closes)}


def item(index: float, stance: str = "risk_on", symbol: str = "SYN") -> dict:
    return {"ts": stamp(index), "symbol": symbol, "stance": stance,
            "headline": f"headline {index}"}


def make_db(root: Path, entries) -> Path:
    """Build the real desk schema and insert (ts, role, payload) answers."""
    con = desk_store.connect(root)
    try:
        for ts, role, payload in entries:
            cur = con.execute(
                "INSERT INTO runs (generated_utc, recorded_utc) VALUES (?, ?)", (ts, ts))
            text = payload if isinstance(payload, str) else json.dumps(payload)
            con.execute(
                "INSERT INTO answers (run_id, role, payload) VALUES (?, ?, ?)",
                (cur.lastrowid, role, text))
        con.commit()
    finally:
        con.close()
    return root / desk_store.DB


def planted():
    """Mostly flat bars that rise 1% a bar for four bars after each item time."""
    closes = [100.0 + 0.1 * ((i * 7) % 5) for i in range(120)]
    starts = tuple(10 + 8 * k for k in range(12))
    for start in starts:
        base = closes[start]
        for k in range(1, 5):
            closes[start + k] = base * (1.0 + 0.01 * k)
    return series(closes), [item(s) for s in starts]


def noise(seed: int = 3, n: int = 200) -> dict:
    rng = random.Random(seed)
    price, closes = 100.0, []
    for _ in range(n):
        price *= math.exp(rng.gauss(0.0, 0.002))
        closes.append(price)
    return series(closes)


class TestLoadItems(unittest.TestCase):
    def test_scout_items_only_one_record_per_symbol(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [
                ("2026-01-01T00:00:00Z", "scout", {"agent": "scout", "items": [
                    {"headline": "A", "symbols": ["SYN", "BTCUSD"], "stance": "risk_on"},
                    {"headline": "B", "symbols": [], "stance": "neutral"},
                ]}),
                # a rejected note keeps its content under "raw"
                ("2026-01-01T01:00:00Z", "scout", {"status": "rejected", "raw": {"items": [
                    {"headline": "C", "symbols": ["SYN"], "stance": "risk_off"}]}}),
                # a non-scout role is ignored
                ("2026-01-01T02:00:00Z", "jury", {"agent": "jury", "items": [
                    {"headline": "D", "symbols": ["SYN"], "stance": "risk_on"}]}),
                # a malformed payload does not crash the reader
                ("2026-01-01T03:00:00Z", "scout", "not json"),
                ("2026-01-01T04:00:00Z", "scout", "[1, 2]"),
                ("2026-01-01T05:00:00Z", "scout", {"raw": {}}),
                ("2026-01-01T06:00:00Z", "scout", {"items": [
                    {"headline": "E", "symbols": "SYN", "stance": "neutral"}]}),
            ])
            rows = list(ne.load_items(db))
        self.assertEqual([(r["headline"], r["symbol"], r["stance"]) for r in rows], [
            ("A", "SYN", "risk_on"), ("A", "BTCUSD", "risk_on"), ("C", "SYN", "risk_off")])
        self.assertEqual(rows[0]["ts"], "2026-01-01T00:00:00Z")

    def test_missing_database_is_not_created(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = Path(tmp) / "absent.sqlite"
            with self.assertRaises(sqlite3.OperationalError):
                list(ne.load_items(missing))
            self.assertFalse(missing.exists())  # mode=ro, not a silent create

    def test_database_is_left_untouched(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [
                ("2026-01-01T00:00:00Z", "scout",
                 {"items": [{"headline": "A", "symbols": ["SYN"], "stance": "risk_on"}]})])
            before = db.read_bytes()
            list(ne.load_items(db))
            self.assertEqual(db.read_bytes(), before)


class TestPricesFor(unittest.TestCase):
    def test_mapping_provider(self):
        bars = {"SYN": series([1.0, 2.0, 3.0])}
        times, closes = ne.prices_for("SYN", bars)
        self.assertEqual(closes, [1.0, 2.0, 3.0])
        self.assertEqual(times[0], BASE)

    def test_callable_provider(self):
        bars = lambda symbol: series([5.0]) if symbol == "SYN" else None  # noqa: E731
        self.assertEqual(ne.prices_for("SYN", bars), ([BASE], [5.0]))
        self.assertIsNone(ne.prices_for("OTHER", bars))

    def test_broker_offset_is_subtracted(self):
        times, _ = ne.prices_for("SYN", {"t": [BASE + 7200.0], "c": [4.0], "offset": 7200})
        self.assertEqual(times, [BASE])

    def test_missing_symbol_is_none(self):
        self.assertIsNone(ne.prices_for("SYN", {"OTHER": series([1.0])}))
        self.assertIsNone(ne.prices_for("SYN", {}))

    def test_unusable_prices_are_none(self):
        self.assertIsNone(ne.prices_for("SYN", {"t": ["x"], "c": [1.0]}))
        self.assertIsNone(ne.prices_for("SYN", {"t": [1.0], "c": [0.0]}))


class TestForwardReturns(unittest.TestCase):
    def test_known_return(self):
        bars = series([100.0, 101.0, 102.0, 103.0, 104.0, 105.0])
        rows = ne.forward_returns([item(1)], bars, [2])
        # entry: last bar <= hour 1 (101.0); exit: last bar <= hour 3 (103.0)
        self.assertAlmostEqual(rows[0]["return_pct"], (103.0 / 101.0 - 1.0) * 100.0)

    def test_item_near_the_end_is_skipped_not_extrapolated(self):
        bars = series([100.0] * 60)
        rows = ne.forward_returns([item(20), item(58)], bars, [4])
        self.assertEqual([r["ts"] for r in rows], [stamp(20)])

    def test_window_past_last_bar_is_skipped_for_that_horizon_only(self):
        bars = series([100.0] * 10)
        rows = ne.forward_returns([item(7)], bars, [1, 4])
        self.assertEqual([r["horizon"] for r in rows], [1])

    def test_no_lookahead(self):
        closes = [100.0 + i for i in range(60)]
        bars = series(closes)
        changed = series(closes[:25] + [9999.0] * 35)  # everything after the window
        first = ne.forward_returns([item(20)], bars, [4])[0]["return_pct"]
        second = ne.forward_returns([item(20)], changed, [4])[0]["return_pct"]
        self.assertEqual(first, second)

    def test_unparseable_time_is_skipped(self):
        rows = ne.forward_returns(
            [{"ts": "not a time", "symbol": "SYN", "stance": "risk_on"},
             {"symbol": "SYN", "stance": "risk_on"}],
            series([1.0, 2.0]), [1])
        self.assertEqual(rows, [])

    def test_naive_stamp_is_read_as_utc(self):
        self.assertEqual(ne._epoch("2026-01-01T00:00:00"),
                         ne._epoch("2026-01-01T00:00:00Z"))
        self.assertIsNone(ne._epoch(None))

    def test_no_bar_after_the_item_inside_the_window(self):
        bars = {"t": [BASE, BASE + 7200.0], "c": [1.0, 2.0]}
        self.assertEqual(ne.forward_returns([item(0)], bars, [1]), [])


class TestEvaluate(unittest.TestCase):
    def test_planted_edge_is_detected(self):
        bars, items = planted()
        rows = ne.evaluate(items, bars, [4], permutations=400, seed=19)
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertGreater(row["mean"], 3.0)
        self.assertLess(row["p"], 0.01)
        self.assertEqual(row["verdict"], ne.CANDIDATE)

    def test_pure_noise_is_not_detected(self):
        bars = noise()
        rng = random.Random(11)
        stances = ("risk_on", "risk_off", "neutral")
        items = [item(t, stances[i % 3]) for i, t in enumerate(rng.sample(range(5, 180), 12))]
        rows = ne.evaluate(items, bars, [1, 4], permutations=300, seed=7)
        self.assertTrue(rows)
        for row in rows:
            self.assertEqual(row["verdict"], ne.NO_EVIDENCE, row)

    def test_every_cell_is_reported(self):
        bars = {"SYN": series([100.0] * 40)}
        items = [item(5, "risk_on"), item(10, "risk_off", "OTHER"), item(15, "odd")]
        rows = ne.evaluate(items, bars, [1, 2], permutations=20, seed=1)
        cells = {(r["stance"], r["horizon"]) for r in rows}
        # OTHER has no bars, so only the stance/horizon pairs with returns appear
        self.assertEqual(cells, {("risk_on", 1), ("risk_on", 2),
                                 ("odd", 1), ("odd", 2)})
        for row in rows:
            self.assertIn(row["verdict"], (ne.NO_EVIDENCE, ne.CANDIDATE))

    def test_bootstrap_interval_contains_the_mean(self):
        bars = noise()
        items = [item(i, "risk_on") for i in range(0, 150, 5)]
        row = next(r for r in ne.evaluate(items, bars, [1], permutations=20, seed=5)
                   if r["stance"] == "risk_on")
        self.assertGreaterEqual(row["n"], 20)
        low, high = row["ci95"]
        self.assertLessEqual(low, row["mean"])
        self.assertGreaterEqual(high, row["mean"])

    def test_trial_rows_are_counted_exactly(self):
        bars, items = planted()
        with tempfile.TemporaryDirectory() as tmp:
            ledger = Path(tmp) / "trials.jsonl"
            first = ne.evaluate(items, bars, [1, 4], permutations=20, seed=1, ledger=ledger)
            second = ne.evaluate(items, bars, [1, 4], permutations=20, seed=1, ledger=ledger)
            lines = [json.loads(line) for line in ledger.read_text().splitlines() if line]
        self.assertEqual(len(first), 2)
        self.assertEqual([r["trials"] for r in first], [1, 2])
        self.assertEqual([r["trials"] for r in second], [3, 4])
        self.assertEqual(len(lines), 4)
        for row in lines:
            self.assertEqual({"stance", "horizon", "n", "mean", "p", "trials",
                              "bonferroni_z", "verdict", "ci95"} - set(row), set())
        self.assertEqual([row["trials"] for row in lines], [1, 2, 3, 4])

    def test_ledger_grows_the_bonferroni_bar(self):
        bars, items = planted()
        with tempfile.TemporaryDirectory() as tmp:
            ledger = Path(tmp) / "trials.jsonl"
            ne.evaluate(items, bars, [4], permutations=10, seed=1, ledger=ledger)
            second = ne.evaluate(items, bars, [4], permutations=10, seed=1, ledger=ledger)
        self.assertEqual(second[0]["trials"], 2)
        self.assertGreater(second[0]["bonferroni_z"],
                           ne.tm.bonferroni_z(1))

    def test_invalid_permutations_refused(self):
        with self.assertRaises(ValueError):
            ne.evaluate([], {}, [1], permutations=0)

    def test_single_item_has_no_bootstrap_interval(self):
        rows = ne.evaluate([item(5)], series([100.0] * 20), [1], permutations=5)
        self.assertEqual(rows[0]["n"], 1)
        self.assertIsNone(rows[0]["ci95"])


class TestFetchBars(unittest.TestCase):
    def test_connects_fetches_and_releases(self):
        import marketdata
        bars = {"t": [BASE], "c": [1.0]}
        with (mock.patch.object(marketdata, "connect") as connect,
              mock.patch.object(marketdata, "fetch", return_value=bars) as fetch,
              mock.patch.object(marketdata, "release_auto_selected") as release):
            self.assertIs(ne.fetch_bars("SYN", "H1", 10), bars)
        connect.assert_called_once()
        fetch.assert_called_once_with("SYN", "H1", 10)
        release.assert_called_once()


class TestHorizons(unittest.TestCase):
    def test_parses_and_skips_empty_parts(self):
        self.assertEqual(ne._horizons("1,,4, 24"), [1.0, 4.0, 24.0])

    def test_refuses_bad_values(self):
        for text in ("x", "0", "-1", "", "1,nan"):
            with self.assertRaises(ValueError, msg=text):
                ne._horizons(text)


class TestCli(unittest.TestCase):
    def run_main(self, argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = ne.main(argv)
        return code, out.getvalue(), err.getvalue()

    def test_refuses_without_database(self):
        with tempfile.TemporaryDirectory() as tmp:
            ledger = Path(tmp) / "trials.jsonl"
            code, _, err = self.run_main([
                "--db", str(Path(tmp) / "absent.sqlite"), "--symbol", "BTCUSD",
                "--horizons", "1", "--ledger", str(ledger), "--json"])
            self.assertEqual(code, 2)
            self.assertIn("no desk database", err)
            self.assertFalse(ledger.exists())

    def test_json_table_from_injected_bars(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [
                (stamp(i), "scout", {"items": [
                    {"headline": f"h{i}", "symbols": ["SYN"], "stance": "risk_on"}]})
                for i in (0, 10, 20)
            ])
            ledger = Path(tmp) / "trials.jsonl"
            bars = series([100.0 + i for i in range(60)])
            with mock.patch.object(ne, "fetch_bars", return_value=bars):
                code, out, err = self.run_main([
                    "--db", str(db), "--symbol", "SYN", "--horizons", "1,4",
                    "--permutations", "50", "--ledger", str(ledger), "--json"])
            self.assertEqual((code, err), (0, ""))
            rows = json.loads(out)
            self.assertEqual({(r["stance"], r["horizon"]) for r in rows},
                             {("risk_on", 1), ("risk_on", 4)})
            self.assertTrue(all(r["n"] == 3 for r in rows))
            self.assertEqual(len(ledger.read_text().splitlines()), 2)

    def test_refuses_bad_horizons(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [])
            code, _, err = self.run_main(["--db", str(db), "--horizons", "x"])
        self.assertEqual(code, 2)
        self.assertIn("horizon", err)

    def test_refuses_when_no_items_map(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [
                (stamp(0), "scout", {"items": [
                    {"headline": "h", "symbols": ["OTHER"], "stance": "risk_on"}]})])
            code, _, err = self.run_main(["--db", str(db), "--symbol", "SYN"])
        self.assertEqual(code, 2)
        self.assertIn("no scout items", err)

    def test_refuses_when_bars_fail(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [
                (stamp(0), "scout", {"items": [
                    {"headline": "h", "symbols": ["SYN"], "stance": "risk_on"}]})])
            with mock.patch.object(ne, "fetch_bars", side_effect=RuntimeError("terminal down")):
                code, _, err = self.run_main(["--db", str(db), "--symbol", "SYN"])
        self.assertEqual(code, 2)
        self.assertIn("broker bars unavailable", err)

    def test_refuses_without_bars(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [
                (stamp(0), "scout", {"items": [
                    {"headline": "h", "symbols": ["SYN"], "stance": "risk_on"}]})])
            with mock.patch.object(ne, "fetch_bars", return_value=None):
                code, _, err = self.run_main(["--db", str(db), "--symbol", "SYN"])
        self.assertEqual(code, 2)
        self.assertIn("no bars", err)

    def test_text_table(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [
                (stamp(i), "scout", {"items": [
                    {"headline": f"h{i}", "symbols": ["SYN"], "stance": "risk_on"}]})
                for i in (0, 10, 20)
            ])
            ledger = Path(tmp) / "trials.jsonl"
            bars = series([100.0 + i for i in range(60)])
            with mock.patch.object(ne, "fetch_bars", return_value=bars):
                code, out, err = self.run_main([
                    "--db", str(db), "--symbol", "SYN", "--horizons", "1",
                    "--permutations", "20", "--ledger", str(ledger)])
        self.assertEqual((code, err), (0, ""))
        self.assertIn("risk_on", out)
        self.assertIn(ne.NO_EVIDENCE, out)  # three items is under the sample floor

    def test_text_when_nothing_can_be_measured(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_db(Path(tmp), [
                (stamp(0), "scout", {"items": [
                    {"headline": "h", "symbols": ["SYN"], "stance": "risk_on"}]})])
            ledger = Path(tmp) / "trials.jsonl"
            with mock.patch.object(ne, "fetch_bars", return_value=series([100.0, 101.0])):
                code, out, _ = self.run_main([
                    "--db", str(db), "--symbol", "SYN", "--horizons", "24",
                    "--ledger", str(ledger)])
        self.assertEqual(code, 0)
        self.assertIn("no cell could be measured", out)
        self.assertFalse(ledger.exists())


if __name__ == "__main__":
    unittest.main()
