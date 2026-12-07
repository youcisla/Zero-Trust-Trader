"""Edges of tier1_universe: artifact discovery, the terminal claim, every refusal.

`test_tier1_filters` pins the four filters and `test_tier1_scan` the happy scan
loop; this file drives `_main()` through each refusal the loop can take, the
default output path, and the wrapper that always releases Market Watch.

Every MetaTrader5 and marketdata call is patched, `--lock-held` is passed so no
test can touch the real funnel lock, and all writes go to a TemporaryDirectory.
"""

from __future__ import annotations

import atexit
import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import _mt5stub  # noqa: E402

_mt5stub.install()

import process_lock  # noqa: E402
import tier1_universe as t1  # noqa: E402


def sym(name: str, path: str, mode: int = t1.TRADE_MODE_FULL) -> SimpleNamespace:
    return SimpleNamespace(name=name, path=path, trade_mode=mode,
                           volume_min=0.01, volume_step=0.01,
                           trade_contract_size=100_000.0, point=1e-5, digits=5)


def series(n: int = 400) -> dict:
    return {"tf": "H1", "offset": 0, "t": np.arange(n, dtype=float),
            "o": np.full(n, 100.0), "h": np.full(n, 100.5),
            "l": np.full(n, 99.5), "c": np.full(n, 100.0), "v": np.ones(n)}


class _Scan:
    """Drive `_main()` against a fake terminal, with every external call patched."""

    def run_main(self, symbols, *, info=None, fetch=None, age=None, span=None,
                 atr=None, spread=None, release=2, argv=(), out="tier1.json"):
        table = {s.name: s for s in symbols}
        terminal = SimpleNamespace(
            symbols_get=lambda: symbols,
            symbol_info=info or (lambda name: table.get(name)),
            symbol_info_tick=lambda name: SimpleNamespace(bid=1.0, ask=1.0, time=1.0),
        )
        fetch = fetch or (lambda name, tf, count, offset=None: series())
        age = age or (lambda bars, offset: 10.0)
        span = span or (lambda bars: 300.0)
        atr = atr or (lambda h, l, c, n: np.array([0.5, 1.0]))
        spread = spread or (lambda tick, offset: 0.01)
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            args = ["tier1_universe.py", "--lock-held", *argv]
            if out is not None:
                args += ["--out", str(root / out)]
            with contextlib.ExitStack() as stack:
                stack.enter_context(mock.patch.object(sys, "argv", args))
                stack.enter_context(mock.patch.object(t1, "mt5", terminal))
                stack.enter_context(mock.patch.object(t1.md, "connect", lambda: None))
                stack.enter_context(mock.patch.object(t1.md, "broker_offset", lambda: 7200))
                stack.enter_context(
                    mock.patch.object(t1.md, "now_utc", lambda: "2026-12-07 00:00:00"))
                stack.enter_context(mock.patch.object(t1.md, "fetch", fetch))
                stack.enter_context(mock.patch.object(t1.md, "bar_age_min", age))
                stack.enter_context(mock.patch.object(t1.md, "span_days", span))
                stack.enter_context(mock.patch.object(t1.md, "atr", atr))
                stack.enter_context(mock.patch.object(t1.md, "tick_spread", spread))
                stack.enter_context(
                    mock.patch.object(t1.md, "release_auto_selected", lambda: release))
                if out is None:
                    stack.enter_context(mock.patch.object(t1, "HERE", root))
                rc = t1._main()
            if out is None:
                written = sorted(root.glob("tier1_universe_*.json"))
                doc = json.loads(written[-1].read_text(encoding="utf-8")) if written else None
            else:
                target = root / out
                doc = json.loads(target.read_text(encoding="utf-8")) if target.exists() else None
        return rc, doc


class NewestUniverse(unittest.TestCase):
    def test_the_newest_stamped_artifact_wins_over_the_legacy_file(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for name in ("tier1_universe_20260101T000000Z.json",
                         "tier1_universe_20261207T000000Z.json",
                         "tier1_universe.json"):
                (root / name).write_text("{}", encoding="utf-8")
            self.assertEqual(t1.newest_universe(root),
                             root / "tier1_universe_20261207T000000Z.json")

    def test_the_legacy_file_is_the_fallback(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "tier1_universe.json").write_text("{}", encoding="utf-8")
            self.assertEqual(t1.newest_universe(root), root / "tier1_universe.json")

    def test_no_artifact_at_all_is_none(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(t1.newest_universe(Path(d)))


class ClaimTerminal(unittest.TestCase):
    def test_a_held_lock_needs_no_second_claim(self):
        with mock.patch.object(process_lock, "acquire") as acquire:
            self.assertTrue(t1._claim_terminal(True))
        acquire.assert_not_called()

    def test_acquiring_registers_release_at_process_exit(self):
        lock = Path(t1.__file__).with_name("funnel.lock")
        with mock.patch.object(process_lock, "acquire", return_value=True) as acquire, \
             mock.patch.object(atexit, "register") as register:
            self.assertTrue(t1._claim_terminal(False, max_age_min=2.5))
        acquire.assert_called_once_with(lock, 150.0)
        register.assert_called_once_with(process_lock.release, lock)

    def test_refusal_says_what_to_do_instead(self):
        buf = io.StringIO()
        with mock.patch.object(process_lock, "acquire", return_value=False), \
             contextlib.redirect_stdout(buf):
            self.assertFalse(t1._claim_terminal(False))
        self.assertIn("REFUSED", buf.getvalue())
        self.assertIn("run_funnel.py --rebuild", buf.getvalue())


class MainRefusals(unittest.TestCase):
    def setUp(self):
        self.scan = _Scan()

    def test_a_refused_terminal_returns_three_before_touching_marketdata(self):
        with mock.patch.object(t1, "_claim_terminal", return_value=False), \
             mock.patch.object(sys, "argv", ["tier1_universe.py"]), \
             mock.patch.object(t1.md, "connect") as connect:
            self.assertEqual(t1._main(), 3)
        connect.assert_not_called()

    def test_a_symbol_with_no_info_is_tallied(self):
        rc, doc = self.scan.run_main([sym("GHOST", "Forex\\GHOST")],
                                     info=lambda name: None)
        self.assertEqual(rc, 0)
        self.assertEqual(doc["exclusions"]["FX"], {"no_info": 1})
        self.assertEqual(doc["kept"], 0)

    def test_a_symbol_with_no_h1_probe_is_tallied(self):
        rc, doc = self.scan.run_main(
            [sym("EURUSD", "Forex\\EURUSD")],
            fetch=lambda name, tf, count, offset=None:
                None if (tf, count) == ("H1", 30) else series())
        self.assertEqual(doc["exclusions"]["FX"], {"no_h1": 1})

    def test_a_symbol_with_no_h1_history_is_tallied(self):
        rc, doc = self.scan.run_main(
            [sym("EURUSD", "Forex\\EURUSD")],
            fetch=lambda name, tf, count, offset=None:
                None if (tf, count) == ("H1", 3000) else series())
        self.assertEqual(doc["exclusions"]["FX"], {"no_h1": 1})

    def test_a_symbol_with_no_d1_is_tallied(self):
        rc, doc = self.scan.run_main(
            [sym("EURUSD", "Forex\\EURUSD")],
            fetch=lambda name, tf, count, offset=None: None if tf == "D1" else series())
        self.assertEqual(doc["exclusions"]["FX"], {"no_d1": 1})

    def test_a_degenerate_atr_is_tallied(self):
        for bad in (np.array([0.0]), np.array([np.nan])):
            with self.subTest(atr=bad):
                rc, doc = self.scan.run_main([sym("EURUSD", "Forex\\EURUSD")],
                                             atr=lambda h, l, c, n, bad=bad: bad)
                self.assertEqual(doc["exclusions"]["FX"], {"no_atr": 1})

    def test_a_symbol_without_a_valid_spread_is_tallied(self):
        rc, doc = self.scan.run_main([sym("EURUSD", "Forex\\EURUSD")],
                                     spread=lambda tick, offset: None)
        self.assertEqual(doc["exclusions"]["FX"], {"no_spread": 1})

    def test_a_closed_market_is_refused_at_the_probe(self):
        rc, doc = self.scan.run_main([sym("EURUSD", "Forex\\EURUSD")],
                                     age=lambda bars, offset: 999.0)
        self.assertEqual(doc["exclusions"]["FX"], {"market_closed": 1})

    def test_a_thin_history_is_tallied(self):
        rc, doc = self.scan.run_main([sym("EURUSD", "Forex\\EURUSD")],
                                     span=lambda bars: 50.0)
        self.assertEqual(doc["exclusions"]["FX"], {"short_history": 1})

    def test_a_wide_spread_is_tallied_after_the_atr_ratio(self):
        # 1.0 spread on a 1.0 ATR is 100% of ATR, over the 15% default.
        rc, doc = self.scan.run_main([sym("EURUSD", "Forex\\EURUSD")],
                                     spread=lambda tick, offset: 1.0)
        self.assertEqual(doc["exclusions"]["FX"], {"too_wide": 1})

    def test_skip_shares_and_an_unknown_class_never_enter_the_universe(self):
        symbols = [sym("EURUSD", "Forex\\EURUSD"), sym("AAA", "Stocks\\AAA"),
                   sym("BOND", "Bonds\\BOND"), sym("NOTRAD", "Forex\\NOTRAD", mode=1)]
        rc, doc = self.scan.run_main(symbols, argv=["--skip-shares"])
        self.assertEqual(doc["universe_total"], 2)  # the share and the bond are out
        self.assertEqual(doc["by_class"]["Shares"], 0)
        self.assertEqual(doc["kept"], 1)
        self.assertEqual(doc["exclusions"]["FX"], {"not_tradable": 1})
        self.assertNotIn("Shares", doc["exclusions"])

    def test_a_terminal_with_no_symbols_writes_an_empty_universe(self):
        # symbols_get() returning None exercises the `or []` guard
        terminal = SimpleNamespace(
            symbols_get=lambda: None,
            symbol_info=lambda name: None,
            symbol_info_tick=lambda name: None,
        )
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "tier1.json"
            with mock.patch.object(sys, "argv",
                                   ["tier1_universe.py", "--out", str(out), "--lock-held"]), \
                 mock.patch.object(t1, "mt5", terminal), \
                 mock.patch.object(t1.md, "connect", lambda: None), \
                 mock.patch.object(t1.md, "broker_offset", lambda: 0), \
                 mock.patch.object(t1.md, "now_utc", lambda: "2026-12-07 00:00:00"), \
                 mock.patch.object(t1.md, "release_auto_selected", lambda: 0):
                self.assertEqual(t1._main(), 0)
            doc = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(doc["universe_total"], 0)
        self.assertEqual(doc["kept"], 0)
        self.assertEqual(doc["symbols"], [])
        self.assertEqual(doc["exclusions"], {})

    def test_the_written_payload_carries_the_counts_and_per_symbol_fields(self):
        rc, doc = self.scan.run_main([sym("EURUSD", "Forex\\EURUSD")], release=4)
        self.assertEqual(rc, 0)
        self.assertEqual(doc["generated_utc"], "2026-12-07 00:00:00")
        self.assertEqual(doc["broker_offset_hours"], 2.0)
        self.assertEqual(doc["params"], {"min_days": 100, "max_spread_pct": 15.0,
                                         "max_idle_min": 150, "skip_shares": False})
        self.assertEqual(doc["universe_total"], 1)
        self.assertEqual(doc["kept"], 1)
        self.assertEqual(doc["by_class"], {"FX": 1, "Crypto": 0, "Indices": 0,
                                           "Commodities": 0, "Shares": 0})
        self.assertEqual(doc["exclusions"], {})
        self.assertEqual(doc["market_watch_released"], 4)
        row = doc["symbols"][0]
        self.assertEqual(row["symbol"], "EURUSD")
        self.assertEqual(row["class"], "FX")
        self.assertEqual(row["spread"], 0.01)
        self.assertEqual(row["atr_d1"], 1.0)
        self.assertEqual(row["spread_pct_atr"], 1.0)
        self.assertEqual(row["h1_days"], 300.0)
        self.assertEqual(row["h1_bars"], 400)
        self.assertEqual(row["bar_age_min"], 10.0)
        self.assertEqual(row["volume_min"], 0.01)
        self.assertEqual(row["volume_step"], 0.01)
        self.assertEqual(row["contract_size"], 100_000.0)
        self.assertEqual(row["point"], 1e-5)
        self.assertEqual(row["digits"], 5)

    def test_the_default_output_is_a_unique_stamped_file(self):
        rc, doc = self.scan.run_main([], out=None)
        self.assertEqual(rc, 0)
        self.assertIsNotNone(doc)
        self.assertEqual(doc["universe_total"], 0)

    def test_a_symbol_that_vanishes_on_the_second_read_crashes_the_scan(self):
        """BUG tier1_universe.py:186 re-reads symbol_info() and dereferences it.

        The first read (line 140) refuses a None; the second, just before the row
        is built, has no such guard. A transient IPC miss between the two raises
        AttributeError and kills the whole scan instead of tallying the symbol.
        """
        full = sym("EURUSD", "Forex\\EURUSD")
        calls = []

        def info(name):
            calls.append(name)
            return full if len(calls) == 1 else None

        self.scan.run_main([full], info=info)


class MainWrapper(unittest.TestCase):
    def test_main_returns_the_scan_code_and_releases_market_watch(self):
        with mock.patch.object(t1, "_main", return_value=0), \
             mock.patch.object(t1.md, "release_auto_selected") as release:
            self.assertEqual(t1.main(), 0)
        release.assert_called_once_with()

    def test_main_releases_market_watch_even_when_the_scan_raises(self):
        with mock.patch.object(t1, "_main", side_effect=RuntimeError("boom")), \
             mock.patch.object(t1.md, "release_auto_selected") as release:
            with self.assertRaises(RuntimeError):
                t1.main()
        release.assert_called_once_with()


if __name__ == "__main__":
    unittest.main()
