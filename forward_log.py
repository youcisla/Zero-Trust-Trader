#!/usr/bin/env python3
"""Shadow forward test for FORWARD-0001: record signals, then settle them.

No order is ever placed. `record` reads the scan's own artifact and appends one
row per Tier 3 candidate the frozen spec would have taken; `settle` walks those
rows forward on the broker's bars with the supervisor's exit policy and appends
the outcome. The log is append-only and every row carries the spec hash, so a
reader can tell which frozen protocol produced it.

    python forward_log.py record            # after a scan
    python forward_log.py settle            # later; needs the terminal
    python forward_log.py status

A row is never rewritten: `record` appends `event: open`, `settle` appends
`event: close` under the same signal_id. Refusals are the point - a scan that is
not the frozen configuration, an unverifiable spec, or a second signal on a busy
symbol is skipped and said out loud, never silently logged.
"""

from __future__ import annotations

import argparse
import json
import math
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = HERE / "docs" / "forward" / "FORWARD-0001.json"
LOG = HERE / "docs" / "forward" / "signals-0001.jsonl"
RESULTS = HERE / "tier3_results.json"


class Refused(RuntimeError):
    """The row cannot be recorded without breaking the pre-registration."""


def load_spec(path: Path = SPEC) -> dict:
    """The frozen spec, or a refusal: an unverified spec is not a protocol."""
    import strategy_spec
    problems = strategy_spec.check_forward_spec(path)
    if problems:
        raise Refused("forward spec does not verify: " + "; ".join(problems))
    return json.loads(path.read_text(encoding="utf-8"))


def read_rows(path: Path = LOG) -> list[dict]:
    if not path.exists():
        return []
    rows = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except ValueError as exc:
            raise Refused(f"{path.name} line {n} is not JSON: {exc}") from exc
        if not isinstance(row, dict) or row.get("event") not in ("open", "close"):
            raise Refused(f"{path.name} line {n} is not an open/close row")
        # Identity is required by every reader downstream: a row without it used
        # to raise a bare KeyError from open_by_symbol, outside main's handler.
        if not isinstance(row.get("signal_id"), str):
            raise Refused(f"{path.name} line {n} has no signal_id")
        if row["event"] == "open" and not isinstance(row.get("symbol"), str):
            raise Refused(f"{path.name} line {n} has no symbol")
        rows.append(row)
    return rows


def append_rows(rows: list[dict], path: Path = LOG) -> None:
    """One append of complete lines; a crash leaves whole rows or none."""
    if not rows:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, sort_keys=True) + "\n")
        fh.flush()


def open_by_symbol(rows: list[dict]) -> dict[str, dict]:
    """signal_id -> open row, for every open row that has no close row yet.

    Refuses a row without identity instead of letting a later subscript raise a
    bare KeyError: the log is append-only, so a corrupt row is a fact to report.
    """
    closed = {r.get("signal_id") for r in rows if r["event"] == "close"}
    out = {}
    for r in rows:
        if r["event"] != "open" or r.get("signal_id") in closed:
            continue
        if not isinstance(r.get("signal_id"), str) or not isinstance(r.get("symbol"), str):
            raise Refused("log row has no signal_id/symbol")
        out[r["signal_id"]] = r
    return out


def check_payload(payload: dict, spec: dict) -> None:
    """The scan must be the frozen configuration, or its signals are not the test."""
    scan, stats = spec["scan"], spec["statistics"]
    gate = "t" if payload.get("gate") == "t" else "z"
    if gate != "t":
        raise Refused(f"scan used the {gate} gate; the spec froze the t gate")
    if payload.get("permutations") != 1000:
        raise Refused("scan permutations differ from the frozen 1000")
    if payload.get("seed") != 19:
        raise Refused("scan seed differs from the frozen 19")
    for row in payload.get("results") or []:
        if row.get("timeframe") != scan["timeframe"]:
            raise Refused(f"{row.get('symbol')}: timeframe {row.get('timeframe')} "
                          f"is not {scan['timeframe']}")
        if row.get("strategy") not in scan["families"]:
            raise Refused(f"{row.get('symbol')}: family {row.get('strategy')} is not in the spec")
    if stats["n_min"] <= 0:  # a spec that never states its sample cannot be tested
        raise Refused("spec has no n_min")


def record(payload: dict, spec: dict, rows: list[dict], signal_utc: str) -> list[dict]:
    """The open rows this scan adds - pure, so the rules are testable without a terminal."""
    check_payload(payload, spec)
    busy = {r["symbol"] for r in open_by_symbol(rows).values()}
    known = {r.get("signal_id") for r in rows}
    out, seen = [], set()
    for row in payload.get("results") or []:
        cur = row.get("current") or {}
        side = cur.get("side")
        if side not in ("long", "short"):
            continue
        symbol = row["symbol"]
        signal_id = f"{payload.get('scan_id')}:{symbol}:{row.get('strategy')}:{side}"
        # One open shadow trade per symbol, and never the same signal twice: a
        # scheduled record runs against the same artifact every 15 minutes, and
        # an append-only log cannot take a duplicate back.
        if symbol in busy or symbol in seen or signal_id in known:
            continue
        ask, bid = cur.get("reference_ask"), cur.get("reference_bid")
        if not (isinstance(ask, (int, float)) and isinstance(bid, (int, float))) or ask <= bid:
            continue
        entry = cur.get("proposed_entry")
        stop = cur.get("proposed_stop")
        risk = cur.get("risk")
        if not all(isinstance(v, (int, float)) and math.isfinite(v) and v > 0
                   for v in (entry, stop, risk)):
            continue
        sig, perm = row.get("significance") or {}, row.get("permutation") or {}
        bar_t = (row.get("data") or {}).get("last_t")
        if not isinstance(bar_t, int):
            continue  # no identified entry bar: cannot be settled later
        seen.add(symbol)
        out.append({
            "event": "open", "signal_id": signal_id,
            "signal_utc": signal_utc, "scan_id": payload.get("scan_id"),
            "symbol": symbol, "family": row.get("strategy"), "side": side,
            "tf": row.get("timeframe"), "bar_t": bar_t,
            "entry_px": entry, "spread_px": round(ask - bid, 6),
            "stop_px": stop, "risk_px": risk, "atr14": cur.get("atr14"),
            "z": sig.get("z"), "t": sig.get("t_stat_R"), "p_perm": perm.get("p_value"),
            "z_crit": sig.get("z_crit_bonferroni"), "trials_cumulative": sig.get("n_tests"),
            "exit_utc": None, "exit_reason": None, "exit_px": None, "R": None,
            "spec_hash": spec["spec_hash"],
        })
    return out


def settle(rows: list[dict], spec: dict, bars_for) -> list[dict]:
    """Close rows whose shadow trade has finished - pure given a bars provider."""
    import marketdata as md
    import timemachine_mt5 as tm
    from position_manager import Cfg

    exit_spec = spec["exit"]
    cfg = Cfg(**exit_spec["cfg"])
    out = []
    for sig_id, row in open_by_symbol(rows).items():
        bars = bars_for(row["symbol"])
        if bars is None:
            continue
        side, entry, stop, risk = row["side"], row["entry_px"], row["stop_px"], row["risk_px"]
        # The exact bar the scan evaluated: its own recorded timestamp, never a
        # guess from wall-clock time (a scan can finish inside the next bar).
        hits = [i for i in range(len(bars["t"])) if int(bars["t"][i]) == int(row["bar_t"])]
        if not hits:
            continue
        i = hits[0]
        atr = md.atr(bars["h"], bars["l"], bars["c"], 14)
        reason, mae, exit_i, exit_px = tm._resolve_live(
            bars, i, side, entry, stop, risk, atr, row["spread_px"],
            exit_spec["horizon_bars"], cfg, close_utc=exit_spec["session_close_utc"])
        final = reason in ("stop", "session") or exit_i >= i + exit_spec["horizon_bars"]
        if not final:
            continue
        target = entry + (1 if side == "long" else -1) * spec["scan"]["rr"] * risk
        trade = tm._row(bars, i, side, entry, stop, target, risk, reason, mae, exit_i,
                        spec["scan"]["rr"], exit_price=exit_px)
        out.append({"event": "close", "signal_id": sig_id,
                    "exit_utc": md.now_utc(), "exit_reason": reason,
                    "exit_px": round(float(exit_px), 6), "R": trade["R"],
                    "spec_hash": spec["spec_hash"]})
    return out


def _stamp(payload: dict, now: str) -> str:
    """The scan's own UTC time when it has one, so a row is dated by the signal.

    `generated_utc` is written by tier3 as "YYYY-MM-DD HH:MM:SS"; a row logged
    minutes later must not claim the later time.
    """
    raw = str(payload.get("generated_utc") or "")
    try:
        return datetime.strptime(raw, "%Y-%m-%d %H:%M:%S").strftime("%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        return now


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["record", "settle", "status"])
    ap.add_argument("--spec", type=Path, default=SPEC)
    ap.add_argument("--log", type=Path, default=LOG)
    ap.add_argument("--results", type=Path, default=RESULTS)
    a = ap.parse_args(argv)
    try:
        spec = load_spec(a.spec)
        rows = read_rows(a.log)
        if a.command == "record":
            if not a.results.exists():
                raise Refused(f"no scan artifact at {a.results.name}")
            payload = json.loads(a.results.read_text(encoding="utf-8"))
            new = record(payload, spec,
                         rows, _stamp(payload, datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")))
            append_rows(new, a.log)
            print(f"recorded {len(new)} shadow signal(s); {len(open_by_symbol(rows + new))} open")
            return 0
        if a.command == "settle":
            import marketdata as md
            import process_lock
            # The terminal is single-occupancy: a settle that reads bars while
            # a scan is running is how IPC timeouts and zero spreads happen.
            lock = HERE / "funnel.lock"
            if not process_lock.acquire(lock, 40 * 60):
                print("another research process holds funnel.lock; not settling now")
                return 3
            try:
                md.connect()
                offset = md.broker_offset()
                cache: dict = {}

                def bars_for(symbol: str):
                    if symbol not in cache:
                        cache[symbol] = md.fetch(symbol, spec["scan"]["timeframe"], 5000, offset)
                    return cache[symbol]

                try:
                    new = settle(rows, spec, bars_for)
                finally:
                    md.release_auto_selected()
            finally:
                process_lock.release(lock)
            append_rows(new, a.log)
            print(f"settled {len(new)} shadow trade(s); {len(open_by_symbol(rows + new))} still open")
            return 0
        opens = open_by_symbol(rows)
        closed = [r for r in rows if r["event"] == "close"]
        rs = [r["R"] for r in closed if isinstance(r.get("R"), (int, float))]
        mean = sum(rs) / len(rs) if rs else None
        print(f"open {len(opens)} | closed {len(closed)} | n_min {spec['statistics']['n_min']}")
        print(f"mean R {mean:+.4f}" if mean is not None else "mean R -")
        return 0
    except (Refused, OSError, ValueError) as exc:
        print(f"refused: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
