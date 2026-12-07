"""Gate 1 end to end: the scan loop, not only the four filters.

`rejection()` is tested on its own; this drives `_main()` with a fake terminal so
the grouping by asset class, the per-class exclusion tally, the sort and the
written artifact are exercised too. A wiring mistake in the loop (a filter that
is checked but not counted, an `info` reused after a rejection) passes every
unit test and changes what the whole funnel scans.
"""

from __future__ import annotations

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

import tier1_universe as t1  # noqa: E402


def sym(name: str, path: str, mode: int = t1.TRADE_MODE_FULL) -> SimpleNamespace:
    return SimpleNamespace(name=name, path=path, trade_mode=mode,
                           volume_min=0.01, volume_step=0.01,
                           trade_contract_size=100_000.0, point=1e-5, digits=5)


def series(n: int = 400) -> dict:
    return {"tf": "H1", "offset": 0, "t": np.arange(n, dtype=float),
            "o": np.full(n, 100.0), "h": np.full(n, 100.5),
            "l": np.full(n, 99.5), "c": np.full(n, 100.0), "v": np.ones(n)}


class TheScanLoop(unittest.TestCase):
    def test_a_healthy_symbol_is_kept_and_every_refusal_is_tallied(self):
        symbols = [sym("EURUSD", "Forex\\EURUSD"), sym("XAUUSD", "Commodities\\Gold"),
                   sym("CLOSED", "Forex\\CLOSED"), sym("NOTRAD", "Forex\\NOTRAD", mode=1)]
        terminal = SimpleNamespace(
            symbols_get=lambda: symbols,
            symbol_info=lambda name: next(s for s in symbols if s.name == name),
            symbol_info_tick=lambda name: SimpleNamespace(bid=1.0, ask=1.0, time=1.0),
        )

        def fetch(name, tf, count, offset=None):
            return {**series(), "symbol": name}

        def age(bars, offset):
            return 999.0 if bars.get("symbol") == "CLOSED" else 10.0

        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "tier1.json"
            argv = ["tier1_universe.py", "--out", str(out), "--lock-held"]
            with mock.patch.object(sys, "argv", argv), \
                 mock.patch.object(t1, "mt5", terminal), \
                 mock.patch.object(t1.md, "connect", lambda: None), \
                 mock.patch.object(t1.md, "broker_offset", lambda: 7200), \
                 mock.patch.object(t1.md, "now_utc", lambda: "2026-12-07 00:00:00"), \
                 mock.patch.object(t1.md, "fetch", fetch), \
                 mock.patch.object(t1.md, "bar_age_min", age), \
                 mock.patch.object(t1.md, "span_days", lambda bars: 300.0), \
                 mock.patch.object(t1.md, "atr", lambda h, l, c, n: np.array([0.5, 1.0])), \
                 mock.patch.object(t1.md, "tick_spread", lambda tick, offset: 0.01), \
                 mock.patch.object(t1.md, "release_auto_selected", lambda: 3):
                rc = t1._main()
            self.assertEqual(rc, 0)
            doc = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(doc["universe_total"], 4)
        self.assertEqual(doc["kept"], 2)
        self.assertEqual(doc["by_class"]["FX"], 1)
        self.assertEqual(doc["by_class"]["Commodities"], 1)
        self.assertEqual(doc["exclusions"]["FX"], {"market_closed": 1, "not_tradable": 1})
        # sorted by (class, spread): the class name decides, so Commodities precedes FX
        self.assertEqual([s["symbol"] for s in doc["symbols"]], ["XAUUSD", "EURUSD"])
        self.assertEqual(doc["market_watch_released"], 3)


if __name__ == "__main__":
    unittest.main()
