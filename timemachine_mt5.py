#!/usr/bin/env python3
"""Time Machine — MT5 adaptation, multi-instrument / multi-timeframe.

Port of trader-timemachine's methodology (day-trader-skill, MIT) from Yahoo
5-minute US-equity bars to MT5 bars of any timeframe.

Kept from the original:
  * the slot pool: each bar becomes (o,h,l,c) ratios to the previous close,
    bucketed by position within the natural cycle (hour of day for H1, hour//4
    for H4, weekday for D1, half-hour slot for M30/M15).
  * stop is checked before target inside every bar; a bar touching both counts
    as the stop (conservative).
  * outcomes target / stop / session / horizon / neither, R = +rr / -1 / mark-to-market.
  * the history leg: the same rule on every past occurrence, real bars.
  * the verdict: target share of decided trades vs break-even 1/(1+R).

Added:
  * z-score of the win rate against break-even, and a one-sample t on mean R.
    Exactly one of them gates. The z measures a proportion against a break-even
    that only exists when a fixed +rr target is booked, so under the live exit
    policy (trail, break-even, session close, no target) it degenerates into
    "lost slower than random". `use_t` switches the gate to the t, which needs
    no target — see significance().
  * Bonferroni-corrected critical value, because scanning N symbols and keeping
    the best is exactly what inflates a nominal 1.96 into noise.

Honesty rules: no order placement, no sizing, no prediction. Never round a coin
flip up into an edge.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import statistics
import subprocess
import sys
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

import cost_model
import data_snapshot
import marketdata as md
import research_ledger
from strategies.registry import LIVE

# The live supervisor owns the exit policy. Import it rather than restating it:
# a backtest that re-implements trailing/break-even measures a strategy nobody
# trades, which is exactly the mismatch this module used to have.
from position_manager import Cfg, next_stop

# The permutation count, locked at exactly 1000 and rejected at any other value by
# the CLI: at 300 the smallest attainable p is 1/301, so the same candidate can
# clear the bar on one run and miss it on the next. One literal, imported by both
# callers - it used to be typed twice with a test holding the copies equal.
PERMUTATIONS = 1000

CYCLE = {"M15": 96, "M30": 48, "H1": 24, "H4": 6, "D1": 5}
HORIZON_DEFAULT = {"M15": 96, "M30": 48, "H1": 24, "H4": 12, "D1": 10}

# One definition of each family's rule parameters. Tier 2 proposes the rule,
# Tier 3 backtests it and _current_setup re-checks the present bar; each used to
# retype these, so a change in one place silently graded a different strategy.
RSI_N, RSI_LO, RSI_HI = 14, 35.0, 65.0
BB_N, BB_K = 20, 2.0


# ---------------------------------------------------------------- helpers

@lru_cache(maxsize=1)
def source_provenance() -> dict:
    root = Path(__file__).resolve().parent
    digest = hashlib.sha256()
    for name in ("marketdata.py", "timemachine_mt5.py", "tier2_patterns.py", "tier3_deep.py",
                 "trials_total.py", "run_funnel.py", "position_manager.py", "process_lock.py", "stops.py"):
        digest.update(name.encode() + b"\0" + (root / name).read_bytes() + b"\0")
    revision = None
    try:
        result = subprocess.run(["git", "rev-parse", "HEAD"], cwd=root,
                                capture_output=True, text=True, check=False, timeout=5)
        value = result.stdout.strip()
        if result.returncode == 0 and len(value) == 40 and all(x in "0123456789abcdef" for x in value):
            revision = value
    except (OSError, subprocess.TimeoutExpired):
        pass
    return {"source_revision": revision, "source_content_sha256": digest.hexdigest()}

def norm_ppf(p: float) -> float:
    """Inverse standard normal CDF by bisection on math.erf. Stdlib only."""
    lo, hi = -10.0, 10.0
    for _ in range(200):
        mid = (lo + hi) / 2.0
        if 0.5 * (1.0 + math.erf(mid / math.sqrt(2.0))) < p:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2.0


def bonferroni_z(n_tests: int, alpha: float = 0.05) -> float:
    """Two-sided Bonferroni critical z; the union bound needs no independence."""
    n = max(1, n_tests)
    return round(norm_ppf(1.0 - alpha / (2.0 * n)), 3)


def slot_of(t_server: float, tf: str) -> int:
    """Position within the natural cycle, from the bar's own server timestamp."""
    d = datetime.fromtimestamp(t_server, timezone.utc)
    if tf == "D1":
        return d.weekday()
    if tf == "H4":
        return d.hour // 4
    if tf == "H1":
        return d.hour
    if tf == "M30":
        return d.hour * 2 + d.minute // 30
    return d.hour * 4 + d.minute // 15


# ---------------------------------------------------------------- resolve + scans

def _resolve(bars, i, side, entry, stop, target, risk, horizon, spread=0.0):
    """Walk forward bar by bar. Stop before target. Returns (outcome, mae_R, exit_i).

    Prices are bid, exactly as in `_resolve_live`: a long enters at the ask and
    resolves on bid bars, while a short enters at the bid and its buy-back is
    the ask (bar price + spread). Every trade pays one spread round trip.
    """
    if horizon < 1 or not math.isfinite(risk) or risk <= 0:
        raise ValueError("positive horizon and finite positive risk required")
    hi_a, lo_a = bars["h"], bars["l"]
    n = len(hi_a)
    j, mae, outcome = i + 1, 0.0, None
    while j < n and j <= i + horizon:
        hi, lo = hi_a[j], lo_a[j]
        if side == "long":
            mae = max(mae, (entry - min(lo, entry)) / risk)
            if lo <= stop:
                outcome = "stop"
                break
            if hi >= target:
                outcome = "target"
                break
        else:
            mae = max(mae, (max(hi + spread, entry) - entry) / risk)
            if hi + spread >= stop:
                outcome = "stop"
                break
            if lo + spread <= target:
                outcome = "target"
                break
        j += 1
    return outcome, mae, min(j, i + horizon, n - 1)


def _resolve_live(bars, i, side, entry, stop, risk, atr, spread, horizon,
                  cfg: "Cfg" = Cfg(), close_utc: str | None = None):
    """Walk forward using the supervisor's own rules.

    There is deliberately no fixed target here: `position_manager` never sets
    one, so booking +rr in the backtest would be measuring a strategy that is
    not traded. The stop only ever moves in the protective direction because
    `next_stop()` is the same pure function the live loop calls.

    Prices are bid. A long pays the spread on entry, a short on exit, so every
    trade is charged exactly one spread round trip.

    Returns (reason, mae_R, exit_i, exit_price_effective).
    """
    if horizon < 1 or not math.isfinite(risk) or risk <= 0:
        raise ValueError("positive horizon and finite positive risk required")
    sgn = 1 if side == "long" else -1
    hi_a, lo_a, cl_a = bars["h"], bars["l"], bars["c"]
    session = (_session_flags(bars, close_utc)
               if close_utc and bars.get("t") is not None else None)
    n = len(cl_a)
    cur = stop
    mae = 0.0
    j = i + 1
    while j < n and j <= i + horizon:
        a_j = float(atr[j]) if not math.isnan(atr[j]) else 0.0
        # stop is checked on the bar before any trail update (conservative)
        if side == "long":
            mae = max(mae, (entry - min(lo_a[j], entry)) / risk)
            if lo_a[j] <= cur:
                return "stop", mae, j, cur
        else:
            mae = max(mae, (max(hi_a[j] + spread, entry) - entry) / risk)
            if hi_a[j] + spread >= cur:          # buy-back happens at the ask
                return "stop", mae, j, cur
        if a_j > 0:
            live_price = float(cl_a[j]) + (spread if side == "short" else 0.0)
            nxt, _why = next_stop(sgn, entry, cur, live_price, a_j, spread, cfg)
            if nxt is not None:
                cur = nxt
        # No overnight holds: the horizon alone allows a 16:45 entry to run to
        # 00:45, so the session close is a hard exit in the test as well.
        if session is not None and session[j]:
            px = cl_a[j] if side == "long" else cl_a[j] + spread
            return "session", mae, j, px
        j += 1
    j = min(j, i + horizon, n - 1)
    return "horizon", mae, j, (cl_a[j] if side == "long" else cl_a[j] + spread)


def _session_flags(bars, close_utc: str) -> list[bool]:
    """Per-bar "this bar closes at or after the session end", computed once.

    The same (hour, minute) test as md.bar_close_utc(), done on the UTC
    minute-of-day integer: the null's 1000 replays must not each rebuild an
    aware datetime per simulated bar. Cached on the bars dict, so one analyse()
    pays for it once.
    """
    cached = bars.get("_session_flags")
    if cached is not None and cached[0] == close_utc:
        return cached[1]
    hour, minute = (int(x) for x in close_utc.split(":"))
    close_min = hour * 60 + minute
    secs = md.TF_SECONDS.get(str(bars.get("tf") or ""), 0)
    offset = bars.get("offset", 0)
    flags = [int(float(t) - offset + secs) // 60 % 1440 >= close_min
             for t in bars["t"]]
    bars["_session_flags"] = (close_utc, flags)
    return flags


def _row(bars, i, side, entry, stop, target, risk, outcome, mae, exit_i, rr,
         exit_price=None, lean: bool = False):
    mark = bars["c"][exit_i] if exit_price is None else exit_price
    gross = ((mark - entry) if side == "long" else (entry - mark)) / risk
    r = gross if exit_price is not None else (
        rr if outcome == "target" else -1.0 if outcome == "stop" else gross)
    if lean:
        # The permutation null reads R and nothing else.
        return {"R": round(r, 3)}
    return {"bar": i, "time": int(bars["t"][i]), "side": side,
            "entry": round(entry, 5), "stop": round(stop, 5), "target": round(target, 5),
            "risk": round(risk, 6), "outcome": outcome or "neither",
            "R": round(r, 3), "mae_R": round(mae, 3), "bars_held": exit_i - i}


def _trade_row(bars, i, side, close_px, risk, rr, horizon, atr, spread,
               live_exits, close_utc, lean: bool = False):
    """Enter at ``close_px`` and resolve with one exit policy. Returns (row, exit_i).

    Every scanner and the permutation null go through here, so a scanner
    physically cannot grade a different strategy from the one
    ``permutation_test`` grades. That mismatch is what let four of the five
    families beat their own null for free: they booked a fixed +rr with no
    spread while the null paid the spread and trailed.

    Long pays the spread on entry, short on exit: exactly one round trip.
    `lean` returns just the R the null scores, keeping every fill identical.
    """
    entry = close_px + spread if side == "long" else close_px
    sgn = 1 if side == "long" else -1
    stop = entry - sgn * risk
    target = entry + sgn * rr * risk
    if live_exits:
        outcome, mae, exit_i, exit_px = _resolve_live(
            bars, i, side, entry, stop, risk, atr, spread, horizon,
            close_utc=close_utc)
        row = _row(bars, i, side, entry, stop, target, risk, outcome, mae,
                   exit_i, rr, exit_price=exit_px, lean=lean)
    else:
        outcome, mae, exit_i = _resolve(
            bars, i, side, entry, stop, target, risk, horizon, spread)
        # A short buys back at the ask; charge that on a non-barrier exit too.
        exit_px = (bars["c"][exit_i] + spread
                   if side == "short" and outcome is None else None)
        row = _row(bars, i, side, entry, stop, target, risk, outcome, mae,
                   exit_i, rr, exit_price=exit_px, lean=lean)
    return row, exit_i


def _entry_eligible(bars, i):
    window = bars.get("entry_window_utc")
    if window is None:
        return True
    stamp = md.bar_close_utc(bars, i)
    return window[0] <= stamp.hour * 60 + stamp.minute < window[1]


# ------------------------------------------------------------ triggers
#
# The three trigger rules, defined once and consumed by both the Tier 2 scan
# (tier2_patterns.scan_symbol) and the backtest scanners below. They used to be
# typed twice, so Tier 2 could propose a rule the Time Machine did not grade.
# Each returns "long", "short" or None, and a NaN input means no decision.

def donchian_trigger(close: float, upper: float, lower: float,
                     ema_fast: float, ema_slow: float) -> str | None:
    """Donchian breakout with the EMA trend gate: long up-trend, short without."""
    if any(math.isnan(v) for v in (upper, lower, ema_fast, ema_slow)):
        return None
    up_trend = bool(ema_fast > ema_slow)
    if close > upper and up_trend:
        return "long"
    if close < lower and not up_trend:
        return "short"
    return None


def rsi_trigger(r_prev: float, r_now: float, lo: float, hi: float) -> str | None:
    """RSI crossing INTO the oversold/overbought zone (not the resting state)."""
    if math.isnan(r_prev) or math.isnan(r_now):
        return None
    if r_prev >= lo and r_now < lo:
        return "long"
    if r_prev <= hi and r_now > hi:
        return "short"
    return None


def bollinger_trigger(close: float, close_prev: float, upper: float, lower: float,
                      upper_prev: float, lower_prev: float) -> str | None:
    """Close crossing OUT of the band — faded, not followed."""
    if any(math.isnan(v) for v in (upper, lower, upper_prev, lower_prev)):
        return None
    if close < lower and close_prev >= lower_prev:
        return "long"
    if close > upper and close_prev <= upper_prev:
        return "short"
    return None


def _scan_signals(bars, side_at, start_i, k_atr, rr, horizon, sides,
                  spread, live_exits, close_utc):
    """The one entry loop: ask ``side_at(i)`` for a side, then build the trade.

    Every trigger family shares this skeleton; only the predicate differs, so
    the predicate lives in the shared functions above. The ATR guard stays
    here — no family can size a stop without a positive ATR.
    """
    c = bars["c"]
    a = md.atr(bars["h"], bars["l"], c, 14)
    trades, i = [], start_i
    while i < len(c) - 1:
        if math.isnan(a[i]) or a[i] <= 0:
            i += 1
            continue
        side = side_at(i)
        if side is not None and sides not in ("both", side):
            side = None
        if side is None or not _entry_eligible(bars, i):
            i += 1
            continue
        tr, exit_i = _trade_row(bars, i, side, c[i], k_atr * a[i], rr, horizon,
                                a, spread, live_exits, close_utc)
        trades.append(tr)
        i = max(exit_i, i + 1)
    return trades


def scan_donchian(bars, n, k_atr, rr, horizon, sides,
                  ema_fast: int = 50, ema_slow: int = 200, spread: float = 0.0,
                  live_exits: bool = True, close_utc: str | None = None):
    """Donchian breakout on the prior n bars — the exact rule Tier 2 proposes.

    Tier 2 requires the EMA(fast) vs EMA(slow) trend gate, so the backtest must
    apply the identical gate; without it this function graded a different
    strategy from the one proposed for execution.

    Costs and exits match live: the entry pays the spread and the stop trails
    and moves to break-even through position_manager.next_stop().
    """
    upper, lower = md.donchian(bars["h"], bars["l"], n)
    c = bars["c"]
    ef, es = md.ema(c, ema_fast), md.ema(c, ema_slow)

    def side_at(i):
        return donchian_trigger(float(c[i]), float(upper[i]), float(lower[i]),
                                float(ef[i]), float(es[i]))

    return _scan_signals(bars, side_at, max(n + 1, ema_slow + 1), k_atr, rr,
                         horizon, sides, spread, live_exits, close_utc)


def scan_pullback(bars, fast, slow, k_atr, rr, horizon, sides,
                  spread: float = 0.0, live_exits: bool = True,
                  close_utc: str | None = None):
    """Pullback to EMA(fast) with a close back across it, in EMA(fast/slow) trend."""
    c = bars["c"]
    ef, es = md.ema(c, fast), md.ema(c, slow)
    a = md.atr(bars["h"], bars["l"], c, 14)
    trades, i = [], max(fast, slow, 15)
    while i < len(c) - 1:
        if math.isnan(ef[i]) or math.isnan(es[i]) or math.isnan(a[i]) or a[i] <= 0:
            i += 1
            continue
        side = None
        if sides in ("both", "long") and ef[i] > es[i] and bars["l"][i] <= ef[i] and c[i] > ef[i]:
            side = "long"
        elif sides in ("both", "short") and ef[i] < es[i] and bars["h"][i] >= ef[i] and c[i] < ef[i]:
            side = "short"
        if side is None or not _entry_eligible(bars, i):
            i += 1
            continue
        tr, exit_i = _trade_row(bars, i, side, c[i], k_atr * a[i], rr, horizon,
                                a, spread, live_exits, close_utc)
        trades.append(tr)
        i = max(exit_i, i + 1)
    return trades


def scan_rsi(bars, n, lo, hi, k_atr, rr, horizon, sides,
             spread: float = 0.0, live_exits: bool = True,
             close_utc: str | None = None):
    """RSI-n mean reversion: enter as RSI crosses INTO oversold/overbought.

    Crossing (not the resting state) so one oversold episode cannot emit a run
    of entries, and so Tier 2's "currently triggering" means the same thing as
    the historical scan.
    """
    c = bars["c"]
    r = md.rsi(c, n)

    def side_at(i):
        return rsi_trigger(float(r[i - 1]), float(r[i]), lo, hi)

    return _scan_signals(bars, side_at, n + 2, k_atr, rr, horizon, sides,
                         spread, live_exits, close_utc)


def scan_macd(bars, fast, slow, signal_n, k_atr, rr, horizon, sides,
              spread: float = 0.0, live_exits: bool = True,
              close_utc: str | None = None):
    """MACD line crossing its signal line. No extra trend filter."""
    c = bars["c"]
    line, sig = md.macd(c, fast, slow, signal_n)
    a = md.atr(bars["h"], bars["l"], c, 14)
    trades, i = [], slow + signal_n + 2
    while i < len(c) - 1:
        if any(math.isnan(v) for v in (line[i], sig[i], line[i - 1], sig[i - 1], a[i])) or a[i] <= 0:
            i += 1
            continue
        side = None
        if sides in ("both", "long") and line[i - 1] <= sig[i - 1] and line[i] > sig[i]:
            side = "long"
        elif sides in ("both", "short") and line[i - 1] >= sig[i - 1] and line[i] < sig[i]:
            side = "short"
        if side is None or not _entry_eligible(bars, i):
            i += 1
            continue
        tr, exit_i = _trade_row(bars, i, side, c[i], k_atr * a[i], rr, horizon,
                                a, spread, live_exits, close_utc)
        trades.append(tr)
        i = max(exit_i, i + 1)
    return trades


def scan_bollinger(bars, n, k, k_atr, rr, horizon, sides,
                   spread: float = 0.0, live_exits: bool = True,
                   close_utc: str | None = None):
    """Bollinger fade: close outside the band is faded, not followed.

    Entering on the CROSS out of the band (not the resting state) for the same
    reason as scan_rsi: one excursion must not emit a run of entries.
    """
    c = bars["c"]
    _mid, up, lo = md.bollinger(c, n, k)

    def side_at(i):
        return bollinger_trigger(float(c[i]), float(c[i - 1]), float(up[i]),
                                 float(lo[i]), float(up[i - 1]), float(lo[i - 1]))

    return _scan_signals(bars, side_at, n + 2, k_atr, rr, horizon, sides,
                         spread, live_exits, close_utc)


# ---------------------------------------------------------------- stats

def _betacf(a: float, b: float, x: float) -> float:
    """Continued fraction for the incomplete beta (Lentz, Numerical Recipes)."""
    tiny = 1e-300
    qab, qap, qam = a + b, a + 1.0, a - 1.0
    c, d = 1.0, 1.0 - qab * x / qap
    if abs(d) < tiny:
        d = tiny
    d = 1.0 / d
    h = d
    for m in range(1, 201):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        if abs(d) < tiny:
            d = tiny
        c = 1.0 + aa / c
        if abs(c) < tiny:
            c = tiny
        d = 1.0 / d
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        if abs(d) < tiny:
            d = tiny
        c = 1.0 + aa / c
        if abs(c) < tiny:
            c = tiny
        d = 1.0 / d
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < 3e-14:
            break
    return h


def _betai(a: float, b: float, x: float) -> float:
    """Regularised incomplete beta I_x(a, b)."""
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    lbeta = math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b)
    bt = math.exp(lbeta + a * math.log(x) + b * math.log1p(-x))
    if x < (a + 1.0) / (a + b + 2.0):
        return bt * _betacf(a, b, x) / a
    return 1.0 - bt * _betacf(b, a, 1.0 - x) / b


def student_t_p(t: float, df: int) -> float:
    """Two-sided p-value of Student-t with `df` degrees of freedom."""
    if df <= 0:
        return 1.0
    return _betai(df / 2.0, 0.5, df / (df + t * t))


def student_t_crit(alpha: float, df: int) -> float:
    """Two-sided critical value: t with P(|T| > t) = alpha.

    The gate compares a Student-t statistic against this, not against a normal
    quantile: at 25 trades the normal bar's true tail is 26x its nominal value,
    which made the stated family-wise error fiction at exactly the sample sizes
    the deep test handles.
    """
    if df <= 0:
        return float("inf")
    if not 0.0 < alpha < 1.0:
        raise ValueError("alpha must be in (0, 1)")
    # Bracket first: the old fixed [0, 400] silently returned 400 for df=1 at a
    # Bonferroni alpha, where the true value is ~1900 - a bar that is too low is
    # the one error a gate must never make.
    lo, hi = 0.0, 1.0
    while student_t_p(hi, df) > alpha:
        lo, hi = hi, hi * 2.0
        if hi > 1e12:
            return float("inf")
    for _ in range(200):
        mid = (lo + hi) / 2.0
        if student_t_p(mid, df) > alpha:
            lo = mid
        else:
            hi = mid
    return round((lo + hi) / 2.0, 3)


def max_drawdown(rs) -> float:
    peak = cum = dd = 0.0
    for r in rs:
        cum += r
        peak = max(peak, cum)
        dd = min(dd, cum - peak)
    return round(dd, 3)


def _t_from(rs) -> float:
    """One-sample t on mean R (0.0 when there is nothing to test).

    The only edge statistic that survives an exit policy with no fixed target.
    """
    if len(rs) < 3:
        return 0.0
    # Coerce: R comes from numpy scalars, and statistics.mean/stdev preserve
    # np.float64. That leaks numpy bools into passes_* and breaks json.dumps
    # of the document (the --json path).
    rs = [float(x) for x in rs]
    if not all(math.isfinite(x) for x in rs):
        return 0.0
    sd = statistics.stdev(rs)
    return statistics.mean(rs) / (sd / math.sqrt(len(rs))) if sd else 0.0


def significance(win_rate: float, n_decided: int, rr: float, rs, n_tests: int,
                 use_t: bool = False) -> dict:
    """Two statistics on one trade series. Exactly one of them gates.

    z benchmarks the win rate against p0 = 1/(1+rr). That break-even only
    exists when a fixed +rr target is booked, so under the live exit policy it
    is a phantom: trailing exits push every trade below p0, winners included,
    and a strategy can score a *positive* z merely by losing more slowly than
    the null.

    `use_t` switches the gate to the t on mean R and REPLACES the binomial
    check rather than AND-ing with it. AND would reject exactly the
    low-win/high-R profile the t exists to admit, while the t alone already
    rejects the 45%-tiny-scratch / 55%-full-stop shape (negative mean R).
    """
    p0 = 1.0 / (1.0 + rr)
    se = math.sqrt(p0 * (1.0 - p0) / n_decided) if n_decided else 0.0
    z = (win_rate - p0) / se if se else 0.0
    t = _t_from(rs)
    zc = bonferroni_z(n_tests)
    # Two-sided Bonferroni level, on the reference distribution the statistic
    # actually has. The normal bar stays in the record for comparison.
    df = max(1, len(rs) - 1) if rs else 1
    tc = student_t_crit(0.05 / max(1, n_tests), df) if use_t else None
    # The "naive" bar belongs to the statistic's own distribution too: 1.96 is
    # the normal quantile, and under the t gate the un-corrected bar is t(0.05).
    naive = student_t_crit(0.05, df) if use_t else 1.96
    gate = t if use_t else z
    crit = tc if use_t else zc
    finite_returns = bool(rs) and all(math.isfinite(float(x)) for x in rs)
    mean_r = statistics.mean(float(x) for x in rs) if finite_returns else None
    profitable = mean_r is not None and mean_r > 0
    return {"break_even": round(p0, 4), "z": round(z, 3), "z_crit_naive": 1.96,
            "naive_crit": round(naive, 3),
            "z_crit_bonferroni": zc, "n_tests": n_tests,
            "t_crit": tc, "df": df if use_t else None,
            "gate": "t" if use_t else "z",
            "mean_net_R": round(mean_r, 6) if mean_r is not None else None,
            "profitable": profitable,
            "passes_naive": profitable and gate > naive,
            "passes_corrected": profitable and crit is not None and gate > crit,
            "t_stat_R": round(t, 3)}


def build_pool(bars, tf, pool_bars):
    cyc = CYCLE[tf]
    recent_t = bars["t"][-pool_bars:]
    recent = {k: bars[k][-pool_bars:] for k in ("o", "h", "l", "c")}
    pool = {}
    for i in range(1, len(recent_t)):
        pc = recent["c"][i - 1]
        if pc <= 0:
            continue
        s = slot_of(recent_t[i], tf) % cyc
        pool.setdefault(s, []).append((recent["o"][i] / pc, recent["h"][i] / pc,
                                       recent["l"][i] / pc, recent["c"][i] / pc))
    return pool


def simulate(pool, entry, stop, target, start_slot, horizon, rr, replays, seed, window, side, tf):
    cyc = CYCLE[tf]
    long = side == "long"
    risk = abs(entry - stop)
    rng = random.Random(seed)
    outcomes, closes, maes = [], [], []
    for _ in range(replays):
        p, outcome, mae = entry, None, 0.0
        for s in range(1, horizon + 1):
            slot = (start_slot + s) % cyc if window == 0 else (start_slot + s + rng.randint(-window, window)) % cyc
            bucket = pool.get(slot)
            if not bucket:
                continue
            _, h, l, c = rng.choice(bucket)
            hi, lo, cl = p * h, p * l, p * c
            if outcome is None:
                if long:
                    if risk:
                        mae = max(mae, (p - min(lo, p)) / risk)
                    if lo <= stop:
                        outcome = "stop"
                    elif hi >= target:
                        outcome = "target"
                else:
                    if risk:
                        mae = max(mae, (max(hi, p) - p) / risk)
                    if hi >= stop:
                        outcome = "stop"
                    elif lo <= target:
                        outcome = "target"
            p = cl
        outcomes.append(outcome or "neither")
        closes.append(p)
        maes.append(mae)
    n = replays
    cnt = {k: outcomes.count(k) for k in ("target", "stop", "neither")}
    green = sum(1 for o, p in zip(outcomes, closes)
                if o == "target" or (o == "neither" and ((p > entry) if long else (p < entry))))
    rs = [rr if o == "target" else -1.0 if o == "stop"
          else (((p - entry) if long else (entry - p)) / risk if risk else 0.0)
          for o, p in zip(outcomes, closes)]
    srt = sorted(closes)
    pct = lambda q: srt[min(len(srt) - 1, int(q * len(srt)))]
    return {"scenario": "fixed_barrier_without_live_costs",
            "policy_matches_live": False,
            "limitations": "Separate fixed-target scenario; no trailing, break-even, spread or session close. Not a live-policy return or ruin estimate.",
            "replays": n, "seed": seed, "window": window, "horizon_bars": horizon,
            "p_target": round(cnt["target"] / n, 4), "p_stop": round(cnt["stop"] / n, 4),
            "p_neither": round(cnt["neither"] / n, 4), "p_green": round(green / n, 4),
            "avg_R": round(statistics.mean(rs), 3), "avg_mae_R": round(statistics.mean(maes), 3),
            "median_close": round(pct(0.5), 5), "p5_close": round(pct(0.05), 5),
            "p95_close": round(pct(0.95), 5)}


# ---------------------------------------------------------------- analysis

def _z_from(trades, rr: float, p0: float) -> float:
    """Win-rate z against break-even, from a list of trades carrying 'R'.

    A win is a trade that ended with R > 0. The live exit policy has no fixed
    target, so the old target/stop labels stopped describing the outcome —
    counting 'target' entries would have scored every trade as a loss.
    """
    if not trades:
        return 0.0
    win = sum(1 for t in trades if t["R"] > 0) / len(trades)
    se = math.sqrt(p0 * (1.0 - p0) / len(trades))
    return (win - p0) / se if se else 0.0


def permutation_test(bars, trades, k_atr, rr, horizon, permutations=1000, seed=19,
                     spread: float = 0.0, close_utc: str | None = None,
                     live_exits: bool = True, use_t: bool = False) -> dict | None:
    """Random-entry permutation null for the strategy's z-score.

    Why not "shuffle the returns": the statistic is a function of the mean and
    win rate of the R series, and shuffling that series leaves both unchanged —
    it is a no-op. The permutation that actually tests the claim is to destroy
    the *signal->return* pairing: keep the real price path, the real volatility
    clustering and the real barrier geometry, but enter at uniformly random bars
    with the same side mix. Then ask how often chance timing produces a z at
    least as good.

    The comparison is conditional on the same instrument and period. It does
    not itself establish cross-candidate independence or null calibration.

    p = (ge + 1) / (permutations + 1) — the add-one form, so p is never 0.

    `passes` also requires finite positive mean net R and statistic > 0.
    Without that guard the test only asks "did you lose more slowly than random
    entries?", which a -0.67R strategy answers yes: measured on EURNZD M15 it
    returned p = 0.0233 with an average of -0.670R per trade.

    `use_t` scores the null on the mean-R t instead of the win-rate z, for the
    same reason significance() offers it: under the live exit policy there is
    no +rr target, so p0 is unreachable and the binomial degenerates.
    """
    c = bars["c"].tolist()
    n_bars = len(c)
    a = md.atr(bars["h"], bars["l"], bars["c"], 14).tolist()
    sides = [t["side"] for t in trades]
    k = len(sides)
    if k < 20:
        return None
    p0 = 1.0 / (1.0 + rr)
    actual = (_t_from([t["R"] for t in trades]) if use_t
              else _z_from(trades, rr, p0))
    finite_returns = all(math.isfinite(float(t["R"])) for t in trades)
    profitable = finite_returns and statistics.mean(float(t["R"]) for t in trades) > 0

    lo_i, hi_i = 20, n_bars - horizon - 2
    if hi_i - lo_i < 50:
        return None
    eligible = [i for i in range(lo_i, hi_i + 1) if _entry_eligible(bars, i)]
    if len(eligible) < 50:
        return None

    rng = random.Random(seed)
    zs, ge = [], 0
    for _ in range(permutations):
        perm = []
        for side in sides:
            i = (rng.choice(eligible) if bars.get("entry_window_utc") is not None
                 else rng.randint(lo_i, hi_i))
            risk = k_atr * a[i]
            if not risk or risk <= 0:
                continue
            # The null must trade the same rule as the observation: same fills,
            # same costs, same exit policy. Otherwise the p-value compares two
            # different strategies and means nothing.
            row, _exit_i = _trade_row(bars, i, side, c[i], risk, rr, horizon,
                                      a, spread, live_exits, close_utc, lean=True)
            perm.append(row)
        stat = (_t_from([p["R"] for p in perm]) if use_t
                else _z_from(perm, rr, p0))
        zs.append(stat)
        if stat >= actual:
            ge += 1

    zs.sort()
    return {
        "permutations": permutations,
        "statistic": "t" if use_t else "z",
        "actual_z": round(actual, 3),
        "null_z_mean": round(statistics.mean(zs), 3),
        "null_z_p95": round(zs[min(len(zs) - 1, int(0.95 * len(zs)))], 3),
        "p_value": round((ge + 1) / (permutations + 1), 4),
        "profitable": profitable,
        "passes": profitable and actual > 0 and (ge + 1) / (permutations + 1) < 0.05,
    }


def _outcome_counts(trades: list[dict]) -> dict:
    """Every trade lands in exactly one bucket, so the buckets sum to occurrences.

    _resolve_live can end a trade four ways - stop, target, session close, or
    the horizon running out - and the history block used to publish only three.
    A reader (or the desk's chief) then found 271 occurrences and 248 accounted
    for, and correctly called it a contradiction. Naming the buckets fixes the
    arithmetic instead of explaining it.
    """
    keys = ("target", "stop", "session", "horizon", "neither")
    c = {k: 0 for k in keys}
    for t in trades:
        o = t.get("outcome")
        c[o if o in c else "neither"] += 1
    return c


def entry_start_hour(strategy: str) -> int:
    """The hour the session matrix opens this family's entry window.

    Derived, never restated: a hardcoded map here would silently backtest a
    different entry window than the scan proposes the day the matrix changes.
    `run_funnel` imports no terminal at module level, so the import is safe.
    """
    import run_funnel

    hours = [int(start[:2]) for start, _end, fams in run_funnel.SESSION_MATRIX
             if strategy in fams]
    if not hours:
        raise ValueError(f"strategy {strategy!r} is in no session window")
    return min(hours)


LOT = 0.01  # the only size this account can afford (docs/SIZE-AND-RUIN.md)


def max_loss_at_stop(risk: float, info, lots: float = LOT, currency: str = "") -> dict | None:
    """What the stop costs in account currency, from the broker's own numbers.

    `trade_tick_value` is account currency per tick per lot, so it is the exact
    route: ticks = risk / tick_size. When the terminal does not publish it, fall
    back to contract size (risk x lots x contract size) - the same arithmetic the
    sizing tools use. None when neither is available: a number invented here would
    be worse than no number.

    This is the loss AT the stop price. A stop is a plan, not a guarantee: a gap
    or a fast market fills past it, and no field here claims otherwise.
    """
    if not risk or risk <= 0 or lots <= 0 or info is None:
        return None
    tick_size = float(getattr(info, "trade_tick_size", 0) or 0)
    tick_value = float(getattr(info, "trade_tick_value", 0) or 0)
    contract = float(getattr(info, "trade_contract_size", 0) or 0)
    if tick_size > 0 and tick_value > 0:
        amount, basis = (risk / tick_size) * tick_value * lots, "tick_value"
    elif contract > 0:
        amount, basis = risk * lots * contract, "contract_size"
    else:
        return None
    return {"amount": round(amount, 2), "currency": currency or "",
            "lots": lots, "basis": basis, "at": "stop_price"}


def _current_setup(strategy, bars, don_n, ema_fast, ema_slow):
    """The side this strategy's own rule fires on the present (last) bar.

    Mirrors the scanners exactly, evaluated at i = len(c) - 1: a proposal must
    describe a setup that exists now, never the last trade the backtest took
    and never the Donchian channel midpoint. None when no setup fires.
    """
    c = bars["c"]
    i = len(c) - 1
    if i < 1:
        return None
    if strategy == "donchian":
        upper, lower = md.donchian(bars["h"], bars["l"], don_n)
        ef, es = md.ema(c, ema_fast), md.ema(c, ema_slow)
        if any(math.isnan(v) for v in (upper[i], lower[i], ef[i], es[i])):
            return None
        if c[i] > upper[i] and ef[i] > es[i]:
            return "long"
        if c[i] < lower[i] and ef[i] < es[i]:
            return "short"
        return None
    if strategy == "rsi":
        r = md.rsi(c, RSI_N)
        if math.isnan(r[i]) or math.isnan(r[i - 1]):
            return None
        if r[i - 1] >= RSI_LO and r[i] < RSI_LO:
            return "long"
        if r[i - 1] <= RSI_HI and r[i] > RSI_HI:
            return "short"
        return None
    if strategy == "bollinger":
        _m, up, lo = md.bollinger(c, BB_N, BB_K)
        if any(math.isnan(v) for v in (up[i], lo[i], up[i - 1], lo[i - 1])):
            return None
        if c[i] < lo[i] and c[i - 1] >= lo[i - 1]:
            return "long"
        if c[i] > up[i] and c[i - 1] <= up[i - 1]:
            return "short"
        return None
    raise ValueError(strategy)


def analyse(symbol, tf="H1", strategy="donchian", don_n=20, ema_fast=50, ema_slow=200,
            atr_k=1.5, rr=1.5, horizon=None, sides="both", bars_n=5000,
            replays=0, seed=19, window=2, pool_bars=1500, n_tests=1,
            permutations=0, close_utc=None, use_t: bool = False,
            bars_cache: dict | None = None, spread_scale: float = 1.0,
            slippage_px: float = 0.0, commission_r: float = 0.0,
            swap_r_per_day: float = 0.0, slippage_in_spreads: float = 0.0) -> dict | None:
    """Full Time Machine for one symbol. Returns None when there is nothing to say.

    A caller sweeping several families over the same symbol passes one
    `bars_cache` so the series is read once; each call gets its own shallow copy
    because the entry window below is per-family.
    """
    if horizon is None:
        horizon = HORIZON_DEFAULT[tf]
    md.connect()
    offset = md.broker_offset()
    if bars_cache is None:
        bars = md.fetch(symbol, tf, bars_n, offset)
    else:
        cached = md.fetch_cached(bars_cache, symbol, tf, bars_n, offset)
        bars = None if cached is None else dict(cached)
    if bars is None:
        return None
    if close_utc is not None:
        hour, minute = (int(x) for x in close_utc.split(":"))
        if not (0 <= hour < 24 and 0 <= minute < 60):
            raise ValueError("invalid UTC session close")
        start_hour = entry_start_hour(strategy)
        bars["entry_window_utc"] = (start_hour * 60, hour * 60 + minute)
    tick = md.mt5.symbol_info_tick(symbol)
    # One spread per round trip, in price units. Tier 1 already refuses symbols
    # whose spread exceeds 15% of ATR; the backtest now charges what it admits.
    tick_spread = md.tick_spread(tick, offset)
    if tick_spread is None:
        return None
    cost = cost_model.CostModel(
        spread_price=tick_spread, spread_scale=spread_scale,
        slippage_price=slippage_px + slippage_in_spreads * tick_spread,
        commission_r=commission_r, swap_r_per_day=swap_r_per_day)
    # v1 refuses commission/swap here: the permutation null would not pay them.
    cost.gate_ready()
    # Every scanner, and the null, charges the same round trip.
    spread_px = cost.effective_spread()

    if strategy not in LIVE:
        raise ValueError(f"{strategy!r} is not a registered strategy; "
                         f"the funnel tests {list(LIVE)} (strategies/registry.py)")
    if strategy == "donchian":
        trades = scan_donchian(bars, don_n, atr_k, rr, horizon, sides,
                               ema_fast, ema_slow, spread_px, True, close_utc)
        rule = (f"Donchian-{don_n} breakout gated by EMA{ema_fast}/EMA{ema_slow}, "
                f"stop {atr_k}xATR14, trail+break-even exits, spread {spread_px:g}, "
                f"{horizon} bars")
    elif strategy == "rsi":
        trades = scan_rsi(bars, RSI_N, RSI_LO, RSI_HI, atr_k, rr, horizon, sides,
                          spread_px, True, close_utc)
        rule = (f"RSI-{RSI_N} mean reversion (<{RSI_LO:g} long / >{RSI_HI:g} short), stop "
                f"{atr_k}xATR14, trail+break-even exits, spread {spread_px:g}, "
                f"{horizon} bars")
    elif strategy == "bollinger":
        trades = scan_bollinger(bars, BB_N, BB_K, atr_k, rr, horizon, sides,
                                spread_px, True, close_utc)
        rule = (f"Bollinger-{BB_N} {BB_K:.1f}sd fade, stop {atr_k}xATR14, "
                f"trail+break-even exits, spread {spread_px:g}, {horizon} bars")
    else:
        raise ValueError(strategy)

    if not trades:
        return None

    rs = [t["R"] for t in trades]
    win = sum(1 for r in rs if r > 0) / len(rs) if rs else 0.0
    sig = significance(win, len(rs), rr, rs, n_tests, use_t=use_t)

    a = md.atr(bars["h"], bars["l"], bars["c"], 14)
    atr_now = float(a[-1]) if not math.isnan(a[-1]) else float("nan")
    last = len(bars["c"]) - 1
    upper, lower = md.donchian(bars["h"], bars["l"], don_n)
    # The proposal side must be the side that was tested. A fixed side is used
    # directly; "both" re-checks this strategy's rule on the present bar and
    # proposes nothing when no setup fires - never a Donchian midpoint guess.
    if sides in ("long", "short"):
        side = sides
    else:
        side = _current_setup(strategy, bars, don_n, ema_fast, ema_slow)
        if side is None:
            return None
    ref = float(tick.ask if side == "long" else tick.bid)
    risk_p = atr_k * atr_now
    stop = ref - risk_p if side == "long" else ref + risk_p
    target = ref + rr * risk_p if side == "long" else ref - rr * risk_p

    # The fixed-barrier Monte Carlo is not a gate and every scheduled candidate
    # paid 10,000 paths for it. It now runs only when a research caller asks
    # (replays > 0), so a scan costs nothing it cannot use.
    if replays > 0:
        pool = build_pool(bars, tf, pool_bars)
        start_slot = slot_of(bars["t"][last], tf) % CYCLE[tf]
        mc = simulate(pool, ref, stop, target, start_slot, horizon, rr,
                      replays, seed, window, side, tf)
    else:
        mc = None

    perm = (permutation_test(bars, trades, atr_k, rr, horizon, permutations, seed,
                             spread_px, close_utc, live_exits=True, use_t=use_t)
            if permutations else None)

    return {
        "symbol": symbol, "timeframe": tf, "strategy": strategy, "rule": rule,
        **source_provenance(),
        "cost_model": {**cost.as_dict(), "hash": cost.sha256(),
                       "spread_source": "validated live ask-bid",
                       "limitations": "Spread and slippage are modelled; commission and swap are refused on the gate path; gaps are whatever the bars contain."},
        # Which bars this result was computed on, so a replay can be matched to
        # the exact series without storing it.
        "data": data_snapshot.bars_fingerprint(bars),
        "timestamp_basis": bars.get("timestamp_basis", "synthetic fixture"),
        "timestamp_limitations": "Conversion uses the observed current broker offset; historical broker DST/offset changes require separately verified per-bar offsets.",
        "broker_offset_seconds": offset, "seed": seed,
        "entry_window_utc_minutes": bars.get("entry_window_utc"),
        "bars": int(len(bars["c"])), "span_days": round(md.span_days(bars), 1),
        "history": {
            "occurrences": len(trades),
            **_outcome_counts(trades),
            "n_decided": len(rs),
            "win_rate": round(win, 4),
            "avg_R": round(statistics.mean(rs), 3),
            "avg_mae_R": round(statistics.mean(t["mae_R"] for t in trades), 3),
            "max_drawdown_R": max_drawdown(rs),
            "avg_bars_held": round(statistics.mean(t["bars_held"] for t in trades), 1),
        },
        "significance": sig,
        "permutation": perm,
        "mc": mc,
        "current": {
            "side": side, "reference_ask": round(float(tick.ask), 6),
            "reference_bid": round(float(tick.bid), 6), "atr14": round(atr_now, 6),
            "proposed_entry": round(ref, 5), "proposed_stop": round(stop, 5),
            "proposed_target": round(target, 5), "risk": round(risk_p, 6),
            # The one number a human needs before an APPROVED, from the broker's
            # own contract data rather than from a guess about lot size.
            "max_loss": max_loss_at_stop(risk_p, md.symbol_info(symbol), LOT,
                                         md.account_currency()),
            "donchian_upper": round(float(upper[last]), 6) if not math.isnan(upper[last]) else None,
            "donchian_lower": round(float(lower[last]), 6) if not math.isnan(lower[last]) else None,
        },
    }


def verdict_line(stat: float, zc: float, name: str = "z", naive: float = 1.96) -> str:
    if stat > zc:
        return f"PASS: {name}={stat:+.2f} > corrected {zc:.2f} — survives the multiple-comparisons bar."
    if stat > naive:
        return f"FAIL: {name}={stat:+.2f} clears a naive {naive:.2f} but not the corrected {zc:.2f} — this is what scanning produces by luck."
    return f"FAIL: {name}={stat:+.2f} does not clear {naive:.2f} — indistinguishable from noise."


@research_ledger.research("timemachine_cli")
def main() -> int:
    ap = argparse.ArgumentParser(description="Time Machine (MT5), any symbol/timeframe.")
    ap.add_argument("--symbol", default="XAUUSD")
    ap.add_argument("--timeframe", default="H1", choices=list(CYCLE))
    ap.add_argument("--strategy", default="donchian", choices=list(LIVE))
    ap.add_argument("--donchian", type=int, default=20)
    # These match the funnel's rule (EMA50/EMA200). They used to be 20/50, so a
    # manual run graded a different strategy than the pipeline and said nothing.
    ap.add_argument("--ema-fast", type=int, default=50)
    ap.add_argument("--ema-slow", type=int, default=200)
    ap.add_argument("--atr-k", type=float, default=1.5)
    ap.add_argument("--rr", type=float, default=1.5)
    ap.add_argument("--horizon", type=int, default=None)
    ap.add_argument("--sides", default="both", choices=["both", "long", "short"])
    ap.add_argument("--bars", type=int, default=5000)
    ap.add_argument("--replays", type=int, default=0,
                    help="fixed-barrier Monte Carlo paths; 0 (default) skips it - "
                         "it is a scenario, not a gate")
    ap.add_argument("--seed", type=int, default=19)
    ap.add_argument("--window", type=int, default=2)
    ap.add_argument("--pool-bars", type=int, default=1500)
    ap.add_argument("--trials", type=int, default=1, help="independent tests tried (botlab DSR / Bonferroni)")
    ap.add_argument("--permutations", type=int, default=0,
                    help="random-entry permutations (0 = skip the null)")
    ap.add_argument("--t-gate", action="store_true",
                    help="gate on the mean-R t instead of the win-rate z "
                         "(required under trailing exits: p0 has no target to hit)")
    ap.add_argument("--spread-scale", type=float, default=1.0)
    ap.add_argument("--slippage", type=float, default=0.0, metavar="PRICE")
    ap.add_argument("--commission-r", type=float, default=0.0)
    ap.add_argument("--swap-r", type=float, default=0.0)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    for name in ("spread_scale", "slippage", "commission_r", "swap_r"):
        if getattr(a, name) < 0:
            ap.error(f"--{name.replace('_', '-')} must be >= 0")

    doc = analyse(a.symbol, a.timeframe, a.strategy, a.donchian, a.ema_fast, a.ema_slow,
                  a.atr_k, a.rr, a.horizon, a.sides, a.bars, a.replays, a.seed,
                  a.window, a.pool_bars, a.trials, a.permutations, None, a.t_gate,
                  spread_scale=a.spread_scale, slippage_px=a.slippage,
                  commission_r=a.commission_r, swap_r_per_day=a.swap_r)
    if doc is None:
        print(f"{a.symbol}: no setups or no data", file=sys.stderr)
        return 1
    if a.json:
        print(json.dumps(doc, indent=2))
        return 0

    h, s, m, c = doc["history"], doc["significance"], doc["mc"], doc["current"]
    print(f"Time Machine — {doc['symbol']} {doc['timeframe']} — {doc['bars']} bars ({doc['span_days']} days)")
    print(f"Rule: {doc['rule']}")
    print(f"\nHISTORY (real bars)")
    print(f"  fired {h['occurrences']}: {h['target']} target, {h['stop']} stop, {h['neither']} neither")
    print(f"  win rate {h['win_rate']:.1%} vs break-even {s['break_even']:.1%}  ->  z = {s['z']:+.2f}")
    print(f"  avg R {h['avg_R']:+.3f} (t={s['t_stat_R']:+.2f})   avg drawdown {h['avg_mae_R']:.3f}R   "
          f"max drawdown {h['max_drawdown_R']:+.3f}R")
    if m is not None:
        print(f"\nMONTE CARLO — SEPARATE FIXED-BARRIER SCENARIO ({m['replays']:,} replays, seed {m['seed']})")
        print(f"  {m['limitations']}")
        print(f"  target {m['p_target']:.1%}  stop {m['p_stop']:.1%}  neither {m['p_neither']:.1%}  "
              f"avg R {m['avg_R']:+.3f}")
    print(f"\nCURRENT: {c['side']} near {c['proposed_entry']} stop {c['proposed_stop']} target {c['proposed_target']}")
    gate = s.get("gate") or "z"
    print(f"\n{verdict_line(s['t_stat_R'] if gate == 't' else s['z'], s['z_crit_bonferroni'], gate, s.get('naive_crit', 1.96))}")
    print("Simulation from the instrument's own recent bars. Not a prediction.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
