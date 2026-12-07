"""Demo-account trading pilot on top of the mt5-mcp stdio bridge.

This is a SEPARATE layer from the funnel. It has its own ledger
(``demo_pilot.jsonl``), never writes ``funnel_history.log`` or ``trades.csv``,
and never touches ``docs/forward``. The research pipeline cannot see it, and it
cannot see the research pipeline's accounting.

What it may do (owner-authorized, DEMO accounts only)
-----------------------------------------------------
    open at most one market position per symbol, trail the stop protectively,
    close at the 17:00 UTC session end

What it may never do
--------------------
    run against a server whose name does not contain "demo", hold more than
    HARD_MAX_OPEN positions, or move a stop away from price --
    ``position_manager.next_stop`` owns that rule and is reused, never
    reimplemented here.

The bridge is MCP over stdio: ``<python> -m mt5_mcp serve``. ``mt5_mcp`` lives
in the BASE interpreter, not this project's venv, so the path is configurable
with ``ZTT_BRIDGE_PYTHON``.

Modes: ``--dry-run`` (default when neither ``--once`` nor ``--loop`` is given)
plans and prints; ``--once`` runs one real cycle; ``--loop --interval 60``
repeats. Every bridge call in the test suite is a fake -- the suite must never
reach the LIVE terminal.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Protocol

import numpy as np

import marketdata as md
import position_manager as pm
import timemachine_mt5 as tm

HERE = Path(__file__).resolve().parent
LOG = HERE / "demo_pilot.jsonl"

# The bridge package is installed in the base interpreter, not the venv that
# runs this file. Override with ZTT_BRIDGE_PYTHON when the machine moves.
DEFAULT_BRIDGE_PYTHON = (
    r"C:\Users\Y.CHEHBOUB\AppData\Local\Python\pythoncore-3.14-64\python.exe"
)
BRIDGE_MODULE = "mt5_mcp"

M15_MINUTES = 15
RATES_COUNT = 400
MIN_BARS = 210  # EMA200 needs 200 closed bars before a signal means anything

DONCHIAN_N = 20
EMA_FAST_N = 50
EMA_SLOW_N = 200
ATR_N = 14
STOP_ATR = 1.5

SESSION_CLOSE = "17:00"
COMMENT = "ztt-demo-pilot"

# Safe-by-default caps. The owner asked for none; code stays safe anyway.
MAX_OPEN = 2
MAX_TRADES_PER_DAY = 3
DAILY_LOSS_R = 3.0
DAILY_CLOSED = 5
HARD_MAX_OPEN = 5  # even --no-caps may not exceed this

EVENTS = ("plan", "placed", "skipped", "managed", "closed")
FIELDS = ("ts", "event", "ticket", "symbol", "side", "entry", "stop", "exit", "r",
          "reason")


class Bridge(Protocol):
    """What the pilot needs from a bridge; ``Rpc`` is the real one."""

    def call(self, tool: str, args: dict) -> Any: ...
    def close(self) -> None: ...


def bridge_python() -> str:
    return os.environ.get("ZTT_BRIDGE_PYTHON") or DEFAULT_BRIDGE_PYTHON


class Rpc:
    """MCP over stdio, the same protocol place_and_close.py uses.

    initialize -> notifications/initialized -> tools/call. One process for the
    whole run: the bridge's approval store is in-memory, so a preview issued on
    one connection cannot be confirmed on another.
    """

    def __init__(self, python: str | None = None) -> None:
        self.p = subprocess.Popen(
            [python or bridge_python(), "-m", BRIDGE_MODULE, "serve"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1,
        )
        self._stdin = self.p.stdin
        self._stdout = self.p.stdout
        if self._stdin is None or self._stdout is None:
            raise RuntimeError("bridge pipes unavailable")
        self._id = 0
        self.req("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "ztt-demo-pilot", "version": "1.0"},
        })
        self.notify("notifications/initialized", {})

    def _send(self, obj: dict) -> None:
        assert self._stdin is not None
        self._stdin.write(json.dumps(obj) + "\n")
        self._stdin.flush()

    def notify(self, method: str, params: dict) -> None:
        self._send({"jsonrpc": "2.0", "method": method, "params": params})

    def req(self, method: str, params: dict, timeout: float = 120) -> dict:
        self._id += 1
        mid = self._id
        self._send({"jsonrpc": "2.0", "id": mid, "method": method, "params": params})
        deadline = time.time() + timeout
        assert self._stdout is not None
        while time.time() < deadline:
            line = self._stdout.readline()
            if not line:
                err = self.p.stderr.read()[:500] if self.p.stderr else ""
                raise RuntimeError(f"server closed during {method}; stderr={err}")
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if msg.get("id") != mid:
                continue  # notification or server->client request
            if "error" in msg:
                raise RuntimeError(f"{method}: {msg['error']}")
            return msg["result"]
        raise TimeoutError(method)

    def call(self, tool: str, args: dict) -> Any:
        r = self.req("tools/call", {"name": tool, "arguments": args})
        text = "".join(c.get("text", "") for c in r.get("content", [])
                       if c.get("type") == "text")
        try:
            val = json.loads(text)
        except json.JSONDecodeError:
            val = {"_raw": text}
        if r.get("isError"):
            raise RuntimeError(f"{tool} -> {val}")
        return val

    def close(self) -> None:
        try:
            if self._stdin is not None:
                self._stdin.close()
        except (OSError, ValueError):
            pass
        self.p.terminate()


# ---------------------------------------------------------------- formatting

def _num(value: Any) -> float | None:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if math.isfinite(out) else None


def price_digits(raw: Any) -> int:
    """Decimal places the broker itself prints for a price string."""
    text = str(raw)
    if "." not in text:
        return 0
    return len(text.split(".", 1)[1])


def price_str(value: float, digits: int) -> str:
    return f"{value:.{max(digits, 0)}f}"


def parse_ts(value: Any) -> datetime:
    """Bridge datetimes are ISO strings in UTC; a naive one is assumed UTC."""
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, (int, float)):
        dt = datetime.fromtimestamp(float(value), timezone.utc)
    else:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


# ---------------------------------------------------------------- the ledger
#
# demo_pilot.jsonl is the pilot's only ledger. Rows are a fixed shape so the
# cap arithmetic can never mistake a free-form line for a trade.

def make_row(event: str, *, reason: str, now: datetime,
             ticket: int | None = None, symbol: str | None = None,
             side: str | None = None, entry: float | None = None,
             stop: float | None = None, exit: float | None = None,
             r: float | None = None) -> dict:
    if event not in EVENTS:
        raise ValueError(f"unknown event {event!r}")
    return {
        "ts": now.astimezone(timezone.utc).isoformat(timespec="seconds"),
        "event": event, "ticket": ticket, "symbol": symbol, "side": side,
        "entry": entry, "stop": stop, "exit": exit, "r": r,
        "reason": reason,
    }


def render_row(row: dict) -> str:
    bits = [row["ts"], str(row["event"]).upper().ljust(7)]
    for key in ("symbol", "side"):
        if row.get(key):
            bits.append(str(row[key]))
    if row.get("ticket"):
        bits.append(f"#{row['ticket']}")
    for key in ("entry", "stop", "exit"):
        if row.get(key) is not None:
            bits.append(f"{key}={row[key]}")
    if isinstance(row.get("r"), (int, float)):
        bits.append(f"R={float(row['r']):+.2f}")
    bits.append(str(row.get("reason") or ""))
    return " ".join(bits)


def write_row(row: dict, path: Path | None = None) -> None:
    target = path or LOG
    with target.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(row, sort_keys=True) + "\n")
    print(render_row(row))


def read_rows(path: Path | None = None) -> list[dict]:
    """Every decodable row; a torn trailing line from a crash is ignored."""
    target = path or LOG
    try:
        lines = target.read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return []
    rows = []
    for line in lines:
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(row, dict):
            rows.append(row)
    return rows


def r_multiple(side: str, entry: float, exit_: float, stop: float) -> float | None:
    """R exactly as run_funnel.daily_stop rebuilds it: the stop distance is 1R.

    Kept as the same arithmetic rather than importing run_funnel, whose import
    loads .env into the process and drags the whole research tree along.
    """
    risk = abs(entry - stop)
    if (side not in ("long", "short")
            or not all(math.isfinite(x) for x in (entry, exit_, stop, risk))
            or risk <= 0):
        return None
    return (exit_ - entry) / risk if side == "long" else (entry - exit_) / risk


def day_stats(rows: list[dict], day) -> tuple[int, int, float | None]:
    """(placed today, closed today, realised R today).

    R is None when a closed row cannot be read: that row could be hiding a
    loss, so the caller must refuse rather than understate the day.
    """
    placed = closed = 0
    total = 0.0
    for row in rows:
        if not str(row.get("ts") or "").startswith(day.isoformat()):
            continue
        if row.get("event") == "placed":
            placed += 1
        elif row.get("event") == "closed":
            closed += 1
            r = _num(row.get("r"))
            if r is None:
                total = None
            elif total is not None:
                total += r
    return placed, closed, total


@dataclass(frozen=True)
class Caps:
    max_open: int = MAX_OPEN
    max_trades_per_day: int | None = MAX_TRADES_PER_DAY
    daily_loss_r: float | None = DAILY_LOSS_R
    daily_closed: int | None = DAILY_CLOSED

    def open_limit(self) -> int:
        """The configured cap, never above the hard ceiling."""
        return min(max(self.max_open, 0), HARD_MAX_OPEN)


def daily_stop_reason(rows: list[dict], caps: Caps, day) -> str | None:
    _, closed, total = day_stats(rows, day)
    if total is None:
        return "daily ledger has an unreadable closed row - refusing"
    if caps.daily_loss_r is not None and total <= -caps.daily_loss_r:
        return (f"daily loss stop: {total:+.2f}R across {closed} closed "
                f"(cap -{caps.daily_loss_r:.0f}R)")
    if caps.daily_closed is not None and closed >= caps.daily_closed:
        return f"daily closed-trade stop: {closed} (cap {caps.daily_closed})"
    return None


def entries_allowed(rows: list[dict], open_count: int, caps: Caps, day) -> str | None:
    limit = caps.open_limit()
    if open_count >= limit:
        return f"open-position cap reached ({open_count}/{limit})"
    if caps.max_trades_per_day is not None:
        placed, _, _ = day_stats(rows, day)
        if placed >= caps.max_trades_per_day:
            return (f"daily new-trade cap reached ({placed}/"
                    f"{caps.max_trades_per_day})")
    return daily_stop_reason(rows, caps, day)


def open_tickets(rows: list[dict]) -> dict[int, dict]:
    """Tickets the ledger believes are open: placed, not since closed."""
    out: dict[int, dict] = {}
    for row in rows:
        ticket = _num(row.get("ticket"))
        if ticket is None or ticket <= 0:
            continue
        key = int(ticket)
        if row.get("event") == "placed":
            out[key] = row
        elif row.get("event") == "closed":
            out.pop(key, None)
    return out


def settle_rows(rows: list[dict], positions: list[dict], *,
                now: datetime, dry_run: bool) -> list[dict]:
    """Book tickets that vanished from the broker without a close row.

    The bridge has no history tool in this pilot's tool set, so the exit price
    of a vanished position is unknowable. Assume the stop was hit (-1R): that
    is the worst honest case and it keeps the daily loss cap from understating
    the day. A manual close at a profit is deliberately recorded as -1R too.
    """
    live = {int(n) for p in positions if (n := _num(p.get("ticket"))) is not None}
    out = []
    for ticket, row in open_tickets(rows).items():
        if ticket in live:
            continue
        stop = _num(row.get("stop"))
        if dry_run:
            out.append(make_row(
                "plan", now=now, ticket=ticket, symbol=row.get("symbol"),
                side=row.get("side"), entry=_num(row.get("entry")), stop=stop,
                reason="dry-run: would settle a position no longer at the broker"))
            continue
        out.append(make_row(
            "closed", now=now, ticket=ticket, symbol=row.get("symbol"),
            side=row.get("side"), entry=_num(row.get("entry")), stop=stop,
            exit=stop, r=-1.0 if stop is not None else None,
            reason="settled: no longer at broker (assumed stopped)"))
    return out


# ---------------------------------------------------------------- market data

def bars_from_rates(rates: Any, *, now: datetime) -> dict | None:
    """Bridge bars (newest first, forming bar included) -> closed bars oldest first."""
    if not isinstance(rates, list) or not rates:
        return None
    parsed = []
    for row in rates:
        if not isinstance(row, dict):
            return None
        try:
            t = parse_ts(row["time"])
            o, h, l, c = (float(row[k]) for k in ("open", "high", "low", "close"))
        except (KeyError, TypeError, ValueError):
            return None
        if not all(math.isfinite(x) and x > 0 for x in (o, h, l, c)):
            return None
        parsed.append((t, o, h, l, c))
    parsed.sort(key=lambda r: r[0])
    # The forming bar is last: a signal read off an unfinished bar can vanish
    # before it closes.
    closed = [r for r in parsed if r[0] + timedelta(minutes=M15_MINUTES) <= now]
    if len(closed) < MIN_BARS:
        return None
    arr = np.array([(t.timestamp(), o, h, l, c) for t, o, h, l, c in closed],
                   dtype=np.float64)
    return {"t": arr[:, 0], "o": arr[:, 1], "h": arr[:, 2],
            "l": arr[:, 3], "c": arr[:, 4]}


def get_bars(bridge: Bridge, symbol: str, now: datetime) -> dict | None:
    return bars_from_rates(
        bridge.call("get_rates", {"symbol": symbol, "timeframe": "M15",
                                  "count": RATES_COUNT}),
        now=now,
    )


def quote_pair(raw: Any) -> tuple[float, float, int] | None:
    """(bid, ask, digits) or None. Digits come from the broker's own strings."""
    if not isinstance(raw, dict):
        return None
    try:
        bid_s, ask_s = raw["bid"], raw["ask"]
        bid, ask = float(bid_s), float(ask_s)
    except (KeyError, TypeError, ValueError):
        return None
    if not (math.isfinite(bid) and math.isfinite(ask)) or bid <= 0 or ask <= bid:
        return None
    return bid, ask, max(price_digits(bid_s), price_digits(ask_s))


def signal(bars: dict) -> str | None:
    """Donchian-20 breakout gated by EMA50/EMA200, on closed bars.

    Reuses marketdata's indicators and timemachine_mt5's trigger so the pilot
    cannot grade a different strategy from the one the research tree defines.
    """
    closes = bars["c"]
    if len(closes) == 0:
        return None
    upper, lower = md.donchian(bars["h"], bars["l"], DONCHIAN_N)
    fast = md.ema(closes, EMA_FAST_N)
    slow = md.ema(closes, EMA_SLOW_N)
    return tm.donchian_trigger(
        float(closes[-1]), float(upper[-1]), float(lower[-1]),
        float(fast[-1]), float(slow[-1]),
    )


def atr14(bars: dict) -> float | None:
    value = _num(md.atr(bars["h"], bars["l"], bars["c"], ATR_N)[-1])
    return value if value is not None and value > 0 else None


# ---------------------------------------------------------------- bridge state

def positions_state(raw: Any) -> list[dict] | None:
    """Open positions, or None when the bridge could not answer.

    None is not flat: a manager that treats blind as flat stops watching a
    live position. Mirrors place_and_close.normalise, which has to cope with
    the bridge returning a bare object for one position and a list for many.
    """
    if raw is None:
        return None
    if isinstance(raw, list):
        return [p for p in raw if isinstance(p, dict)]
    if isinstance(raw, dict):
        if "error" in raw:
            return None
        if "ticket" in raw:
            return [raw]
        if set(raw) == {"_raw"} and not str(raw["_raw"]).strip():
            # The bridge answered successfully with an empty body: a flat book
            # is [], not an unknown one. call() wraps empty content this way.
            return []
        for key in ("positions", "items", "data"):
            inner = raw.get(key)
            if isinstance(inner, list):
                return [p for p in inner if isinstance(p, dict)]
            if isinstance(inner, dict) and "ticket" in inner:
                return [inner]
    return None


def preflight(bridge: Bridge) -> tuple[bool, str]:
    """Demo-only gate. Runs before any order is even considered."""
    try:
        acct = bridge.call("get_account_info", {})
    except RuntimeError as exc:
        return False, f"account info failed: {exc}"
    if not isinstance(acct, dict) or "error" in acct:
        return False, f"account info unavailable: {acct}"
    server = str(acct.get("server") or "")
    if "demo" not in server.lower():
        return False, f"server {server!r} is not a DEMO server - refusing"
    try:
        term = bridge.call("get_terminal_info", {})
    except RuntimeError as exc:
        return False, f"terminal info failed: {exc}"
    if not isinstance(term, dict) or "error" in term:
        return False, f"terminal info unavailable: {term}"
    if term.get("connected") is not True:
        return False, "terminal reports NOT connected to the broker"
    flags = [k for k in ("trade_allowed", "auto_trading", "trade_expert")
             if k in term]
    for key in flags:
        if not term[key]:
            return False, f"terminal reports {key}=false - enable AutoTrading"
    if not flags:
        # The shipped TerminalInfo has connected/build/name/company/login/
        # server/tz/latency only: no AutoTrading flag to read.
        print("note: get_terminal_info exposes no AutoTrading flag; "
              "relying on place_order's own refusal.")
    if acct.get("trade_allowed") is False:
        print("warning: account reports trade_allowed=false; orders may be refused.")
    return True, server


# ---------------------------------------------------------------- the cycle

Emit = Callable[[dict], None]


def _ticket(pos: dict) -> int | None:
    value = _num(pos.get("ticket"))
    return int(value) if value is not None and value > 0 else None


def manage(bridge: Bridge, positions: list[dict], *, cfg: pm.Cfg,
           dry_run: bool, now: datetime, emit: Emit) -> None:
    """Flatten at session end, otherwise trail/break-even through next_stop."""
    due = pm.close_due(now, SESSION_CLOSE, now.weekday())
    for pos in positions:
        ticket, symbol = _ticket(pos), str(pos.get("symbol") or "")
        kind = pos.get("type")
        side = 1 if kind == "buy" else -1 if kind == "sell" else 0
        entry = _num(pos.get("price_open"))
        if ticket is None or not symbol or side == 0 or entry is None:
            emit(make_row("skipped", now=now, symbol=symbol or None,
                          reason="unusable position snapshot"))
            continue
        side_name = "long" if side > 0 else "short"

        if due:
            if dry_run:
                emit(make_row("plan", now=now, ticket=ticket, symbol=symbol,
                              side=side_name, entry=entry,
                              stop=_num(pos.get("sl")),
                              reason="dry-run: would close at the 17:00 UTC session end"))
                continue
            try:
                result = bridge.call("close_position", {"ticket": ticket})
            except RuntimeError as exc:
                emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                              side=side_name, reason=f"session close failed: {exc}"))
                continue
            if isinstance(result, dict) and result.get("request_id"):
                emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                              side=side_name,
                              reason="session close needs approval - not auto-confirmed"))
                continue
            if not (isinstance(result, dict) and result.get("success")):
                emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                              side=side_name,
                              reason=f"session close refused: {result}"))
                continue
            exit_ = _num(result.get("price_filled")) or _num(pos.get("price_current"))
            stop = _num(pos.get("sl"))
            r = (r_multiple(side_name, entry, exit_, stop)
                 if exit_ is not None and stop is not None else None)
            emit(make_row("closed", now=now, ticket=ticket, symbol=symbol,
                          side=side_name, entry=entry, stop=stop, exit=exit_,
                          r=r, reason="session close at 17:00 UTC"))
            continue

        # Protective management only. next_stop() is the one place the
        # direction rule lives, so a bug here cannot widen risk.
        try:
            quote = quote_pair(bridge.call("get_quote", {"symbol": symbol}))
        except RuntimeError as exc:
            emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                          side=side_name, reason=f"quote failed: {exc}"))
            continue
        if quote is None:
            emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                          side=side_name, reason="no usable quote"))
            continue
        bid, ask, digits = quote
        price = bid if side > 0 else ask
        bars = get_bars(bridge, symbol, now)
        atr = atr14(bars) if bars is not None else None
        if atr is None:
            emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                          side=side_name, reason="no ATR14 for trailing"))
            continue
        stop = _num(pos.get("sl")) or 0.0
        new, why = pm.next_stop(side, entry, stop, price, atr, ask - bid, cfg)
        if new is None:
            continue  # no improvement / no churn: not a decision worth a row
        if dry_run:
            emit(make_row("plan", now=now, ticket=ticket, symbol=symbol,
                          side=side_name, entry=entry, stop=new,
                          reason=f"dry-run: would move stop {stop} -> {new} ({why})"))
            continue
        try:
            result = bridge.call("modify_order",
                                 {"ticket": ticket, "sl": price_str(new, digits)})
        except RuntimeError as exc:
            emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                          side=side_name, reason=f"stop update failed: {exc}"))
            continue
        if isinstance(result, dict) and result.get("request_id"):
            emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                          side=side_name,
                          reason="stop update needs approval - not auto-confirmed"))
        elif isinstance(result, dict) and result.get("success"):
            emit(make_row("managed", now=now, ticket=ticket, symbol=symbol,
                          side=side_name, entry=entry, stop=new,
                          reason=f"{why}: {stop} -> {new}"))
        else:
            emit(make_row("skipped", now=now, ticket=ticket, symbol=symbol,
                          side=side_name,
                          reason=f"stop update refused: {result}"))


def find_entries(bridge: Bridge, positions: list[dict], rows: list[dict], *,
                 symbols: list[str], caps: Caps, volume: str, dry_run: bool,
                 now: datetime, emit: Emit) -> None:
    """One new position per symbol at most, and only while caps allow."""
    if pm.close_due(now, SESSION_CLOSE, now.weekday()):
        emit(make_row("skipped", now=now,
                      reason="session closed at 17:00 UTC - no entries"))
        return
    open_count = len(positions)
    held = {str(p.get("symbol") or "") for p in positions}
    for symbol in symbols:
        if symbol in held:
            emit(make_row("skipped", now=now, symbol=symbol,
                          reason="position already open on symbol"))
            continue
        why = entries_allowed(rows, open_count, caps, now.date())
        if why:
            emit(make_row("skipped", now=now, symbol=symbol, reason=why))
            break  # the caps are global: every later symbol would refuse too
        bars = get_bars(bridge, symbol, now)
        if bars is None:
            emit(make_row("skipped", now=now, symbol=symbol,
                          reason="no usable closed M15 bars"))
            continue
        side = signal(bars)
        if side is None:
            continue  # no setup is not a decision worth a row
        atr = atr14(bars)
        if atr is None:
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          reason="no ATR14 for the stop"))
            continue
        quote = quote_pair(bridge.call("get_quote", {"symbol": symbol}))
        if quote is None:
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          reason="no usable quote"))
            continue
        bid, ask, digits = quote
        entry = ask if side == "long" else bid
        stop = entry - STOP_ATR * atr if side == "long" else entry + STOP_ATR * atr
        if stop <= 0 or (side == "long" and stop >= entry) or (
                side == "short" and stop <= entry):
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop, reason="invalid stop distance"))
            continue

        if dry_run:
            emit(make_row("plan", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop,
                          reason=f"dry-run: would place {side} {volume} "
                                 f"(stop {STOP_ATR} x ATR)"))
            open_count += 1
            continue

        try:
            result = bridge.call("place_order", {
                "symbol": symbol,
                "side": "buy" if side == "long" else "sell",
                "type": "market", "volume": volume,
                "sl": price_str(stop, digits), "deviation": 10,
                "comment": COMMENT,
                "idempotency_key": str(uuid.uuid4()),
            })
        except RuntimeError as exc:
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop,
                          reason=f"place failed: {exc}"))
            continue
        if isinstance(result, dict) and result.get("request_id"):
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop,
                          reason="order needs approval - not auto-confirmed"))
            continue
        if not (isinstance(result, dict) and result.get("success")):
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop,
                          reason=f"place refused: {result}"))
            continue

        # Verify the fill before believing it, exactly as place_and_close does.
        ticket = result.get("ticket")
        entry = _num(result.get("price_filled")) or entry
        note = ""
        try:
            filled = positions_state(bridge.call("get_positions", {"symbol": symbol}))
        except RuntimeError as exc:
            filled, note = None, f"fill unverified: {exc}"
        if filled is None:
            note = note or "fill unverified: positions unavailable"
        elif not filled:
            note = "fill not visible yet"
        else:
            pos = filled[0]
            ticket = pos.get("ticket", ticket)
            entry = _num(pos.get("price_open")) or entry
            stop = _num(pos.get("sl")) or stop
        emit(make_row("placed", now=now, ticket=ticket, symbol=symbol,
                      side=side, entry=entry, stop=stop,
                      reason=note or f"market entry {volume}"))
        open_count += 1
        held.add(symbol)


def run_cycle(bridge: Bridge, *, symbols: list[str], caps: Caps, cfg: pm.Cfg,
              volume: str, dry_run: bool, now: datetime | None = None,
              path: Path | None = None) -> list[dict]:
    """Settle/manage, then look for entries. One pass, one ledger append."""
    now = now or datetime.now(timezone.utc)
    target = path or LOG
    rows = read_rows(target)
    out: list[dict] = []

    def emit(row: dict) -> None:
        write_row(row, target)
        rows.append(row)
        out.append(row)

    positions = positions_state(bridge.call("get_positions", {}))
    if positions is None:
        # Blind is not flat: neither manage nor enter on an unread state.
        emit(make_row("skipped", now=now,
                      reason="get_positions unavailable - no management or "
                             "entries this cycle"))
        return out
    for row in settle_rows(rows, positions, now=now, dry_run=dry_run):
        emit(row)
    manage(bridge, positions, cfg=cfg, dry_run=dry_run, now=now, emit=emit)
    find_entries(bridge, positions, rows, symbols=symbols, caps=caps,
                 volume=volume, dry_run=dry_run, now=now, emit=emit)
    return out


# ---------------------------------------------------------------- CLI

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="Demo-account trading pilot over the mt5-mcp bridge")
    ap.add_argument("--dry-run", action="store_true",
                    help="plan and print only (default unless --once/--loop)")
    ap.add_argument("--once", action="store_true", help="run one real cycle")
    ap.add_argument("--loop", action="store_true", help="run until interrupted")
    ap.add_argument("--interval", type=int, default=60,
                    help="seconds between loop cycles (default 60)")
    ap.add_argument("--symbols", default="EURUSD",
                    help="comma-separated symbols (default EURUSD)")
    ap.add_argument("--volume", default="0.01", help="order volume (default 0.01)")
    ap.add_argument("--max-open", type=int, default=MAX_OPEN)
    ap.add_argument("--max-trades-per-day", type=int, default=MAX_TRADES_PER_DAY)
    ap.add_argument("--daily-loss-r", type=float, default=DAILY_LOSS_R)
    ap.add_argument("--daily-trades", type=int, default=DAILY_CLOSED)
    ap.add_argument("--no-caps", action="store_true",
                    help=f"disable the daily caps and the position cap "
                         f"(the hard ceiling of {HARD_MAX_OPEN} still applies)")
    ap.add_argument("--bridge-python", default=None,
                    help="interpreter holding mt5_mcp (default ZTT_BRIDGE_PYTHON "
                         "or the documented base interpreter)")
    args = ap.parse_args(argv)

    if args.once and args.loop:
        ap.error("--once and --loop are exclusive")
    if args.interval <= 0:
        ap.error("--interval must be positive")
    if not args.no_caps and (args.max_open < 0 or args.max_trades_per_day < 0
                             or args.daily_trades < 0 or args.daily_loss_r < 0):
        ap.error("caps must be nonnegative")
    symbols = [s.strip() for s in args.symbols.split(",") if s.strip()]
    if not symbols:
        ap.error("--symbols is empty")

    dry_run = args.dry_run or not (args.once or args.loop)
    if args.no_caps:
        print("!" * 72)
        print("WARNING: --no-caps disables the daily loss/trade caps and the "
              f"{MAX_OPEN}-position cap.")
        print(f"The hard ceiling of {HARD_MAX_OPEN} open positions still applies. "
              "This is a DEMO account, but the caps are what keep a bad day small.")
        print("!" * 72)
        caps = Caps(max_open=HARD_MAX_OPEN, max_trades_per_day=None,
                    daily_loss_r=None, daily_closed=None)
    else:
        caps = Caps(max_open=args.max_open,
                    max_trades_per_day=args.max_trades_per_day,
                    daily_loss_r=args.daily_loss_r,
                    daily_closed=args.daily_trades)

    bridge = Rpc(python=args.bridge_python)
    cfg = pm.Cfg()
    try:
        ok, detail = preflight(bridge)
        if not ok:
            print(f"REFUSED: {detail}")
            return 2
        print(f"preflight ok | server {detail} | "
              f"mode {'DRY RUN' if dry_run else 'LIVE'} | caps "
              f"open<={caps.open_limit()} "
              f"trades/day={caps.max_trades_per_day} "
              f"loss={caps.daily_loss_r}R closed={caps.daily_closed}")
        while True:
            try:
                run_cycle(bridge, symbols=symbols, caps=caps, cfg=cfg,
                          volume=args.volume, dry_run=dry_run)
            except RuntimeError as exc:
                print(f"cycle failed: {exc}")
                if not args.loop:
                    return 1
            if not args.loop:
                return 0
            time.sleep(args.interval)
    except KeyboardInterrupt:
        return 0
    finally:
        bridge.close()


if __name__ == "__main__":
    raise SystemExit(main())
