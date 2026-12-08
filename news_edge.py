"""Does news carry a measurable edge? Counted, never promoted.

The owner's question - could the news have predicted BTC's fall? - is not
answerable by opinion, only by counting. This module takes the desk's own
scout records (news item, mapped symbol, stance, time), measures each item's
forward return, and asks how surprising the mean is, per (stance, horizon)
cell: n, mean, a stationary-bootstrap 95% interval and a permutation p-value.

Every cell is a trial. Trials are appended to a JSONL ledger and each p is
reported beside the Bonferroni bar for the cumulative trial count, so a
ledger of many looks cannot quietly turn a 5% coincidence into an edge. A
cell's verdict is only ever "no evidence" or "candidate for a prospective
test" - nothing here promotes, sizes, places or closes anything, and "trade
this" is not in its vocabulary.

The permutation null re-times each item to a random bar of its own symbol:
the question is whether returns after news times differ from returns at
arbitrary times, not whether the market is trending. The bootstrap reuses
tools/bootstrap_ci.py because news returns are autocorrelated.

I/O is injected: items from a read-only SQLite handle, bars from a provider
(a callable in production, a plain mapping in tests), trials from a path.
The pure functions never touch MT5.

    python news_edge.py --symbol BTCUSD --horizons 1,4,24 --json
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sqlite3
import sys
from bisect import bisect_right
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import numpy as np

import desk_store
import timemachine_mt5 as tm
from tools.bootstrap_ci import stationary_bootstrap

HORIZON_SECONDS = 3600.0   # horizons are hours
BOOTSTRAP_REPS = 2000
ALPHA = 0.05
MIN_ITEMS = 10            # below this, a small p is luck with a decimal point
NO_EVIDENCE = "no evidence"
CANDIDATE = "candidate for a prospective test"
LEDGER = "news_edge_trials.jsonl"

Item = dict[str, Any]
Series = tuple[list[float], list[float]]
BarProvider = Mapping[str, Any] | Callable[[str], Any]


# ------------------------------------------------------------------ items

def load_items(db_path: str | Path) -> Iterator[Item]:
    """One record per (scout item, mapped symbol), from a read-only handle.

    Joins answers to runs, keeps role='scout', and parses the stored payload.
    A rejected scout note keeps its original content under "raw", so items are
    read from there when the top level carries none. The database is opened
    ``mode=ro``: this diagnostic can never write to the desk's history.
    """
    uri = "file:" + quote(Path(db_path).resolve().as_posix()) + "?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    try:
        rows = con.execute(
            "SELECT r.generated_utc, a.payload FROM answers a"
            " JOIN runs r ON r.id = a.run_id"
            " WHERE a.role = 'scout' ORDER BY a.id"
        ).fetchall()
    finally:
        con.close()
    for ts, payload in rows:
        for item in _payload_items(payload):
            stance = item.get("stance")
            stance = stance.strip() if isinstance(stance, str) and stance.strip() else "unknown"
            headline = item.get("headline")
            headline = headline.strip() if isinstance(headline, str) else ""
            symbols = item.get("symbols")
            if not isinstance(symbols, list):
                continue
            for symbol in symbols:
                if isinstance(symbol, str) and symbol.strip():
                    yield {"ts": ts, "symbol": symbol.strip(),
                           "stance": stance, "headline": headline}


def _payload_items(payload: Any) -> list[Item]:
    """The scout items in one stored payload, whatever envelope it used."""
    try:
        doc = json.loads(payload) if isinstance(payload, str) else payload
    except (TypeError, ValueError):
        return []
    if not isinstance(doc, dict):
        return []
    items = doc.get("items")
    if not isinstance(items, list):
        raw = doc.get("raw")
        items = raw.get("items") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return []
    return [item for item in items if isinstance(item, dict)]


def _epoch(text: Any) -> float | None:
    """UTC epoch seconds from an ISO-8601 stamp; naive stamps are read as UTC."""
    if not isinstance(text, str) or not text.strip():
        return None
    raw = text.strip()
    if raw.endswith(("Z", "z")):
        raw = raw[:-1] + "+00:00"
    try:
        stamp = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp.timestamp()


# ------------------------------------------------------------------ prices

def prices_for(symbol: str, bars: BarProvider) -> Series | None:
    """(times in UTC seconds, closes), oldest first; None when absent.

    ``bars`` is the injected provider: a callable ``symbol -> series`` in
    production (the broker fetch), or a mapping of symbol to series in tests;
    one series itself is accepted when it carries "t" and "c". A series is the
    marketdata shape - "t" bar times, "c" closes and "offset" (seconds the
    broker clock runs ahead of UTC). The offset is subtracted so item times
    (UTC) and bar times are compared on one clock.
    """
    source = bars(symbol) if callable(bars) else bars
    if not isinstance(source, Mapping):
        return None
    series: Mapping[str, Any]
    if "t" in source and "c" in source:
        series = source
    else:
        candidate = source.get(symbol)
        if not isinstance(candidate, Mapping):
            return None
        series = candidate
    try:
        offset = float(series.get("offset", 0) or 0.0)
        pairs = sorted((float(t) - offset, float(c))
                       for t, c in zip(series["t"], series["c"]))
    except (KeyError, TypeError, ValueError):
        return None
    pairs = [(t, c) for t, c in pairs
             if math.isfinite(t) and math.isfinite(c) and c > 0]
    if not pairs:
        return None
    return [t for t, _ in pairs], [c for _, c in pairs]


# ------------------------------------------------------------------ returns

def forward_returns(items: Iterable[Item], bars: BarProvider,
                    horizons: Sequence[float]) -> list[Item]:
    """One row per (item, horizon) whose window is fully inside the bars.

    The entry is the close of the last bar at or before the item time and the
    exit is the close of the last bar at or before item time + horizon hours.
    Only bars after the item time feed the return: an item with no bar at or
    before it, no bar after it inside the window, or a window that runs past
    the last bar is skipped - never extrapolated from whatever bars exist.
    """
    items = list(items)
    return _returns(items, _resolve(items, bars), horizons)


def _resolve(items: Iterable[Item], bars: BarProvider) -> dict[str, Series | None]:
    """Resolve each symbol once; a provider may be expensive in production."""
    series: dict[str, Series | None] = {}
    for item in items:
        symbol = item.get("symbol")
        if isinstance(symbol, str) and symbol and symbol not in series:
            series[symbol] = prices_for(symbol, bars)
    return series


def _returns(items: Iterable[Item], series: Mapping[str, Series | None],
             horizons: Sequence[float]) -> list[Item]:
    rows: list[Item] = []
    for item in items:
        ts = _epoch(item.get("ts"))
        symbol = item.get("symbol")
        grid = series.get(symbol) if isinstance(symbol, str) else None
        if ts is None or grid is None:
            continue
        for horizon in horizons:
            pct = _forward_pct(grid, ts, float(horizon) * HORIZON_SECONDS)
            if pct is None:
                continue
            rows.append({**item, "horizon": horizon, "return_pct": pct})
    return rows


def _forward_pct(grid: Series, ts: float, horizon: float) -> float | None:
    """Percentage return from the last bar <= ts to the last bar <= ts+horizon.

    None when the window is not fully covered by bars or when no bar sits
    strictly after the item time inside it: a truncated window is not a
    shorter horizon, it is no measurement.
    """
    times, closes = grid
    end = ts + horizon
    if times[-1] < end:
        return None
    entry = bisect_right(times, ts) - 1
    exit_ = bisect_right(times, end) - 1
    if entry < 0 or exit_ <= entry:
        return None
    return (closes[exit_] / closes[entry] - 1.0) * 100.0


# ------------------------------------------------------------------ evaluation

def evaluate(items: Iterable[Item], bars: BarProvider, horizons: Sequence[float],
             permutations: int = 1000, seed: int = 19,
             ledger: str | Path | None = None) -> list[Item]:
    """Every (stance, horizon) cell, measured and counted as one trial.

    Each row carries the cell (stance, horizon), n, mean forward return, the
    stationary-bootstrap 95% interval, the two-sided permutation p, the
    cumulative trial count, the Bonferroni z bar for that count and a verdict
    that is only "no evidence" or "candidate for a prospective test". When
    ``ledger`` is given the rows are appended to it - never truncated, because
    a trial ledger that forgets trials under-declares the search.
    """
    if permutations < 1:
        raise ValueError("permutations must be positive")
    items = list(items)
    series = _resolve(items, bars)
    cells: dict[tuple[str, float], list[Item]] = {}
    for row in _returns(items, series, horizons):
        cells.setdefault((row["stance"], row["horizon"]), []).append(row)

    prior = _ledger_count(ledger)
    rng = random.Random(seed)
    memo: dict[tuple[str, float, float], float | None] = {}
    out: list[Item] = []
    for number, ((stance, horizon), members) in enumerate(sorted(cells.items()), 1):
        values = [row["return_pct"] for row in members]
        cumulative = prior + number
        p = _permutation_p(members, series, float(horizon) * HORIZON_SECONDS,
                           permutations, rng, memo)
        z_crit = tm.bonferroni_z(cumulative)
        candidate = p <= ALPHA / max(1, cumulative) and len(values) >= MIN_ITEMS
        out.append({
            "stance": stance,
            "horizon": horizon,
            "n": len(values),
            "mean": _mean(values),
            "ci95": _bootstrap_ci(values, seed),
            "p": p,
            "trials": cumulative,
            "bonferroni_z": z_crit,
            "verdict": CANDIDATE if candidate else NO_EVIDENCE,
        })
    if ledger is not None:
        _append_ledger(ledger, out)
    return out


def _permutation_p(members: Sequence[Item], series: Mapping[str, Series | None],
                   horizon: float, permutations: int, rng: random.Random,
                   memo: dict[tuple[str, float, float], float | None]) -> float:
    """Two-sided p from re-timing each item to a random bar of its symbol.

    The null is "the news time is not special": an item keeps its symbol but
    gets a uniformly random bar time, so a drifting market drifts for the null
    too and cannot be mistaken for an edge. An undefined draw is not counted as
    an exceedance; the +1 correction keeps p from ever being 0.
    """
    observed = abs(_mean([row["return_pct"] for row in members]))
    hit = 0
    for _ in range(permutations):
        values = []
        for row in members:
            grid = series.get(row["symbol"])
            if grid is None or not grid[0]:
                continue
            ts = rng.choice(grid[0])
            pct = _memo_pct(memo, row["symbol"], grid, ts, horizon)
            if pct is not None:
                values.append(pct)
        if values and abs(_mean(values)) >= observed:
            hit += 1
    return (1.0 + hit) / (1.0 + permutations)


def _memo_pct(memo: dict[tuple[str, float, float], float | None], symbol: str,
              grid: Series, ts: float, horizon: float) -> float | None:
    """Same (symbol, time, horizon) lookup is reused across permutations."""
    key = (symbol, ts, horizon)
    if key not in memo:
        memo[key] = _forward_pct(grid, ts, horizon)
    return memo[key]


def _bootstrap_ci(values: Sequence[float], seed: int) -> list[float] | None:
    """Stationary-bootstrap 95% interval on the mean; None below two values."""
    if len(values) < 2:
        return None
    dist = stationary_bootstrap(np.asarray(values, dtype=float),
                                reps=BOOTSTRAP_REPS, seed=seed)
    lo, hi = np.percentile(dist, [2.5, 97.5])
    return [float(lo), float(hi)]


def _mean(values: Sequence[float]) -> float:
    return sum(values) / len(values) if values else 0.0


# ------------------------------------------------------------------ the ledger

def _ledger_count(path: str | Path | None) -> int:
    """Trials already in the ledger; the Bonferroni bar is for the total."""
    if path is None:
        return 0
    p = Path(path)
    if not p.exists():
        return 0
    return sum(1 for line in p.read_text(encoding="utf-8").splitlines() if line.strip())


def _append_ledger(path: str | Path, rows: Iterable[Item]) -> None:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, sort_keys=True) + "\n")


# ------------------------------------------------------------------ the CLI

def fetch_bars(symbol: str, timeframe: str = "H1", bars: int = 5000) -> dict | None:
    """Production bar provider: the broker's closed bars through marketdata.

    Patched by the CLI test; the pure functions above never call it.
    """
    import marketdata as md

    md.connect()
    try:
        return md.fetch(symbol, timeframe, bars)
    finally:
        md.release_auto_selected()


def _horizons(text: str) -> list[float]:
    out: list[float] = []
    for part in text.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            value = float(part)
        except ValueError as exc:
            raise ValueError(f"horizon {part!r} is not a number") from exc
        if not math.isfinite(value) or value <= 0:
            raise ValueError(f"horizon {part!r} must be positive")
        out.append(value)
    if not out:
        raise ValueError("no horizons given")
    return out


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="Does news carry a measurable edge? Counted, never promoted.")
    ap.add_argument("--db", type=Path,
                    default=Path(__file__).resolve().parent / desk_store.DB,
                    help="desk history database (opened read-only)")
    ap.add_argument("--symbol", default="BTCUSD")
    ap.add_argument("--horizons", default="1,4,24", help="forward horizons in hours")
    ap.add_argument("--timeframe", default="H1")
    ap.add_argument("--bars", type=int, default=5000)
    ap.add_argument("--permutations", type=int, default=1000)
    ap.add_argument("--seed", type=int, default=19)
    ap.add_argument("--ledger", type=Path, default=Path(LEDGER),
                    help="JSONL trial ledger (appended, never truncated)")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    if not args.db.exists():
        print(f"refused: no desk database at {args.db}", file=sys.stderr)
        return 2
    try:
        horizons = _horizons(args.horizons)
    except ValueError as exc:
        print(f"refused: {exc}", file=sys.stderr)
        return 2
    items = [item for item in load_items(args.db) if item["symbol"] == args.symbol]
    if not items:
        print(f"refused: no scout items mapped to {args.symbol} in {args.db}",
              file=sys.stderr)
        return 2
    try:
        bars = fetch_bars(args.symbol, args.timeframe, args.bars)
    except Exception as exc:  # a terminal that will not start is a refusal, not a traceback
        print(f"refused: broker bars unavailable: {exc}", file=sys.stderr)
        return 2
    if bars is None:
        print(f"refused: no bars for {args.symbol} {args.timeframe}", file=sys.stderr)
        return 2

    rows = evaluate(items, bars, horizons, args.permutations, args.seed,
                    ledger=args.ledger)
    if args.json:
        print(json.dumps(rows, indent=1, sort_keys=True))
        return 0
    print(f"{'stance':<9} {'h':>4} {'n':>5} {'mean%':>9} {'95% CI':>21} "
          f"{'p':>7} {'z_crit':>7}  verdict")
    for row in rows:
        ci = row["ci95"]
        ci_text = "-" if ci is None else f"[{ci[0]:+.3f}, {ci[1]:+.3f}]"
        print(f"{row['stance']:<9} {row['horizon']:>4g} {row['n']:>5} "
              f"{row['mean']:>+9.3f} {ci_text:>21} {row['p']:>7.4f} "
              f"{row['bonferroni_z']:>7.2f}  {row['verdict']}")
    if not rows:
        print("no cell could be measured; no verdict")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
