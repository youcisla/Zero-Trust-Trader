"""Edge paths in marketdata.py: the refusals, not the happy path.

The indicators are pinned by test_math.py / test_indicators_*.py, the frozen
weekend broker clock by test_broker_offset.py, and a first slice of fetch /
tick_spread by test_audit_statistics.py. This file extends those: fetch's
refusal branches against a fake terminal, the fetch_cached key, quote
validation, the broker-offset fallbacks, the correlation guards and the
Market Watch bookkeeping. The terminal is the MT5 stub; nothing here talks to
a real one.
"""

from __future__ import annotations

import sys
import types
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()  # must precede marketdata

import marketdata as md  # noqa: E402

NOW = 1_800_000_000.0


def rate(t, o=100.0, h=102.0, l=99.0, c=101.0, volume=10):
    """One MT5-shaped rate row; each field overridable by keyword."""
    return {
        "time": t,
        "open": o,
        "high": h,
        "low": l,
        "close": c,
        "tick_volume": volume,
    }


def series(n: int = 150, seed: int = 0, start: float = 100.0) -> dict:
    """A positive close series with a non-zero return variance."""
    rng = np.random.RandomState(seed)
    return {
        "t": np.arange(n, dtype=float) * 3600.0,
        "c": start + np.cumsum(rng.randn(n)),
    }


class _GlobalsReset(unittest.TestCase):
    """The module keeps process state in two globals; each test starts clean."""

    def setUp(self):
        md._LAST_OFFSET = None
        md._AUTO_SELECTED.clear()
        self.addCleanup(setattr, md, "_LAST_OFFSET", None)
        self.addCleanup(md._AUTO_SELECTED.clear)


class FetchRefusals(_GlobalsReset):
    """fetch() returns None for every reason it can, and only raises on a tf."""

    def setUp(self):
        super().setUp()
        patcher = mock.patch.object(md.time, "time", return_value=NOW)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _fetch(self, rates, bars=10, offset=0, tf="M15", info=None, select=True):
        with (
            mock.patch.object(md.mt5, "symbol_info", return_value=info),
            mock.patch.object(md.mt5, "symbol_select", return_value=select),
            mock.patch.object(md.mt5, "copy_rates_from_pos", return_value=rates),
        ):
            return md.fetch("EURUSD", tf, bars, offset)

    def test_unknown_timeframe_is_an_error_before_any_terminal_call(self):
        with mock.patch.object(md.mt5, "symbol_info") as info:
            with self.assertRaises(ValueError):
                md.fetch("EURUSD", "M5")
        info.assert_not_called()

    def test_select_failure_is_none_and_forgets_the_symbol(self):
        md._AUTO_SELECTED.add("EURUSD")
        self.assertIsNone(self._fetch([rate(NOW - 2000)], select=False))
        self.assertEqual(md._AUTO_SELECTED, set())

    def test_none_and_empty_rates_are_none(self):
        for rates in (None, []):
            self.assertIsNone(self._fetch(rates), rates)

    def test_malformed_time_values_are_refused(self):
        for bad in ("not-a-time", None, float("inf")):
            self.assertIsNone(self._fetch([rate(bad)]), bad)

    def test_a_row_missing_time_is_none(self):
        """The first conversion block now catches KeyError too.

        It used to let a row without 'time' escape as a KeyError even though
        the second block already refused one.
        """
        self.assertIsNone(
            self._fetch([{"open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0}])
        )

    def test_all_bars_forming_is_none(self):
        self.assertIsNone(self._fetch([rate(NOW - 100), rate(NOW)]))

    def test_one_closed_bar_is_enough_even_when_thirty_were_asked(self):
        """Validity is 'at least one closed bar', not 'as many as requested'."""
        rates = [rate(NOW - 2000)] + [rate(NOW - 100)] * 29
        out = self._fetch(rates, bars=30)
        self.assertIsNotNone(out)
        self.assertEqual(len(out["t"]), 1)

    def test_the_forming_bar_is_dropped_and_closed_ones_kept(self):
        out = self._fetch([rate(NOW - 2000), rate(NOW - 1000), rate(NOW - 100)])
        self.assertEqual(list(out["t"]), [NOW - 2000, NOW - 1000])

    def test_non_monotonic_times_are_refused(self):
        self.assertIsNone(self._fetch([rate(NOW - 1000), rate(NOW - 2000)]))

    def test_impossible_prices_are_refused(self):
        cases = {
            "high below close": dict(o=100.0, h=100.5, l=99.0, c=101.0),
            "zero close": dict(c=0.0),
            "infinite high": dict(h=float("inf")),
        }
        for label, fields in cases.items():
            self.assertIsNone(self._fetch([rate(NOW - 2000, **fields)]), label)

    def test_unconvertible_ohlc_field_is_refused(self):
        for bad in ("not-a-number", None):
            self.assertIsNone(self._fetch([rate(NOW - 2000, c=bad)]), bad)

    def test_missing_tick_volume_measures_zero_but_still_fetches(self):
        for volume in (None, "n/a", 0):
            row = rate(NOW - 2000)
            row["tick_volume"] = volume
            out = self._fetch([row])
            self.assertIsNotNone(out, volume)
            self.assertEqual(list(out["v"]), [0.0], volume)
        row = rate(NOW - 2000)
        del row["tick_volume"]
        self.assertEqual(list(self._fetch([row])["v"]), [0.0])

    def test_explicit_offset_is_used_and_the_broker_clock_is_not_asked(self):
        with mock.patch.object(
            md, "broker_offset", side_effect=AssertionError("must not probe")
        ):
            out = self._fetch([rate(NOW - 2000)], offset=7200)
        self.assertEqual(out["offset"], 7200)

    def test_missing_offset_asks_the_broker_clock(self):
        with mock.patch.object(md, "broker_offset", return_value=3600) as probe:
            out = self._fetch([rate(NOW - 2000)], offset=None)
        probe.assert_called_once_with()
        self.assertEqual(out["offset"], 3600)

    def test_a_newly_selected_symbol_is_recorded_but_a_visible_one_is_not(self):
        self._fetch([rate(NOW - 2000)], info=types.SimpleNamespace(visible=False))
        self.assertEqual(md._AUTO_SELECTED, {"EURUSD"})
        md._AUTO_SELECTED.clear()
        self._fetch([rate(NOW - 2000)], info=types.SimpleNamespace(visible=True))
        self.assertEqual(md._AUTO_SELECTED, set())

    def test_symbol_info_none_but_select_succeeds_is_still_recorded(self):
        """The leak this guards: tracking the pre-read missed an IPC None."""
        self._fetch([rate(NOW - 2000)], info=None)
        self.assertEqual(md._AUTO_SELECTED, {"EURUSD"})

    def test_a_structured_rate_array_is_read_like_rows(self):
        rates = np.array(
            [(int(NOW - 2000), 100.0, 102.0, 99.0, 101.0, 10.0)],
            dtype=[
                ("time", "i8"),
                ("open", "f8"),
                ("high", "f8"),
                ("low", "f8"),
                ("close", "f8"),
                ("tick_volume", "f8"),
            ],
        )
        out = self._fetch(rates)
        self.assertEqual(len(out["t"]), 1)
        self.assertEqual(list(out["v"]), [10.0])


class FetchCachedKey(unittest.TestCase):
    def test_each_part_of_the_key_is_a_separate_fetch(self):
        cache = {}
        with mock.patch.object(
            md, "fetch", side_effect=lambda *a: {"args": a}
        ) as fetch:
            md.fetch_cached(cache, "EURUSD")
            md.fetch_cached(cache, "EURUSD", "H1", 3000, None)  # same key
            md.fetch_cached(cache, "EURUSD", "M15")
            md.fetch_cached(cache, "EURUSD", "H1", 500)
            md.fetch_cached(cache, "EURUSD", "H1", 3000, 7200)
            md.fetch_cached(cache, "GBPUSD")
        self.assertEqual(fetch.call_count, 5)
        self.assertEqual(len(cache), 5)

    def test_a_refusal_is_cached_too(self):
        cache = {}
        with mock.patch.object(md, "fetch", return_value=None) as fetch:
            self.assertIsNone(md.fetch_cached(cache, "EURUSD"))
            self.assertIsNone(md.fetch_cached(cache, "EURUSD"))
        fetch.assert_called_once()


class TickSpreadValidation(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(md.time, "time", return_value=10_000.0)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_none_and_missing_attributes(self):
        self.assertIsNone(md.tick_spread(None))
        self.assertIsNone(md.tick_spread(types.SimpleNamespace(bid=1.0)))

    def test_non_numeric_fields(self):
        for tick in (
            types.SimpleNamespace(bid="x", ask=1.0, time=10_000),
            types.SimpleNamespace(bid=1.0, ask=None, time=10_000),
            types.SimpleNamespace(bid=1.0, ask=2.0, time="soon"),
        ):
            self.assertIsNone(md.tick_spread(tick))

    def test_each_invalid_quote_is_refused(self):
        cases = {
            "zero bid": dict(bid=0.0, ask=1.0, time=10_000),
            "negative bid": dict(bid=-1.0, ask=1.0, time=10_000),
            "crossed": dict(bid=2.0, ask=1.0, time=10_000),
            "equal": dict(bid=1.0, ask=1.0, time=10_000),
            "infinite ask": dict(bid=1.0, ask=float("inf"), time=10_000),
            "zero stamp": dict(bid=1.0, ask=2.0, time=0),
            "from the future": dict(bid=1.0, ask=2.0, time=10_120),
            "too old": dict(bid=1.0, ask=2.0, time=10_000 - 121),
        }
        for label, fields in cases.items():
            self.assertIsNone(md.tick_spread(types.SimpleNamespace(**fields)), label)

    def test_small_clock_skew_is_tolerated(self):
        # age = -30 s: the broker stamp is half a minute ahead, within -60.
        tick = types.SimpleNamespace(bid=1.0, ask=1.2, time=10_030)
        self.assertAlmostEqual(md.tick_spread(tick), 0.2)

    def test_offset_shifts_the_age(self):
        # 990 s ahead of the local clock: looks like the future at offset 0,
        # but with the broker offset it is 10 s fresh.
        tick = types.SimpleNamespace(bid=1.0, ask=1.2, time=10_990)
        self.assertIsNone(md.tick_spread(tick))
        self.assertAlmostEqual(md.tick_spread(tick, offset=980), 0.2)


class BrokerOffsetFallbacks(_GlobalsReset):
    def setUp(self):
        super().setUp()
        patcher = mock.patch.object(md.time, "time", return_value=NOW)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _ticks(self, clocks):
        def tick(symbol):
            t = clocks.get(symbol)
            return None if t is None else types.SimpleNamespace(time=t)

        return mock.patch.object(md.mt5, "symbol_info_tick", side_effect=tick)

    def test_offset_is_rounded_to_half_hours(self):
        for delta, expected in ((7000, 7200), (5000, 5400), (-1800, -1800), (900, 0)):
            md._LAST_OFFSET = None
            with self._ticks({"EURUSD": NOW + delta}):
                self.assertEqual(md.broker_offset(), expected, delta)

    def test_a_probe_more_than_an_hour_behind_is_stale_not_trusted(self):
        # The freshness test is one-sided in `now - fresh < 3600`, so a clock
        # 1.5 h behind reads as stale and fails closed to UTC.
        with self._ticks({"EURUSD": NOW - 5400}):
            self.assertEqual(md.broker_offset(), 0)

    def test_a_zero_stamp_is_not_a_fresh_probe(self):
        with self._ticks({"EURUSD": 0, "BTCUSD": NOW + 7200}):
            self.assertEqual(md.broker_offset(), 7200)

    def test_no_tick_at_all_is_utc_without_history(self):
        with self._ticks({}):
            self.assertEqual(md.broker_offset(), 0)


class BarTimeHelpers(unittest.TestCase):
    def test_bar_close_utc_subtracts_the_offset_and_adds_one_bar(self):
        bars = {"tf": "M15", "offset": 7200, "t": np.array([1_000_000.0])}
        expected = datetime.fromtimestamp(1_000_000 - 7200 + 900, timezone.utc)
        self.assertEqual(md.bar_close_utc(bars, 0), expected)

    def test_bar_close_utc_without_a_known_timeframe_adds_nothing(self):
        for tf in (None, "", "M5"):
            bars = {"tf": tf, "t": np.array([1_000_000.0])}
            self.assertEqual(
                md.bar_close_utc(bars, 0),
                datetime.fromtimestamp(1_000_000, timezone.utc),
                tf,
            )

    def test_bar_age_uses_the_last_bar_plus_one_bar(self):
        with mock.patch.object(md.time, "time", return_value=NOW):
            bars = {"tf": "M15", "t": np.array([NOW - 1800])}
            self.assertAlmostEqual(md.bar_age_min(bars, 0), 15.0)
            self.assertAlmostEqual(md.bar_age_min(bars, 7200), 135.0)

    def test_bar_age_is_infinite_without_bars(self):
        with mock.patch.object(md.time, "time", return_value=NOW):
            self.assertEqual(md.bar_age_min(None, 0), float("inf"))
            self.assertEqual(
                md.bar_age_min({"tf": "M15", "t": np.array([])}, 0), float("inf")
            )

    def test_bar_age_without_a_known_timeframe_measures_to_the_open(self):
        with mock.patch.object(md.time, "time", return_value=NOW):
            self.assertAlmostEqual(
                md.bar_age_min({"t": np.array([NOW - 600])}, 0), 10.0
            )


class SpanDays(unittest.TestCase):
    def test_no_bars(self):
        self.assertEqual(md.span_days(None), 0.0)
        self.assertEqual(md.span_days({"t": np.array([1.0])}), 0.0)

    def test_two_bars_measure_the_gap(self):
        self.assertAlmostEqual(
            md.span_days({"t": np.array([0.0, 86400.0, 2 * 86400.0])}), 2.0
        )


class ReleaseAutoSelected(_GlobalsReset):
    def test_nothing_recorded_touches_nothing(self):
        with mock.patch.object(md.mt5, "symbol_select") as select:
            self.assertEqual(md.release_auto_selected(), 0)
            select.assert_not_called()

    def test_every_recorded_symbol_is_released(self):
        md._AUTO_SELECTED.update({"AAA", "BBB"})
        with mock.patch.object(md.mt5, "symbol_select", return_value=True):
            self.assertEqual(md.release_auto_selected(), 2)
        self.assertEqual(md._AUTO_SELECTED, set())

    def test_a_failed_deselect_stays_pending(self):
        md._AUTO_SELECTED.update({"AAA", "BBB"})
        with mock.patch.object(
            md.mt5, "symbol_select", side_effect=lambda s, e: s == "AAA"
        ):
            self.assertEqual(md.release_auto_selected(), 1)
        self.assertEqual(md._AUTO_SELECTED, {"BBB"})


class CorrReturnsGuards(unittest.TestCase):
    def test_missing_series(self):
        s = series()
        self.assertIsNone(md.corr_returns(None, s))
        self.assertIsNone(md.corr_returns(s, None))

    def test_fewer_than_a_hundred_common_bars(self):
        self.assertIsNone(md.corr_returns(series(99), series(99)))

    def test_non_finite_or_non_positive_closes(self):
        for bad in (np.nan, 0.0, -1.0, np.inf):
            b = series()
            b["c"] = b["c"].copy()
            b["c"][10] = bad
            self.assertIsNone(md.corr_returns(series(), b), bad)

    def test_a_constant_series_has_no_returns_to_correlate(self):
        flat = {"t": np.arange(150.0), "c": np.full(150, 100.0)}
        self.assertIsNone(md.corr_returns(flat, series()))
        self.assertIsNone(md.corr_returns(series(), flat))

    def test_identical_series_correlate_perfectly(self):
        s = series()
        self.assertAlmostEqual(md.corr_returns(s, s), 1.0)

    def test_missing_bars_are_aligned_on_the_common_window(self):
        a = series(200, seed=1)
        b = series(200, seed=1)
        keep = np.arange(200) != 50
        b = {"t": b["t"][keep], "c": b["c"][keep] * 2.0}
        self.assertAlmostEqual(md.corr_returns(a, b), 1.0)


class ReturnVectorGuards(unittest.TestCase):
    def test_none_and_too_short(self):
        self.assertIsNone(md.return_vector(None))
        self.assertIsNone(md.return_vector(series(100)))
        self.assertIsNotNone(md.return_vector(series(101)))

    def test_non_finite_or_non_positive_close(self):
        for bad in (np.nan, 0.0, -1.0):
            s = series()
            s["c"] = s["c"].copy()
            s["c"][-1] = bad
            self.assertIsNone(md.return_vector(s), bad)

    def test_returns_are_close_to_close(self):
        c = np.array([100.0, 101.0, 100.0] + [100.0] * 99)
        t, r = md.return_vector({"t": np.arange(102.0), "c": c})
        self.assertEqual(len(t), 102)
        self.assertAlmostEqual(r[0], 0.01)
        self.assertAlmostEqual(r[1], (100.0 - 101.0) / 101.0)


class CorrVectorGuards(unittest.TestCase):
    def test_none_and_different_grids(self):
        t = np.arange(101.0)
        a = (t, np.linspace(0.01, 1.0, 100))
        self.assertIsNone(md.corr_vector(None, a))
        self.assertIsNone(md.corr_vector(a, None))
        self.assertIsNone(md.corr_vector(a, (t + 1.0, a[1])))  # same shape
        self.assertIsNone(md.corr_vector(a, (t[:100], a[1][:99])))  # different shape

    def test_zero_std_is_refused(self):
        t = np.arange(101.0)
        flat = (t, np.zeros(100))
        moving = (t, np.linspace(0.01, 1.0, 100))
        self.assertIsNone(md.corr_vector(flat, moving))
        self.assertIsNone(md.corr_vector(moving, flat))

    def test_identical_vectors_correlate_perfectly(self):
        t = np.arange(101.0)
        r = np.sin(t)
        self.assertAlmostEqual(md.corr_vector((t, r), (t, r)), 1.0)


class CorrelationDispatch(unittest.TestCase):
    def test_same_symbol_is_one_without_a_fetch(self):
        with mock.patch.object(md, "fetch", side_effect=AssertionError("no fetch")):
            self.assertEqual(md.correlation("EURUSD", "EURUSD"), 1.0)

    def test_a_cache_serves_both_sides_through_fetch_cached(self):
        with (
            mock.patch.object(
                md, "fetch_cached", side_effect=lambda cache, s, tf, n: s
            ) as cached,
            mock.patch.object(md, "corr_returns", return_value=0.5) as corr,
        ):
            self.assertEqual(md.correlation("AAA", "BBB", cache={}), 0.5)
        self.assertEqual(cached.call_count, 2)
        corr.assert_called_once_with("AAA", "BBB")

    def test_without_a_cache_both_sides_are_fetched(self):
        with (
            mock.patch.object(md, "fetch", side_effect=lambda s, tf, n: s) as fetch,
            mock.patch.object(md, "corr_returns", return_value=0.5) as corr,
        ):
            self.assertEqual(md.correlation("AAA", "BBB"), 0.5)
        self.assertEqual(fetch.call_count, 2)
        corr.assert_called_once_with("AAA", "BBB")


class AssetClass(unittest.TestCase):
    def test_every_known_folder_and_the_fallback(self):
        cases = {
            "C:/Symbols/forex/pairs/EURUSD": "FX",
            "C:/Symbols/crypto/BTCUSD": "Crypto",
            "C:/Symbols/indices/US30": "Indices",
            "C:/Symbols/index/SPX": "Indices",
            "C:/Symbols/stocks/AAPL": "Shares",
            "C:/Symbols/shares/TSLA": "Shares",
            "C:/Symbols/etf/SPY": "Shares",
            "C:/Symbols/commodities/GOLD": "Commodities",
            "C:/Symbols/other/XYZ": "Other",
        }
        for path, expected in cases.items():
            self.assertEqual(md.asset_class(path), expected, path)

    def test_case_insensitive_and_empty(self):
        self.assertEqual(md.asset_class("FOREX"), "FX")
        self.assertEqual(md.asset_class(""), "Other")
        self.assertEqual(md.asset_class(None), "Other")


class TerminalFacts(unittest.TestCase):
    def test_symbol_info_is_a_passthrough(self):
        sentinel = object()
        with mock.patch.object(md.mt5, "symbol_info", return_value=sentinel):
            self.assertIs(md.symbol_info("EURUSD"), sentinel)

    def test_account_currency_or_empty(self):
        for info, expected in (
            (types.SimpleNamespace(currency="EUR"), "EUR"),
            (types.SimpleNamespace(currency=None), ""),
            (None, ""),
        ):
            with mock.patch.object(md.mt5, "account_info", return_value=info):
                self.assertEqual(md.account_currency(), expected)

    def test_connect_refuses_a_dead_terminal(self):
        with (
            mock.patch.object(md.mt5, "initialize", return_value=False),
            mock.patch.object(
                md.mt5, "last_error", return_value=(-10005, "IPC timeout")
            ),
        ):
            with self.assertRaises(md.TerminalError) as ctx:
                md.connect()
        self.assertIn("IPC timeout", str(ctx.exception))
        self.assertIsInstance(ctx.exception, SystemExit)

    def test_connect_passes_a_live_terminal(self):
        with mock.patch.object(md.mt5, "initialize", return_value=True):
            self.assertIsNone(md.connect())


class MacdShortSeries(unittest.TestCase):
    def test_a_series_shorter_than_the_slow_ema_has_no_signal(self):
        line, sig = md.macd(np.arange(10.0))
        self.assertTrue(np.isnan(line).all())
        self.assertTrue(np.isnan(sig).all())


if __name__ == "__main__":
    unittest.main()
