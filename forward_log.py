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
import os
from datetime import datetime, timezone
from pathlib import Path

import process_lock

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


def validate_events(rows: list[dict], name: str = "log") -> None:
    """Refuse an event stream that cannot be a real forward log.

    Every row this logger writes carries the frozen spec's hash, so a row with
    a string ``spec_hash`` is one of ours and a row without one is a foreign or
    legacy line whose structure read_rows already checked. On our own rows the
    stream must be a sequence of one open per signal followed by at most one
    close: no second open, no close without its open, no open after that
    signal's close, a finite R on every close, and one spec hash per log (rows
    from two protocols are not one record).
    """
    hashes = {r["spec_hash"] for r in rows if isinstance(r.get("spec_hash"), str)}
    if len(hashes) > 1:
        raise Refused(f"{name} mixes spec hashes {sorted(hashes)}: "
                      "rows from different protocols")
    opened: set[str] = set()
    closed: set[str] = set()
    for n, row in enumerate(rows, 1):
        if not isinstance(row.get("spec_hash"), str):
            continue
        sid = row["signal_id"]
        event = row.get("event")
        if event == "open":
            if sid in closed:
                raise Refused(f"{name} line {n}: open event for {sid} after its close")
            if sid in opened:
                raise Refused(f"{name} line {n}: second open event for {sid}")
            opened.add(sid)
        elif event == "close":
            if sid not in opened:
                raise Refused(f"{name} line {n}: close event for {sid} has no open")
            value = row.get("R")
            if (not isinstance(value, (int, float)) or isinstance(value, bool)
                    or not math.isfinite(value)):
                raise Refused(f"{name} line {n}: close event for {sid} has "
                              f"R={value!r}, not a finite number")
            closed.add(sid)
        else:
            raise Refused(f"{name} line {n}: {event!r} is not an open/close event")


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
    validate_events(rows, path.name)
    return rows


def append_rows(rows: list[dict], path: Path = LOG) -> None:
    """Append complete rows and make them durable before returning.

    The lines are written in order, then flushed and fsynced, so a crash after
    this returns cannot lose them. It does NOT make a batch atomic: a crash
    mid-write can leave a partial final line. read_rows refuses such a log on
    purpose (fail closed) - a torn row is a fact to report, never to skip.
    Callers that must not interleave with another writer hold the log lock.
    """
    if not rows:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, sort_keys=True) + "\n")
        fh.flush()
        os.fsync(fh.fileno())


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


def _check_scan_spec(payload: dict, spec: dict, require_spec: bool = False) -> None:
    """The artifact's own spec must be the frozen configuration, field by field.

    ``payload["spec"]`` is ``strategy_spec.build_spec()`` at scan time: the
    scan's claim about what it actually ran. Any field that differs from the
    frozen spec - or is absent - means these signals are not evidence for the
    pre-registration, so each one is refused by name.

    ``require_spec`` is the production rule: the CLI refuses an artifact that
    cannot say what it ran, even one that also carries no ``spec_hash``. The
    tolerance below exists only for unit fixtures. When the artifact carries
    both a spec and a claimed ``spec_hash``, the hash must identify that spec:
    a claimed identity that does not hash to its own document names a protocol
    the artifact was not produced by, which is worse than no claim at all.
    """
    scan, exit_spec, cost = spec["scan"], spec["exit"], spec["cost_model"]
    doc = payload.get("spec")
    if doc is None:
        if require_spec:
            raise Refused("scan spec is missing: a production artifact must say what it ran")
        if "spec" in payload or "spec_hash" in payload:
            raise Refused("scan spec is missing: the artifact does not say what it ran")
        return
    if not isinstance(doc, dict):
        raise Refused("scan spec is not an object")
    expected = {
        "tf": scan["timeframe"],
        "horizon": exit_spec["horizon_bars"],
        "session_close": exit_spec["session_close_utc"],
        "donchian": scan["donchian"]["n"],
        "ema_fast": scan["donchian"]["ema_fast"],
        "ema_slow": scan["donchian"]["ema_slow"],
        "atr_k": scan["atr"]["stop_k"],
        "rr": scan["rr"],
        "corr_max": scan["corr_max"],
        "gate": "t",
        "exit_policy": exit_spec["policy"],
        "cost_model_version": cost["version"],
        "commission_r": cost["commission_r"],
        "swap_r_per_day": cost["swap_r_per_day"],
        "spread_scale": 1.0,
        "slippage_px": 0.0,
    }
    for name, want in expected.items():
        if name not in doc:
            raise Refused(f"scan spec has no {name}")
        if doc[name] != want:
            raise Refused(f"scan spec {name} is {doc[name]!r}; the frozen spec fixes {want!r}")
    strategies = doc.get("strategies")
    if not isinstance(strategies, list) or not strategies:
        raise Refused("scan spec strategies is empty; no family is evidence for the spec")
    for family in strategies:
        if family not in scan["families"]:
            raise Refused(f"scan spec strategies has {family!r}, which the spec never froze")
    claimed = payload.get("spec_hash")
    if claimed is not None:
        import strategy_spec
        actual = strategy_spec.spec_hash(doc)
        if claimed != actual:
            raise Refused(f"scan spec_hash {claimed!r} does not identify its spec ({actual})")


def check_payload(payload: dict, spec: dict, require_spec: bool = False) -> None:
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
    _check_scan_spec(payload, spec, require_spec=require_spec)


def record(payload: dict, spec: dict, rows: list[dict], signal_utc: str,
           require_spec: bool = False) -> list[dict]:
    """The open rows this scan adds - pure, so the rules are testable without a terminal."""
    check_payload(payload, spec, require_spec=require_spec)
    # An artifact is evidence for the moment it was made. If the log already
    # holds a newer signal, this one is stale (an old file retried after a
    # newer scan was recorded) and must be refused, not appended out of order:
    # the log is append-only, so a stale row would sit after newer ones forever.
    newest = max((r["signal_utc"] for r in rows if isinstance(r.get("signal_utc"), str)),
                 default=None)
    if newest is not None and signal_utc < newest:
        raise Refused(f"scan artifact is stale: signal time {signal_utc} is older than "
                      f"the newest logged {newest}")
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


def _stamp(payload: dict, now: str, *, required: bool = False) -> str:
    """The scan's own UTC time when it has one, so a row is dated by the signal.

    `generated_utc` is written by tier3 as "YYYY-MM-DD HH:MM:SS"; a row logged
    minutes later must not claim the later time. ``required`` is the production
    rule: an artifact that cannot say when it was generated is refused rather
    than dated by the moment it happened to be read. The ``now`` fallback stays
    for the pure helper's unit tests.
    """
    raw = str(payload.get("generated_utc") or "")
    try:
        return datetime.strptime(raw, "%Y-%m-%d %H:%M:%S").strftime("%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        if required:
            raise Refused(f"scan artifact has no usable generated_utc ({raw!r}): "
                          "a row must be dated by the signal, not by when it was read")
        return now


def _log_lock_path(log: Path) -> Path:
    """The lock that serialises writers of one log: beside it, never the log itself."""
    return log.with_name(log.name + ".lock")


def _acquire_log_lock(log: Path) -> Path | None:
    """Hold the log lock for the whole read-validate-append sequence, or None.

    Non-blocking, like the funnel lock: a second writer refuses and says so
    instead of waiting, because the next scheduled run retries the same work.
    """
    log.parent.mkdir(parents=True, exist_ok=True)
    lock = _log_lock_path(log)
    return lock if process_lock.acquire(lock, 10 * 60) else None


def _record(a, spec: dict) -> int:
    lock = _acquire_log_lock(a.log)
    if lock is None:
        print(f"another forward-log writer holds {_log_lock_path(a.log).name}; not recording now")
        return 3
    try:
        rows = read_rows(a.log)
        if not a.results.exists():
            raise Refused(f"no scan artifact at {a.results.name}")
        payload = json.loads(a.results.read_text(encoding="utf-8"))
        now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        # A payload that carries a spec_hash claims to be a production scan:
        # it must say both what it ran and when it was generated. A payload
        # without one is a unit fixture (the distinction _check_scan_spec
        # already draws) and keeps the helper's fallback. A malformed time is
        # refused whenever one is supplied at all.
        claimed = "spec_hash" in payload
        signal_utc = _stamp(payload, now,
                            required=claimed or "generated_utc" in payload)
        new = record(payload, spec, rows, signal_utc, require_spec=claimed)
        append_rows(new, a.log)
        print(f"recorded {len(new)} shadow signal(s); {len(open_by_symbol(rows + new))} open")
        return 0
    finally:
        process_lock.release(lock)


def _settle(a, spec: dict) -> int:
    import marketdata as md
    # The terminal is single-occupancy: a settle that reads bars while a scan
    # is running is how IPC timeouts and zero spreads happen.
    funnel = HERE / "funnel.lock"
    if not process_lock.acquire(funnel, 40 * 60):
        print("another research process holds funnel.lock; not settling now")
        return 3
    try:
        lock = _acquire_log_lock(a.log)
        if lock is None:
            print(f"another forward-log writer holds {_log_lock_path(a.log).name}; not settling now")
            return 4
        try:
            rows = read_rows(a.log)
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
            append_rows(new, a.log)
            print(f"settled {len(new)} shadow trade(s); {len(open_by_symbol(rows + new))} still open")
            return 0
        finally:
            process_lock.release(lock)
    finally:
        process_lock.release(funnel)


def _status(log: Path, spec: dict) -> int:
    rows = read_rows(log)
    opens = open_by_symbol(rows)
    closed = [r for r in rows if r["event"] == "close"]
    rs = [r["R"] for r in closed if isinstance(r.get("R"), (int, float))]
    mean = sum(rs) / len(rs) if rs else None
    print(f"open {len(opens)} | closed {len(closed)} | n_min {spec['statistics']['n_min']}")
    print(f"mean R {mean:+.4f}" if mean is not None else "mean R -")
    return 0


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
        if a.command == "record":
            return _record(a, spec)
        if a.command == "settle":
            return _settle(a, spec)
        return _status(a.log, spec)
    except (Refused, OSError, ValueError) as exc:
        print(f"refused: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
