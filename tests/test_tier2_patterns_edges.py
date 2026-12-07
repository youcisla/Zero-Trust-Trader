"""Edge cases for Tier 2 beyond tests/test_tier2_matrix.py.

That file pins the happy paths: a quiet bar triggers nothing, a breakout names
one signal per family, a short series is refused. This one walks the rest of
the matrix - each family on each side, two families on one bar, the ATR and
length refusals, normalisation of a family with no hits, the correlation
dedupe's three refusal modes, the universe lookup, and the CLI's payload.

Everything is synthetic and offline: no terminal, no network. The series are
built from a sine plus one final move, so which family fires is a property of
the data, not of a mock.
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import _mt5stub  # noqa: E402

_mt5stub.install()

import tier2_patterns as t2  # noqa: E402

N = 300


def bars_from(c, h=None, l=None, symbol: str = "SYN") -> dict:
    c = np.asarray(c, dtype=float)
    h = c + 0.2 if h is None else np.asarray(h, dtype=float)
    l = c - 0.2 if l is None else np.asarray(l, dtype=float)
    return {"symbol": symbol, "tf": "M15", "offset": 0,
            "t": np.arange(len(c), dtype=float) * 900,
            "o": c, "h": h, "l": l, "c": c, "v": np.ones(len(c))}


def oscillating(amp: float, period: float, delta: float, n: int = N) -> dict:
    """A sine around 100 whose last bar moves by ``delta`` from the previous one."""
    c = 100 + amp * np.sin(np.arange(n) / period)
    c[-1] = c[-2] + delta
    return bars_from(c)


def breakout(n: int) -> dict:
    c = np.concatenate([np.linspace(90, 110, n - 1), [115.0]])
    return bars_from(c)


def walk(seed: int, n: int = 200, symbol: str = "AAA", start_t: float = 0) -> dict:
    rng = np.random.default_rng(seed)
    c = 100 + np.cumsum(rng.normal(0, 0.5, n))
    return {"symbol": symbol, "tf": "H1", "offset": 0,
            "t": np.arange(n, dtype=float) * 3600 + start_t,
            "o": c, "h": c + 0.1, "l": c - 0.1, "c": c, "v": np.ones(n)}


def cached(mapping: dict, tf: str = "H1", n: int = 200) -> dict:
    """The bars_cache shape fetch_cached() uses: (symbol, tf, bars, offset)."""
    return {(sym, tf, n, None): b for sym, b in mapping.items()}


def hit(symbol: str, strategy: str = "donchian", score: float = 1.0) -> dict:
    return {"symbol": symbol, "strategy": strategy, "score": score}


def families(hits: list[dict]) -> list[tuple[str, str]]:
    return [(h["strategy"], h["side"]) for h in hits]


class ScanSymbolFamilies(unittest.TestCase):
    """Each family, each side, on a series crafted to fire it and nothing else."""

    def test_donchian_long_on_a_breakout_in_an_uptrend(self):
        hits = t2.scan_symbol(oscillating(0.5, 12, 5.5), 20, 50, 200)
        self.assertEqual(families(hits), [("donchian", "long")])
        self.assertGreater(hits[0]["strength"], 0)
        self.assertIn("donchian_upper", hits[0])
        self.assertIn("ema_slow", hits[0])

    def test_donchian_short_on_a_breakdown_in_a_down_trend(self):
        hits = t2.scan_symbol(oscillating(0.5, 20, -15.0), 20, 50, 200)
        self.assertEqual(families(hits), [("donchian", "short")])
        self.assertGreater(hits[0]["strength"], 0)

    def test_rsi_long_when_rsi_crosses_into_oversold(self):
        hits = t2.scan_symbol(oscillating(0.5, 12, -0.5), 20, 50, 200)
        self.assertEqual(families(hits), [("rsi", "long")])
        self.assertLess(hits[0]["rsi"], t2.RSI_LO)

    def test_rsi_short_when_rsi_crosses_into_overbought(self):
        hits = t2.scan_symbol(oscillating(1, 3, 2.5), 20, 50, 200)
        self.assertEqual(families(hits), [("rsi", "short")])
        self.assertGreater(hits[0]["rsi"], t2.RSI_HI)

    def test_bollinger_short_on_a_close_above_the_band(self):
        hits = t2.scan_symbol(oscillating(0.5, 50, 0.5), 20, 50, 200)
        self.assertEqual(families(hits), [("bollinger", "short")])
        self.assertIn("bb_upper", hits[0])

    def test_two_families_can_fire_on_the_same_bar(self):
        hits = t2.scan_symbol(oscillating(0.5, 5, -2.0), 20, 50, 200)
        self.assertEqual(sorted(families(hits)),
                         [("bollinger", "long"), ("rsi", "long")])
        self.assertEqual(len({h["strategy"] for h in hits}), len(hits),
                         "one family must not emit twice")

    def test_families_can_disagree_on_direction(self):
        hits = t2.scan_symbol(oscillating(1, 12, -1.0), 20, 50, 200)
        self.assertEqual(sorted(families(hits)),
                         [("donchian", "short"), ("rsi", "long")])


class ScanSymbolEdges(unittest.TestCase):
    def test_the_length_gate_is_max_lookback_plus_40(self):
        self.assertEqual(t2.scan_symbol(breakout(239), 20, 50, 200), [])
        self.assertTrue(t2.scan_symbol(breakout(240), 20, 50, 200))

    def test_the_gate_uses_the_larger_of_donchian_and_slow_ema(self):
        self.assertEqual(t2.scan_symbol(breakout(240), 300, 50, 200), [])

    def test_a_nan_atr_is_refused(self):
        b = oscillating(0.5, 12, -0.5)
        b["c"][-1] = np.nan
        b["h"][-1] = np.nan
        self.assertEqual(t2.scan_symbol(b, 20, 50, 200), [])

    def test_a_zero_atr_is_refused(self):
        flat = bars_from(np.full(N, 100.0), h=np.full(N, 100.0), l=np.full(N, 100.0))
        self.assertEqual(t2.scan_symbol(flat, 20, 50, 200), [])


class Sig(unittest.TestCase):
    def test_every_field_is_rounded(self):
        out = t2._sig("rsi", "long", 1.23456, 101.123456789, 0.987654321,
                      {"rsi": 34.56789})
        self.assertEqual(out, {"strategy": "rsi", "side": "long", "strength": 1.235,
                               "close": 101.123457, "atr14": 0.987654,
                               "rsi": 34.56789})

    def test_no_extra_means_no_extra_keys(self):
        out = t2._sig("donchian", "short", -1.0, 99.0, 0.5)
        self.assertEqual(set(out),
                         {"strategy", "side", "strength", "close", "atr14"})


class NormaliseEdges(unittest.TestCase):
    def test_a_family_with_no_hits_is_simply_absent(self):
        hits = [{"strategy": "rsi", "strength": 2.0}]
        t2.normalise(hits, ("donchian", "rsi"))
        self.assertEqual(hits, [{"strategy": "rsi", "strength": 2.0, "score": 1.0}])

    def test_a_family_whose_best_is_zero_scores_zero(self):
        hits = [{"strategy": "rsi", "strength": 0.0},
                {"strategy": "rsi", "strength": 0.0}]
        t2.normalise(hits, ("rsi",))
        self.assertEqual([h["score"] for h in hits], [0.0, 0.0])

    def test_a_family_whose_best_is_negative_scores_zero(self):
        hits = [{"strategy": "bollinger", "strength": -1.0},
                {"strategy": "bollinger", "strength": -2.0}]
        t2.normalise(hits, ("bollinger",))
        self.assertEqual([h["score"] for h in hits], [0.0, 0.0])

    def test_the_default_family_list_is_the_live_registry(self):
        hits = [{"strategy": "donchian", "strength": 4.0}]
        t2.normalise(hits)
        self.assertEqual(hits[0]["score"], 1.0)

    def test_empty_hits_are_allowed(self):
        t2.normalise([], ("rsi",))


class NewestUniverse(unittest.TestCase):
    def test_the_newest_stamped_file_wins(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "tier1_universe.json").write_text("{}")
            (root / "tier1_universe_100.json").write_text("{}")
            (root / "tier1_universe_200.json").write_text("{}")
            with mock.patch.object(t2, "HERE", root):
                self.assertEqual(t2.newest_universe(),
                                 root / "tier1_universe_200.json")

    def test_the_legacy_file_is_the_fallback(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            with mock.patch.object(t2, "HERE", root):
                self.assertEqual(t2.newest_universe(),
                                 root / "tier1_universe.json")


class Dedupe(unittest.TestCase):
    def test_a_second_hit_on_the_same_symbol_is_dropped_at_rho_one(self):
        kept, dropped = t2.dedupe(
            [hit("AAA", "donchian", 2.0), hit("AAA", "rsi", 1.0)],
            0.7, "H1", 200, 30, cached({"AAA": walk(0)}))
        self.assertEqual([k["strategy"] for k in kept], ["donchian"])
        self.assertEqual(dropped[0]["kept_instead"], "AAA/donchian")
        self.assertEqual(dropped[0]["correlation"], 1.0)

    def test_missing_history_is_reported_not_guessed(self):
        kept, dropped = t2.dedupe(
            [hit("AAA"), hit("BBB")], 0.7, "H1", 200, 30,
            cached({"AAA": walk(0), "BBB": None}))
        self.assertEqual(len(kept), 1)
        self.assertEqual(dropped[0]["reason"], "correlation history unavailable")
        self.assertIsNone(dropped[0]["kept_instead"])
        self.assertIsNone(dropped[0]["correlation"])

    def test_unverifiable_correlation_is_refused(self):
        a = walk(0)
        b = walk(1, symbol="BBB", start_t=5)  # no shared timestamps at all
        kept, dropped = t2.dedupe([hit("AAA"), hit("BBB")], 0.7, "H1", 200, 30,
                                  cached({"AAA": a, "BBB": b}))
        self.assertEqual(len(kept), 1)
        self.assertEqual(dropped[0]["reason"], "correlated or unverifiable")
        self.assertIsNone(dropped[0]["correlation"])

    def test_a_grid_mismatch_falls_back_to_aligned_correlation(self):
        a = walk(0)
        b = {"symbol": "BBB", "tf": "H1", "offset": 0,
             "t": a["t"][::2], "o": a["o"][::2], "h": a["h"][::2],
             "l": a["l"][::2], "c": a["c"][::2], "v": a["v"][::2]}
        kept, dropped = t2.dedupe([hit("AAA"), hit("BBB")], 0.7, "H1", 200, 30,
                                  cached({"AAA": a, "BBB": b}))
        self.assertEqual(len(kept), 1)
        self.assertEqual(dropped[0]["correlation"], 1.0)

    def test_independent_symbols_are_both_kept(self):
        kept, dropped = t2.dedupe([hit("AAA"), hit("BBB")], 0.7, "H1", 200, 30,
                                  cached({"AAA": walk(1), "BBB": walk(2)}))
        self.assertEqual([k["symbol"] for k in kept], ["AAA", "BBB"])
        self.assertEqual(dropped, [])

    def test_a_correlation_exactly_at_the_cap_is_kept(self):
        with mock.patch.object(t2.md, "corr_vector", return_value=0.7):
            kept, dropped = t2.dedupe([hit("AAA"), hit("BBB")], 0.7, "H1", 200, 30,
                                      cached({"AAA": walk(0), "BBB": walk(1)}))
        self.assertEqual(len(kept), 2)
        self.assertEqual(dropped, [])

    def test_a_non_finite_correlation_is_refused(self):
        with mock.patch.object(t2.md, "corr_vector", return_value=float("nan")):
            kept, dropped = t2.dedupe([hit("AAA"), hit("BBB")], 0.7, "H1", 200, 30,
                                      cached({"AAA": walk(0), "BBB": walk(1)}))
        self.assertEqual(len(kept), 1)
        self.assertEqual(dropped[0]["reason"], "correlated or unverifiable")
        self.assertIsNone(dropped[0]["correlation"])

    def test_the_pool_caps_what_is_even_considered(self):
        kept, dropped = t2.dedupe(
            [hit("AAA"), hit("BBB"), hit("CCC")], 0.7, "H1", 200, 1,
            cached({"AAA": walk(0)}))
        self.assertEqual([k["symbol"] for k in kept], ["AAA"])
        self.assertEqual(dropped, [])

    def test_without_a_cache_each_symbol_is_fetched_once(self):
        bars = {"AAA": walk(0), "BBB": walk(1)}
        with mock.patch.object(t2.md, "fetch",
                               side_effect=lambda s, tf, n: bars[s]) as fetch:
            kept, _dropped = t2.dedupe(
                [hit("AAA"), hit("BBB"), hit("AAA", "rsi")], 0.7, "H1", 200)
        self.assertEqual(sorted(call.args[0] for call in fetch.call_args_list),
                         ["AAA", "BBB"])
        self.assertEqual([k["symbol"] for k in kept], ["AAA", "BBB"])


class MainPipeline(unittest.TestCase):
    """_main() against a fake terminal, writing to a temporary OUT."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "tier2_candidates.json"
        self.tier1 = self.root / "tier1_universe.json"
        rows = [
            {"symbol": "GOOD", "class": "FX", "spread_pct_atr": 0.1},
            {"symbol": "MISSING", "class": "FX", "spread_pct_atr": 0.1},
            {"symbol": "STALE", "class": "FX", "spread_pct_atr": 0.1},
            {"symbol": "OTHER", "class": "Crypto", "spread_pct_atr": 0.2},
        ]
        self.tier1.write_text(json.dumps({"generated_utc": "2026-12-07 00:00:00",
                                          "symbols": rows}))
        self.good = oscillating(0.5, 12, -0.5)  # rsi long only
        self.good["symbol"] = "GOOD"

    def _run(self, argv: list[str], data: dict, age=None) -> tuple[int, str]:
        age = age or (lambda bars, offset: 5.0)

        def fake_fetch(cache, symbol, tf="H1", bars=3000, offset=None):
            return data.get(symbol)

        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        for patcher in (
            mock.patch.object(sys, "argv", ["tier2_patterns.py", *argv]),
            mock.patch.object(t2, "OUT", self.out),
            mock.patch.object(t2.md, "connect"),
            mock.patch.object(t2.md, "broker_offset", return_value=0),
            mock.patch.object(t2.md, "fetch_cached", side_effect=fake_fetch),
            mock.patch.object(t2.md, "bar_age_min", side_effect=age),
            mock.patch.object(t2.md, "now_utc", return_value="2026-12-07 00:00:00"),
            mock.patch.object(t2.md, "release_auto_selected", return_value=0),
            mock.patch.object(t2, "source_provenance",
                              return_value={"source_revision": None,
                                            "source_content_sha256": "0" * 64}),
        ):
            stack.enter_context(patcher)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = t2._main()
        return rc, out.getvalue()

    def test_the_payload_carries_scan_id_total_tests_and_top(self):
        other = oscillating(0.5, 50, 0.5)  # bollinger short only
        other["symbol"] = "OTHER"
        stale = oscillating(0.5, 12, -0.5)
        stale["symbol"] = "STALE"
        rc, out = self._run(
            ["--tier1", str(self.tier1), "--scan-id", "scan-1", "--tf", "M15",
             "--strategies", " rsi ", "--top", "2", "--no-dedupe"],
            {"GOOD": self.good, "MISSING": None, "STALE": stale, "OTHER": other},
            age=lambda bars, offset: 999.0 if bars["symbol"] == "STALE" else 5.0)
        self.assertEqual(rc, 0)
        payload = json.loads(self.out.read_text())
        self.assertEqual(payload["scan_id"], "scan-1")
        self.assertEqual(payload["timeframe"], "M15")
        self.assertEqual(payload["strategies"], ["rsi"])
        self.assertEqual(payload["symbols_in"], 4)
        self.assertEqual(payload["symbols_tested"], 2)
        self.assertEqual(payload["total_tests"], 2)
        self.assertEqual(payload["per_family"], {"rsi": 1})
        self.assertEqual(payload["triggering"], 1)
        self.assertFalse(payload["dedupe_applied"])
        self.assertEqual(payload["top_n"], 2)
        self.assertEqual([t["symbol"] for t in payload["top"]], ["GOOD"])
        self.assertIn("1 stale/closed skipped", out)
        self.assertIn("wrote tier2_candidates.json", out)

    def test_dedupe_removes_a_clone_before_top_is_written(self):
        clone = dict(self.good, symbol="OTHER")
        rc, out = self._run(
            ["--tier1", str(self.tier1), "--scan-id", "scan-2",
             "--strategies", "rsi"],
            {"GOOD": self.good, "OTHER": clone})
        self.assertEqual(rc, 0)
        payload = json.loads(self.out.read_text())
        self.assertTrue(payload["dedupe_applied"])
        self.assertEqual(payload["symbols_tested"], 2)
        self.assertEqual([d["symbol"] for d in payload["deduped"]], ["OTHER"])
        self.assertEqual([t["symbol"] for t in payload["top"]], ["GOOD"])
        self.assertIn("correlation dedupe: dropped 1", out)

    def test_an_empty_universe_still_writes_a_payload(self):
        empty = self.root / "tier1_universe_9.json"
        empty.write_text(json.dumps({"generated_utc": "x", "symbols": []}))
        with mock.patch.object(t2, "newest_universe", return_value=empty):
            rc, _out = self._run(["--scan-id", "scan-3"], {})
        self.assertEqual(rc, 0)
        payload = json.loads(self.out.read_text())
        self.assertEqual(payload["symbols_in"], 0)
        self.assertEqual(payload["total_tests"], 0)
        self.assertEqual(payload["top"], [])

    def test_an_invalid_scan_id_is_rejected(self):
        with mock.patch.object(sys, "argv",
                               ["tier2_patterns.py", "--scan-id", "bad id"]):
            with contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as ctx:
                    t2._main()
        self.assertEqual(ctx.exception.code, 2)

    def test_the_strategy_subset_is_validated(self):
        for value in ("donchian,nope", ","):
            with self.subTest(value=value):
                with mock.patch.object(
                        sys, "argv", ["tier2_patterns.py", "--strategies", value]):
                    with contextlib.redirect_stderr(io.StringIO()):
                        with self.assertRaises(SystemExit) as ctx:
                            t2._main()
                self.assertEqual(ctx.exception.code, 2)


class MainGuards(unittest.TestCase):
    """main(): the maintenance marker and the lock, without touching a terminal."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.lock = self.root / "funnel.lock"

    def test_a_maintenance_marker_refuses_before_locking(self):
        (self.root / ".ztt-maintenance").write_text("")
        with mock.patch.object(t2, "HERE", self.root), \
                mock.patch.object(t2, "_main") as run:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(t2.main(), 1)
        run.assert_not_called()
        self.assertIn("maintenance marker", out.getvalue())

    def test_a_held_lock_refuses(self):
        with mock.patch.object(t2, "HERE", self.root), \
                mock.patch.object(t2.process_lock, "parent_holds", return_value=False), \
                mock.patch.object(t2.process_lock, "acquire", return_value=False), \
                mock.patch.object(t2.md, "release_auto_selected", return_value=0), \
                mock.patch.object(t2, "_main") as run:
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(t2.main(), 1)
        run.assert_not_called()

    def test_a_parent_held_lock_is_not_acquired_or_released(self):
        with mock.patch.object(t2, "HERE", self.root), \
                mock.patch.object(t2.process_lock, "parent_holds", return_value=True), \
                mock.patch.object(t2.process_lock, "acquire") as acquire, \
                mock.patch.object(t2.process_lock, "release") as release, \
                mock.patch.object(t2.md, "release_auto_selected", return_value=0), \
                mock.patch.object(t2, "_main", return_value=0):
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(t2.main(), 0)
        acquire.assert_not_called()
        release.assert_not_called()

    def test_an_owned_lock_is_released_after_the_run(self):
        with mock.patch.object(t2, "HERE", self.root), \
                mock.patch.object(t2.process_lock, "parent_holds", return_value=False), \
                mock.patch.object(t2.process_lock, "acquire", return_value=True), \
                mock.patch.object(t2.process_lock, "release") as release, \
                mock.patch.object(t2.md, "release_auto_selected", return_value=0), \
                mock.patch.object(t2, "_main", return_value=0):
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(t2.main(), 0)
        release.assert_called_once_with(self.lock)


if __name__ == "__main__":
    unittest.main()
