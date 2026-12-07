"""Edges of the universe reduction: the filters, the lock and the CLI end to end.

`test_make_liquid_pure.py` pins the pure decisions and `test_make_liquid_guard.py`
the shrink inequality. What is left is the part that only runs when a terminal is
present: `measure()` dropping a row for each reason it can, `dedupe()` falling
back when two series cannot be compared on the same grid, `_claim_terminal()`
taking (or refusing) the single-occupancy lock, and `_main()` writing the
artifact. The terminal is the MT5 stub; no test here talks to a real one.
"""

from __future__ import annotations

import atexit
import io
import json
import math
import runpy
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import _mt5stub  # noqa: E402

_mt5stub.install()

import make_liquid as ml  # noqa: E402
import process_lock  # noqa: E402


def row(symbol: str, volume: float = 1.0, klass: str = "FX",
        spread: float = 1.0) -> dict:
    return {"symbol": symbol, "class": klass, "spread_pct_atr": spread,
            "mean_tick_volume": volume}


def rates(*volumes) -> list[dict]:
    return [{"tick_volume": v} for v in volumes]


def series(kind: str, n: int = 200) -> dict:
    t = np.arange(n, dtype=float)
    if kind == "wave":
        c = 100.0 + np.sin(t / 5.0) + 0.01 * t
    else:  # zigzag: a different shape, so it is not a clone of "wave"
        c = 100.0 + (t % 2.0) + 0.001 * t
    return {"t": t, "c": c}


def bars_for(symbol: str, n: int = 200) -> dict:
    return series("wave" if symbol == "EURUSD" else "zigzag", n)


class CountSymbols(unittest.TestCase):
    def test_symbols_rows_and_their_fallback(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            cases = {
                '{"symbols": [1, 2, 3]}': 3,
                '{"rows": [1, 2]}': 2,
                '{"symbols": [], "rows": [1, 2]}': 2,  # empty symbols is not a count
                '{}': 0,
            }
            for body, expected in cases.items():
                path = root / "artifact.json"
                path.write_text(body, encoding="utf-8")
                self.assertEqual(ml.count_symbols(path), expected, body)

    def test_unreadable_or_invalid_is_zero_not_an_exception(self):
        self.assertEqual(ml.count_symbols(Path("does-not-exist.json")), 0)
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "broken.json"
            path.write_text("{not json", encoding="utf-8")
            self.assertEqual(ml.count_symbols(path), 0)


class NewestUniverse(unittest.TestCase):
    def test_no_stamped_artifact_falls_back_to_the_plain_name(self):
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.object(ml, "HERE", Path(d)):
                self.assertEqual(ml.newest_universe(), Path(d) / "tier1_universe.json")

    def test_the_newest_non_empty_stamped_artifact_wins(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "tier1_universe_20260101T000000Z.json").write_text(
                '{"symbols": [1]}', encoding="utf-8")
            (root / "tier1_universe_20260102T000000Z.json").write_text(
                '{"symbols": [1, 2]}', encoding="utf-8")
            (root / "tier1_universe_20260103T000000Z.json").write_text(
                '{"symbols": []}', encoding="utf-8")
            (root / "tier1_universe_20260104T000000Z.json").write_text(
                "{broken", encoding="utf-8")
            with mock.patch.object(ml, "HERE", root):
                self.assertEqual(ml.newest_universe().name,
                                 "tier1_universe_20260102T000000Z.json")


class Measure(unittest.TestCase):
    def _measure(self, rows, fetch=series("wave"), copy=rates(10, 20), cache=None):
        with mock.patch.object(ml.md, "fetch", return_value=fetch) as fetch_mock, \
             mock.patch.object(ml.md.mt5, "copy_rates_from_pos", return_value=copy) as copy_mock:
            out = ml.measure(rows, "M15", 500, 5.0, bars_cache=cache)
        return out, fetch_mock, copy_mock

    def test_spread_veto_drops_the_row_before_any_read(self):
        rows = [row("WIDE", spread=5.01), row("AT_THE_LINE", spread=5.0)]
        out, fetch, copy = self._measure(rows)
        self.assertEqual([r["symbol"] for r in out], ["AT_THE_LINE"])
        fetch.assert_called_once_with("AT_THE_LINE", "M15", 500)
        copy.assert_called_once()

    def test_no_bars_no_rates_or_empty_rates_drops_the_row(self):
        for fetch_ret, copy_ret in ((None, rates(1)), (series("wave"), None),
                                    (series("wave"), [])):
            out, _fetch, _copy = self._measure([row("A")], fetch=fetch_ret, copy=copy_ret)
            self.assertEqual(out, [], (fetch_ret is None, copy_ret))

    def test_non_positive_or_non_finite_volume_drops_the_row(self):
        for volumes in ((0,), (-5,), (float("nan"),), (float("inf"),)):
            out, _fetch, _copy = self._measure([row("A")], copy=rates(*volumes))
            self.assertEqual(out, [], volumes)

    def test_happy_path_rounds_the_mean_and_keeps_the_row(self):
        r = {"symbol": "A", "class": "Crypto", "spread_pct_atr": 1.0}
        out, _fetch, _copy = self._measure([r], copy=rates(10, 20))
        self.assertEqual(out, [{**r, "mean_tick_volume": 15.0}])
        self.assertNotIn("mean_tick_volume", r)  # the input row is not mutated

    def test_a_pre_populated_cache_serves_the_liveness_read(self):
        cache = {("A", "M15", 500, None): series("wave")}
        with mock.patch.object(ml.md, "fetch") as fetch, \
             mock.patch.object(ml.md, "fetch_cached", wraps=ml.md.fetch_cached) as cached, \
             mock.patch.object(ml.md.mt5, "copy_rates_from_pos", return_value=rates(5)):
            out = ml.measure([row("A")], "M15", 500, 5.0, bars_cache=cache)
        self.assertEqual(out[0]["mean_tick_volume"], 5.0)
        fetch.assert_not_called()
        cached.assert_called_once_with(cache, "A", "M15", 500)

    def test_a_cache_miss_fills_the_cache_from_one_fetch(self):
        cache: dict = {}
        with mock.patch.object(ml.md, "fetch", return_value=series("wave")) as fetch, \
             mock.patch.object(ml.md.mt5, "copy_rates_from_pos", return_value=rates(5)):
            ml.measure([row("A")], "M15", 500, 5.0, bars_cache=cache)
        fetch.assert_called_once_with("A", "M15", 500, None)
        self.assertIn(("A", "M15", 500, None), cache)


class Order(unittest.TestCase):
    def test_an_absent_benchmark_is_skipped_and_a_duplicate_collapses(self):
        measured = [row("EURUSD", 1), row("EURUSD", 2), row("AAA", 9)]
        names = [r["symbol"] for r in ml.order(measured)]
        self.assertEqual(names, ["EURUSD", "AAA"])
        # by_name keeps the last row for a duplicated benchmark
        self.assertEqual(ml.order(measured)[0]["mean_tick_volume"], 2)

    def test_no_benchmark_means_pure_turnover(self):
        names = [r["symbol"] for r in ml.order([row("A", 1), row("B", 5)])]
        self.assertEqual(names, ["B", "A"])


class Dedupe(unittest.TestCase):
    def test_pool_truncates_before_anything_is_measured(self):
        rows = [row("A", 9), row("CLONE", 8), row("C", 7)]
        cache = {("A", "M15", 3000, None): series("wave"),
                 ("CLONE", "M15", 3000, None): series("wave"),
                 ("C", "M15", 3000, None): series("zigzag")}
        kept, dropped = ml.dedupe(rows, "M15", 0.7, pool=2, bars_cache=cache)
        self.assertEqual([r["symbol"] for r in kept], ["A"])
        self.assertEqual(dropped, 1)
        # C is distinct but was never considered, so it is neither kept nor counted
        self.assertNotIn("C", [r["symbol"] for r in kept])

    def test_different_bar_grids_fall_back_to_aligned_correlation(self):
        base = series("wave")
        shifted = {"t": base["t"] + 1.0, "c": base["c"]}  # same closes, offset stamps
        rows = [row("A", 9), row("B", 8)]
        cache = {("A", "M15", 3000, None): base,
                 ("B", "M15", 3000, None): shifted}
        kept, dropped = ml.dedupe(rows, "M15", 0.7, pool=2, bars_cache=cache)
        self.assertEqual([r["symbol"] for r in kept], ["A"])
        self.assertEqual(dropped, 1)

    def test_an_unmeasurable_pair_is_a_clash_not_a_keep(self):
        flat = {"t": np.arange(200, dtype=float), "c": np.full(200, 100.0)}
        rows = [row("FLAT", 9), row("WAVE", 8)]
        cache = {("FLAT", "M15", 3000, None): flat,
                 ("WAVE", "M15", 3000, None): series("wave")}
        kept, dropped = ml.dedupe(rows, "M15", 0.7, pool=2, bars_cache=cache)
        self.assertEqual([r["symbol"] for r in kept], ["FLAT"])
        self.assertEqual(dropped, 1)

    def test_a_non_finite_rho_is_a_clash(self):
        rows = [row("A", 9), row("B", 8)]
        cache = {("A", "M15", 3000, None): series("wave"),
                 ("B", "M15", 3000, None): series("zigzag")}
        with mock.patch.object(ml.md, "corr_vector", return_value=math.nan):
            kept, dropped = ml.dedupe(rows, "M15", 0.7, pool=2, bars_cache=cache)
        self.assertEqual([r["symbol"] for r in kept], ["A"])
        self.assertEqual(dropped, 1)

    def test_without_a_cache_history_comes_from_fetch(self):
        rows = [row("A", 9), row("B", 8)]
        with mock.patch.object(ml.md, "fetch",
                               side_effect=lambda s, tf, n: series("wave") if s == "A" else None):
            kept, dropped = ml.dedupe(rows, "M15", 0.7, pool=2)
        self.assertEqual([r["symbol"] for r in kept], ["A"])
        self.assertEqual(dropped, 1)


class ClaimTerminal(unittest.TestCase):
    def test_held_lock_is_trusted_without_touching_process_lock(self):
        with mock.patch.object(process_lock, "acquire") as acquire:
            self.assertTrue(ml._claim_terminal(True))
        acquire.assert_not_called()

    def test_acquiring_registers_release_for_process_exit(self):
        lock = Path(ml.__file__).with_name("funnel.lock")
        with mock.patch.object(process_lock, "acquire", return_value=True) as acquire, \
             mock.patch.object(atexit, "register") as register:
            self.assertTrue(ml._claim_terminal(False, max_age_min=2.5))
        acquire.assert_called_once_with(lock, 150.0)
        register.assert_called_once_with(process_lock.release, lock)

    def test_refusal_says_what_to_do_instead(self):
        buf = io.StringIO()
        with mock.patch.object(process_lock, "acquire", return_value=False), \
             redirect_stdout(buf):
            self.assertFalse(ml._claim_terminal(False))
        self.assertIn("REFUSED", buf.getvalue())
        self.assertIn("run_funnel.py --rebuild", buf.getvalue())


class MainEndToEnd(unittest.TestCase):
    """`_main()` against a fake terminal, a temp tier1 artifact and a temp OUT."""

    def _run(self, root: Path, rows, argv=(), volumes=None, fetch=None,
             out_before=None, claim=True):
        src = root / "tier1_universe_test.json"
        src.write_text(json.dumps({"symbols": rows}), encoding="utf-8")
        out = root / "liquid_universe.json"
        if out_before is not None:
            out.write_text(out_before, encoding="utf-8")
        volumes = volumes or {}
        fetch = fetch or (lambda cache, symbol, tf, n: bars_for(symbol))
        buf = io.StringIO()
        with mock.patch.object(ml, "OUT", out), \
             mock.patch.object(ml, "_claim_terminal", return_value=claim), \
             mock.patch.object(ml.md, "connect") as connect, \
             mock.patch.object(ml.md, "now_utc", return_value="2026-12-07 12:00:00"), \
             mock.patch.object(ml.md, "release_auto_selected") as release, \
             mock.patch.object(ml.md, "fetch_cached", side_effect=fetch), \
             mock.patch.object(ml.md.mt5, "copy_rates_from_pos",
                               side_effect=lambda s, tf, pos, n: rates(volumes[s]) if s in volumes else None), \
             mock.patch.object(sys, "argv", ["make_liquid.py", "--tier1", str(src), *argv]), \
             redirect_stdout(buf):
            rc = ml._main()
        payload = json.loads(out.read_text(encoding="utf-8")) if out.exists() else None
        return rc, payload, buf.getvalue(), release, connect

    ROWS = [row("EURUSD", klass="FX"), row("AAA", klass="Indices"),
            row("CLONE", klass="Indices")]
    VOLUMES = {"EURUSD": 50, "AAA": 100, "CLONE": 90}

    def test_the_payload_is_the_schema_tier2_reads(self):
        with tempfile.TemporaryDirectory() as d:
            rc, payload, text, release, connect = self._run(
                Path(d), self.ROWS, ["--top", "0", "--pool", "0"], self.VOLUMES)
        self.assertEqual(rc, 0)
        self.assertEqual(payload["generated_utc"], "2026-12-07 12:00:00")
        self.assertEqual(payload["source"], "tier1_universe_test.json")
        self.assertEqual(payload["count"], 2)
        self.assertEqual(payload["measured"], 3)
        self.assertEqual(payload["deduped_away"], 1)  # CLONE is AAA's clone
        self.assertEqual(payload["by_class"], {"FX": 1, "Indices": 1})
        self.assertEqual([r["symbol"] for r in payload["symbols"]], ["EURUSD", "AAA"])
        self.assertIn("every symbol by mean M15 tick volume", payload["criteria"])
        self.assertIn("|rho|>0.7", payload["criteria"])
        self.assertIn("spread veto 5.0% of ATR", payload["criteria"])
        self.assertIn("measured 3 | dedupe dropped 1 | selected 2", text)
        connect.assert_called_once()
        release.assert_called_once()

    def test_top_caps_the_selection_and_says_so(self):
        with tempfile.TemporaryDirectory() as d:
            rc, payload, _text, _release, _connect = self._run(
                Path(d), self.ROWS, ["--top", "1"], self.VOLUMES)
        self.assertEqual(rc, 0)
        self.assertEqual(payload["count"], 1)
        self.assertEqual([r["symbol"] for r in payload["symbols"]], ["EURUSD"])
        self.assertIn("top 1 symbol by mean M15 tick volume", payload["criteria"])

    def test_pool_caps_the_candidates_but_not_measured(self):
        with tempfile.TemporaryDirectory() as d:
            rc, payload, _text, _release, _connect = self._run(
                Path(d), self.ROWS, ["--pool", "1"], self.VOLUMES)
        self.assertEqual(rc, 0)
        self.assertEqual(payload["measured"], 3)
        self.assertEqual(payload["deduped_away"], 0)
        self.assertEqual([r["symbol"] for r in payload["symbols"]], ["EURUSD"])

    def test_a_halving_is_refused_and_the_file_is_untouched(self):
        with tempfile.TemporaryDirectory() as d:
            rc, payload, text, _release, _connect = self._run(
                Path(d), self.ROWS, [], self.VOLUMES, out_before='{"count": 100}')
        self.assertEqual(rc, 4)
        self.assertEqual(payload, {"count": 100})
        self.assertIn("REFUSED: 2 symbols would replace 100 on disk", text)

    def test_force_is_the_escape_from_the_shrink_guard(self):
        with tempfile.TemporaryDirectory() as d:
            rc, payload, _text, _release, _connect = self._run(
                Path(d), self.ROWS, ["--force"], self.VOLUMES,
                out_before='{"count": 100}')
        self.assertEqual(rc, 0)
        self.assertEqual(payload["count"], 2)

    def test_an_unreadable_previous_universe_is_treated_as_empty(self):
        for before in ("not json", '{"no_count": true}', '{"count": null}'):
            with tempfile.TemporaryDirectory() as d:
                rc, payload, _text, _release, _connect = self._run(
                    Path(d), self.ROWS, [], self.VOLUMES, out_before=before)
            self.assertEqual(rc, 0, before)
            self.assertEqual(payload["count"], 2, before)

    def test_nothing_survived_keeps_the_existing_universe(self):
        with tempfile.TemporaryDirectory() as d:
            rows = [row("WIDE", spread=99.0)]
            rc, payload, text, _release, _connect = self._run(Path(d), rows)
        self.assertEqual(rc, 1)
        self.assertIsNone(payload)
        self.assertIn("no symbol survived the filter", text)

    def test_a_terminal_lock_refusal_stops_before_the_terminal(self):
        with tempfile.TemporaryDirectory() as d:
            rc, payload, _text, _release, connect = self._run(
                Path(d), self.ROWS, [], self.VOLUMES, claim=False)
        self.assertEqual(rc, 3)
        self.assertIsNone(payload)
        connect.assert_not_called()


class MainWrapper(unittest.TestCase):
    def test_releases_auto_selected_on_success(self):
        with mock.patch.object(ml, "_main", return_value=0), \
             mock.patch.object(ml.md, "release_auto_selected") as release:
            self.assertEqual(ml.main(), 0)
        release.assert_called_once_with()

    def test_releases_auto_selected_even_when_the_work_raises(self):
        with mock.patch.object(ml, "_main", side_effect=RuntimeError("boom")), \
             mock.patch.object(ml.md, "release_auto_selected") as release:
            with self.assertRaises(RuntimeError):
                ml.main()
        release.assert_called_once_with()


class EntryPoint(unittest.TestCase):
    def test_the_module_guard_exits_with_the_work_code(self):
        with tempfile.TemporaryDirectory() as d:
            src = Path(d) / "tier1.json"
            src.write_text(json.dumps({"symbols": [row("WIDE", spread=99.0)]}),
                           encoding="utf-8")
            with mock.patch.object(sys, "argv",
                                   ["make_liquid.py", "--tier1", str(src), "--lock-held"]), \
                 redirect_stdout(io.StringIO()):
                with self.assertRaises(SystemExit) as caught:
                    runpy.run_path(str(ROOT / "make_liquid.py"), run_name="__main__")
        self.assertEqual(caught.exception.code, 1)


if __name__ == "__main__":
    unittest.main()
