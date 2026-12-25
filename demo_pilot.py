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
    act while the kill switch is set, or open a position the account risk
    budget (``risk_budget.entry_refusal``) refuses or cannot establish,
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
import queue
import subprocess
import threading
import time
import uuid
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Protocol

import numpy as np

import kill_switch
import marketdata as md
import position_manager as pm
import risk_budget
import timemachine_mt5 as tm

HERE = Path(__file__).resolve().parent
LOG = HERE / "demo_pilot.jsonl"

# The bridge package may live outside the venv that runs this file, so the
# interpreter is a deployment fact, never a path in the repository:
#   set ZTT_BRIDGE_PYTHON=<interpreter that can import mt5_mcp>
# Falls back to `python` on PATH, which is right when the bridge is installed
# alongside the pilot's own dependencies.
DEFAULT_BRIDGE_PYTHON = "python"
BRIDGE_MODULE = "mt5_mcp"

M15_MINUTES = 15
RATES_COUNT = 400
MIN_BARS = 210  # EMA200 needs 200 closed bars before a signal means anything

# The strategy's shape, not a preference: another period would silently grade
# a different hypothesis than the one the research tree defines, so these stay
# constants (timemachine_mt5 owns the same numbers).
DONCHIAN_N = 20
EMA_FAST_N = 50
EMA_SLOW_N = 200
ATR_N = 14

# Trading defaults. Each is a CLI option; the constants are the defaults so a
# bare call keeps today's behaviour:
#   --atr-k, --session-open, --session-close, --symbols, --volume,
#   --max-open, --max-trades-per-day, --daily-loss-r, --daily-trades
STOP_ATR = 1.5
SESSION_OPEN = "05:00"
SESSION_CLOSE = "17:00"
DEFAULT_SYMBOLS = "EURUSD"
DEFAULT_VOLUME = "0.01"
COMMENT = "ztt-demo-pilot"

# Safe-by-default caps. The owner asked for none; code stays safe anyway.
MAX_OPEN = 2
MAX_TRADES_PER_DAY = 3
DAILY_LOSS_R = 3.0
DAILY_CLOSED = 5
HARD_MAX_OPEN = 5  # invariant: even --no-caps may not exceed this

EVENTS = ("plan", "placed", "skipped", "managed", "closed")
FIELDS = ("ts", "event", "ticket", "symbol", "side", "entry", "stop", "exit", "r",
          "reason")


class BridgeLost(RuntimeError):
    """No answer: silent, closed or dead. For an order, the outcome is UNKNOWN, not "refused"."""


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
        # readline() blocks, so a deadline checked between reads never fires on
        # a silent bridge. Readers own the pipes; req() waits on a queue. stderr
        # is drained too: a full pipe would block the bridge itself.
        self._lines: queue.Queue[str | None] = queue.Queue()
        self._errors: deque[str] = deque(maxlen=20)
        threading.Thread(target=self._read_stdout, daemon=True).start()
        threading.Thread(target=self._read_stderr, daemon=True).start()
        try:
            self.req("initialize", {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "ztt-demo-pilot", "version": "1.0"},
            })
            self.notify("notifications/initialized", {})
        except BaseException:
            self.close()  # the loop retries: a failed start must not leave a child
            raise

    def _read_stdout(self) -> None:
        try:
            for line in self._stdout or ():
                self._lines.put(line)
        except (OSError, ValueError):
            pass  # closed under us: reported as end of stream below
        self._lines.put(None)

    def _read_stderr(self) -> None:
        try:
            for line in self.p.stderr or ():
                self._errors.append(line)
        except (OSError, ValueError):
            pass

    def _send(self, obj: dict) -> None:
        assert self._stdin is not None
        try:
            self._stdin.write(json.dumps(obj) + "\n")
            self._stdin.flush()
        except (OSError, ValueError) as exc:
            raise BridgeLost(f"bridge pipe closed: {exc}") from exc

    def notify(self, method: str, params: dict) -> None:
        self._send({"jsonrpc": "2.0", "method": method, "params": params})

    def req(self, method: str, params: dict, timeout: float = 120) -> dict:
        self._id += 1
        mid = self._id
        self._send({"jsonrpc": "2.0", "id": mid, "method": method, "params": params})
        deadline = time.monotonic() + timeout
        while (left := deadline - time.monotonic()) > 0:
            try:
                line = self._lines.get(timeout=left)
            except queue.Empty:
                break
            if line is None:
                self._lines.put(None)  # stays closed for the next caller
                err = "".join(self._errors)[:500]
                raise BridgeLost(f"server closed during {method}; stderr={err}")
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
        raise BridgeLost(f"no answer to {method} within {timeout:g}s")

    def call(self, tool: str, args: dict) -> Any:
        r = self.req("tools/call", {"name": tool, "arguments": args})
        text = "".join(c.get("text", "") for c in r.get("content", [])
                       if c.get("type") == "text")
        try:
            val = json.loads(text)
        except json.JSONDecodeError:
            streamed = _stream_json(text)
            val = {"_raw": text} if streamed is None else streamed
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


# ---------------------------------------------------------------- the session
#
# The entry session is a parameter (--session-open/--session-close), but its
# shape is not: HH:MM in UTC, open before close, start inclusive, end exclusive,
# the same acceptance run_funnel.in_window uses.

def parse_hhmm(value: str) -> int:
    """Minutes since midnight from HH:MM; raises ValueError otherwise."""
    try:
        hh, mm = (int(x) for x in value.split(":"))
        if not (0 <= hh < 24 and 0 <= mm < 60):
            raise ValueError
    except (TypeError, ValueError):
        raise ValueError(f"invalid time {value!r}; expected HH:MM") from None
    return hh * 60 + mm


def session_bounds(open_at: str, close_at: str) -> tuple[int, int]:
    """(open, close) in minutes; an empty or inverted session is refused."""
    lo, hi = parse_hhmm(open_at), parse_hhmm(close_at)
    if lo >= hi:
        raise ValueError(f"session must open before it closes ({open_at}-{close_at})")
    return lo, hi


def session_refusal(now: datetime, open_at: str, close_at: str) -> str | None:
    """Why a new entry is refused right now, or None inside the session.

    The close half stays pm.close_due so management and entry can never
    disagree about the session end; the open half is the pilot's own gate.
    """
    if pm.close_due(now, close_at, now.weekday()):
        return f"session closed at {close_at} UTC - no entries"
    lo, _ = session_bounds(open_at, close_at)
    if now.hour * 60 + now.minute < lo:
        return f"session opens at {open_at} UTC - no entries"
    return None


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


UNKNOWN_ORDER = "order outcome unknown"


def unresolved_orders(rows: list[dict]) -> dict[str, dict]:
    """Orders sent whose outcome was never seen, by symbol."""
    out: dict[str, dict] = {}
    for row in rows:
        symbol = str(row.get("symbol") or "")
        if str(row.get("reason") or "").startswith(UNKNOWN_ORDER):
            out[symbol] = row
        elif row.get("event") == "placed":
            out.pop(symbol, None)
    return out


def day_stats(rows: list[dict], day) -> tuple[int, int, float | None]:
    """(placed today, closed today, realised R today).

    R is None when a closed row cannot be read: that row could be hiding a
    loss, so the caller must refuse rather than understate the day.

    An order whose answer never came counts as a trade at -1R until the broker
    shows its position: it may have filled and stopped out between two reads.
    """
    placed = closed = 0
    total: float | None = 0.0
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
    waiting = sum(str(row.get("ts") or "").startswith(day.isoformat())
                  for row in unresolved_orders(rows).values())
    return placed + waiting, closed, None if total is None else total - waiting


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


# ---------------------------------------------------------------- the ladder
#
# The adaptive cap ladder (--adaptive, off by default): position and daily
# trade caps follow realised R instead of a fixed number. Fibonacci is used
# ONLY as the rung spacing here. It is not a retracement entry, a target or
# any other strategy rule - adding one would be a different hypothesis and
# would need its own forward measurement first.

LADDER = (1, 2, 3, 5, 8)


def _rung_index(level: int) -> int:
    """Index of the highest rung at or below level, kept inside the ladder."""
    index = 0
    for i, rung in enumerate(LADDER):
        if level >= rung:
            index = i
    return index


def next_level(level: int, cumulative_R: float, peak_R: float,
               up_at: float = 2.0, down_at: float = 1.0) -> int:
    """One ladder step: grow at most one rung, shrink by whole drawdown units.

    Asymmetric on purpose - a drawdown check wins over a growth check in the
    same call. ``peak_R`` is the running maximum of realised R, so the
    drawdown is measured from the best point ever reached. A negative
    cumulative R is real data (the account is down), not garbage: it still
    drives the drawdown. Only non-finite cumulative/peak R hold the level.
    """
    if not (math.isfinite(cumulative_R) and math.isfinite(peak_R)):
        return level  # garbage never moves the ladder
    if level < LADDER[0]:
        return level  # already off the bottom of the ladder
    if not all(math.isfinite(v) and v > 0 for v in (up_at, down_at)):
        return level
    index = _rung_index(level)
    drawdown = peak_R - cumulative_R
    if drawdown >= down_at:
        index = max(0, index - int(drawdown // down_at))
    elif cumulative_R >= 0 and cumulative_R >= (level + 1) * up_at:
        index = min(len(LADDER) - 1, index + 1)
    return LADDER[index]


def ladder_caps(level: int, base: Caps) -> Caps:
    """The caps for one rung; the daily loss stops stay the base's fixed values.

    Growth is capped, not the size of a bad day: ``level`` moves the position
    and new-trade caps only, never the daily loss or closed-trade stops.
    """
    return Caps(max_open=min(level, HARD_MAX_OPEN),
                max_trades_per_day=level,
                daily_loss_r=base.daily_loss_r,
                daily_closed=base.daily_closed)


def realized_r(rows: list[dict]) -> tuple[float, float] | None:
    """(cumulative, peak) realised R over closed rows; None if one is unreadable.

    The peak is the running maximum of the cumulative sum, so a drawdown is
    measured from the best point ever reached. An unreadable close row could
    hide a loss, so the caller holds the ladder rather than guess.
    """
    total = peak = 0.0
    for row in rows:
        if row.get("event") != "closed":
            continue
        r = _num(row.get("r"))
        if r is None:
            return None
        total += r
        peak = max(peak, total)
    return total, peak


def current_level(rows: list[dict]) -> int:
    """The last level the ledger recorded, else the first rung."""
    for row in reversed(rows):
        if row.get("event") == "level":
            value = _num(row.get("level"))
            if value is not None:
                return max(LADDER[0], min(int(value), LADDER[-1]))
    return LADDER[0]


def level_row(now: datetime, *, level: int, from_level: int,
              reason: str) -> dict:
    """The ladder's own log row - not a trade row, so it has its own shape."""
    return {"ts": now.astimezone(timezone.utc).isoformat(timespec="seconds"),
            "event": "level", "level": level, "from": from_level,
            "reason": reason}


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

def _stream_json(text: str) -> list | None:
    """Concatenated JSON values -> a list, or None if the text is anything else.

    The bridge answers get_rates with one pretty-printed object per bar, back to
    back, not a JSON array. json.loads refuses that, and the pilot then saw an
    empty book for every symbol. Only a fully decodable stream is accepted.
    """
    dec, out, idx = json.JSONDecoder(), [], 0
    text = text.strip()
    if not text:
        return None
    while idx < len(text):
        try:
            obj, idx = dec.raw_decode(text, idx)
        except ValueError:
            return None
        out.append(obj)
        while idx < len(text) and text[idx].isspace():
            idx += 1
    return out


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
           dry_run: bool, now: datetime, emit: Emit,
           session_close: str = SESSION_CLOSE,
           rows: list[dict] | None = None) -> None:
    """Flatten at session end, otherwise trail/break-even through next_stop."""
    due = pm.close_due(now, session_close, now.weekday())
    placed = open_tickets(rows or [])

    def frozen() -> bool:
        killed = kill_switch.active()
        if killed:
            emit(make_row("skipped", now=now, reason=f"kill switch: {killed}"))
        return killed is not None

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
                              reason=f"dry-run: would close at the {session_close} UTC session end"))
                continue
            if frozen():
                return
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
            # 1R is the distance risked at entry. The broker's current stop has
            # been trailed: at break-even it makes R unreadable, beyond it R is
            # inflated, and the daily stop and the ladder both read this number.
            stop = _num(placed.get(ticket, {}).get("stop"))
            if stop is None:
                stop = _num(pos.get("sl"))
            r = (r_multiple(side_name, entry, exit_, stop)
                 if exit_ is not None and stop is not None else None)
            emit(make_row("closed", now=now, ticket=ticket, symbol=symbol,
                          side=side_name, entry=entry, stop=stop, exit=exit_,
                          r=r, reason=f"session close at {session_close} UTC"))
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
        if frozen():
            return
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


# Why an entry is refused by the account risk budget, or None when it fits.
Budget = Callable[[str, str, float, float, float], str | None]

def bridge_account(bridge: Bridge) -> tuple[str, str] | None:
    """(login, server) the bridge trades on, or None if it will not say."""
    acct = bridge.call("get_account_info", {})
    if not isinstance(acct, dict):
        return None
    login = acct.get("login")
    if not login:  # some bridge versions report it on the terminal instead
        term = bridge.call("get_terminal_info", {})
        login = term.get("login") if isinstance(term, dict) else None
    server = acct.get("server")
    return (str(login), str(server).lower()) if login and server else None


def account_budget(symbol: str, side: str, volume: float, entry: float,
                   stop: float, traded: tuple[str, str] | None) -> str | None:
    """The real budget check: read-only terminal facts, refuse on any doubt.

    ``traded`` is the account the bridge sends orders to. The facts come from
    whichever terminal answers this process, so both must be the same account.
    """
    try:
        positions, infos, account = risk_budget._load(symbol)
    except Exception as exc:  # any unread fact is an unknown book
        return f"account book unreadable ({type(exc).__name__}: {exc})"
    server = str(getattr(account, "server", "") or "")
    if "demo" not in server.lower():
        return f"terminal account {server!r} is not a DEMO account"
    if getattr(account, "trade_mode", None) != 0:  # MT5: 0 = demo, 1 = contest, 2 = real
        return "the terminal does not report a demo trade mode"
    if traded is None or traded != (str(getattr(account, "login", "")), server.lower()):
        return "the terminal read here is not the account the bridge trades on"
    return risk_budget.entry_refusal(positions, infos, account, symbol=symbol,
                                     side=side, volume=volume, entry=entry,
                                     stop=stop)


def order_key(symbol: str, side: str, bar_time: float) -> str:
    """One key per signal bar, so a retry cannot become a second order."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL,
                          f"{COMMENT}/{symbol}/{side}/{int(bar_time)}"))


def adopt_unknown_orders(rows: list[dict], positions: list[dict], *,
                         now: datetime) -> list[dict]:
    """Book a fill whose answer never arrived, so the caps can see it."""
    waiting = unresolved_orders(rows)
    known = open_tickets(rows)
    out = []
    for pos in positions:
        row, ticket = waiting.get(str(pos.get("symbol") or "")), _ticket(pos)
        side = {"buy": "long", "sell": "short"}.get(str(pos.get("type")))
        if row is None or ticket is None or ticket in known or side != row.get("side"):
            continue
        out.append(make_row("placed", now=now, ticket=ticket,
                            symbol=row["symbol"], side=side,
                            entry=_num(pos.get("price_open")) or _num(row.get("entry")),
                            stop=_num(row.get("stop")),
                            reason="found at broker after an unanswered order"))
    return out


def find_entries(bridge: Bridge, positions: list[dict], rows: list[dict], *,
                 symbols: list[str], caps: Caps, volume: str, dry_run: bool,
                 now: datetime, emit: Emit,
                 atr_k: float = STOP_ATR, session_open: str = SESSION_OPEN,
                 session_close: str = SESSION_CLOSE,
                 budget: Budget | None = None) -> None:
    """One new position per symbol at most, and only while caps allow."""
    refusal = session_refusal(now, session_open, session_close)
    if refusal:
        emit(make_row("skipped", now=now, reason=refusal))
        return
    open_count = len(positions)
    held = {str(p.get("symbol") or "") for p in positions}
    for symbol in symbols:
        if symbol in held:
            emit(make_row("skipped", now=now, symbol=symbol,
                          reason="position already open on symbol"))
            continue
        lost = unresolved_orders(rows).get(symbol)
        if lost and str(lost.get("ts") or "").startswith(now.date().isoformat()):
            emit(make_row("skipped", now=now, symbol=symbol,
                          reason="an earlier order on this symbol is unresolved today"))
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
        # One entry per signal bar. A position stopped out within the bar would
        # otherwise reuse its idempotency key and replay the old answer.
        bar_closed = float(bars["t"][-1]) + M15_MINUTES * 60
        if any(row.get("event") == "placed" and row.get("symbol") == symbol
               and parse_ts(row.get("ts")).timestamp() >= bar_closed for row in rows):
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          reason="already entered on this signal bar"))
            continue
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
        stop = entry - atr_k * atr if side == "long" else entry + atr_k * atr
        if stop <= 0 or (side == "long" and stop >= entry) or (
                side == "short" and stop <= entry):
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop, reason="invalid stop distance"))
            continue

        if dry_run:
            emit(make_row("plan", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop,
                          reason=f"dry-run: would place {side} {volume} "
                                 f"(stop {atr_k} x ATR)"))
            open_count += 1
            continue

        lots = _num(volume)
        why = ("unusable order volume" if lots is None or lots <= 0 else
               budget(symbol, side, lots, entry, stop) if budget else
               account_budget(symbol, side, lots, entry, stop, bridge_account(bridge)))
        if why:
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop, reason=f"risk budget: {why}"))
            continue
        killed = kill_switch.active()  # last look: a human may have just set it
        if killed:
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          reason=f"kill switch: {killed}"))
            return
        try:
            result = bridge.call("place_order", {
                "symbol": symbol,
                "side": "buy" if side == "long" else "sell",
                "type": "market", "volume": volume,
                "sl": price_str(stop, digits), "deviation": 10,
                "comment": COMMENT,
                "idempotency_key": order_key(symbol, side, float(bars["t"][-1])),
            })
        except BridgeLost as exc:
            # The order may be live. Stop adding risk; the next cycle reads the
            # book and adopts the position if it is there.
            emit(make_row("skipped", now=now, symbol=symbol, side=side,
                          entry=entry, stop=stop,
                          reason=f"{UNKNOWN_ORDER}: {exc}"))
            return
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
              path: Path | None = None, atr_k: float = STOP_ATR,
              session_open: str = SESSION_OPEN,
              session_close: str = SESSION_CLOSE,
              adaptive: bool = False,
              budget: Budget | None = None) -> list[dict]:
    """Settle/manage, then look for entries. One pass, one ledger append."""
    now = now or datetime.now(timezone.utc)
    target = path or LOG
    rows = read_rows(target)
    out: list[dict] = []

    def emit(row: dict) -> None:
        write_row(row, target)
        rows.append(row)
        out.append(row)

    killed = kill_switch.active()
    if killed:
        # Frozen means nothing is sent. Broker-side stops stay in force.
        emit(make_row("skipped", now=now, reason=f"kill switch: {killed}"))
        return out
    positions = positions_state(bridge.call("get_positions", {}))
    if positions is None:
        # Blind is not flat: neither manage nor enter on an unread state.
        emit(make_row("skipped", now=now,
                      reason="get_positions unavailable - no management or "
                             "entries this cycle"))
        return out
    if not dry_run:
        for row in adopt_unknown_orders(rows, positions, now=now):
            emit(row)
    for row in settle_rows(rows, positions, now=now, dry_run=dry_run):
        emit(row)
    manage(bridge, positions, cfg=cfg, dry_run=dry_run, now=now, emit=emit,
           session_close=session_close, rows=rows)
    if adaptive:
        level = current_level(rows)
        stats = realized_r(rows)
        if stats is not None:
            new_level = next_level(level, *stats)
            if new_level != level:
                emit(level_row(now, level=new_level, from_level=level,
                               reason=f"cumulative {stats[0]:+.2f}R "
                                      f"peak {stats[1]:+.2f}R"))
                level = new_level
        caps = ladder_caps(level, caps)
    find_entries(bridge, positions, rows, symbols=symbols, caps=caps,
                 volume=volume, dry_run=dry_run, now=now, emit=emit,
                 atr_k=atr_k, session_open=session_open,
                 session_close=session_close, budget=budget)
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
    ap.add_argument("--symbols", default=DEFAULT_SYMBOLS,
                    help=f"comma-separated symbols (default {DEFAULT_SYMBOLS})")
    ap.add_argument("--volume", default=DEFAULT_VOLUME,
                    help=f"order volume (default {DEFAULT_VOLUME})")
    ap.add_argument("--atr-k", type=float, default=STOP_ATR,
                    help=f"stop distance in ATR14 multiples (default {STOP_ATR})")
    ap.add_argument("--session-open", default=SESSION_OPEN, metavar="HH:MM",
                    help=f"UTC entry window start, inclusive (default {SESSION_OPEN})")
    ap.add_argument("--session-close", default=SESSION_CLOSE, metavar="HH:MM",
                    help=f"UTC entry window end, exclusive, and flatten time "
                         f"(default {SESSION_CLOSE})")
    ap.add_argument("--max-open", type=int, default=MAX_OPEN)
    ap.add_argument("--max-trades-per-day", type=int, default=MAX_TRADES_PER_DAY)
    ap.add_argument("--daily-loss-r", type=float, default=DAILY_LOSS_R)
    ap.add_argument("--daily-trades", type=int, default=DAILY_CLOSED)
    ap.add_argument("--no-caps", action="store_true",
                    help=f"disable the daily caps and the position cap "
                         f"(the hard ceiling of {HARD_MAX_OPEN} still applies)")
    ap.add_argument("--adaptive", action="store_true",
                    help="derive the open/trade caps from the Fibonacci cap "
                         "ladder over realised R (the daily loss stops still "
                         "apply)")
    ap.add_argument("--bridge-python", default=None,
                    help="interpreter holding mt5_mcp (default ZTT_BRIDGE_PYTHON "
                         "or `python` on PATH)")
    args = ap.parse_args(argv)

    if args.once and args.loop:
        ap.error("--once and --loop are exclusive")
    if args.interval <= 0:
        ap.error("--interval must be positive")
    if not math.isfinite(args.atr_k) or args.atr_k <= 0:
        ap.error("--atr-k must be positive")
    try:
        session_bounds(args.session_open, args.session_close)
    except ValueError as exc:
        ap.error(str(exc))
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

    killed = kill_switch.active()
    if killed:
        print(f"KILLED {killed}")
        return kill_switch.EXIT_KILLED
    bridge: Bridge = Rpc(python=args.bridge_python)
    cfg = pm.Cfg()
    try:
        ok, detail = preflight(bridge)
        if not ok:
            print(f"REFUSED: {detail}")
            return 2
        print(f"preflight ok | server {detail} | "
              f"mode {'DRY RUN' if dry_run else 'LIVE'} | session "
              f"{args.session_open}-{args.session_close}Z atr-k {args.atr_k} | caps "
              f"open<={caps.open_limit()} "
              f"trades/day={caps.max_trades_per_day} "
              f"loss={caps.daily_loss_r}R closed={caps.daily_closed}"
              f"{' | adaptive ladder' if args.adaptive else ''}")
        connected = True
        while True:
            killed = kill_switch.active()
            if killed:
                print(f"KILLED {killed}")
                return kill_switch.EXIT_KILLED
            try:
                if not connected:
                    # A dead or silent bridge never recovers by itself, and an
                    # unmanaged position is the worst state this loop can be in.
                    bridge.close()
                    bridge = Rpc(python=args.bridge_python)
                    ok, detail = preflight(bridge)
                    if not ok:
                        raise RuntimeError(f"preflight after reconnect: {detail}")
                    connected = True
                run_cycle(bridge, symbols=symbols, caps=caps, cfg=cfg,
                          volume=args.volume, dry_run=dry_run,
                          atr_k=args.atr_k, session_open=args.session_open,
                          session_close=args.session_close,
                          adaptive=args.adaptive)
            except (RuntimeError, OSError) as exc:
                connected = False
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
