"""Account-level risk budget: open risk, heat by class, margin and gap stress.

`daily_stop()` prices closed trades from trades.csv. It cannot see the book:
several individually valid positions can be one macro bet, and a stale export
understates the day's loss (docs/audit-2026-12-04.md, N12).

Read-only. This file cannot place, modify or close anything; it reports the
book and, with --check, refuses (non-zero) when a limit is exceeded or the book
cannot be established. A limit checked against an unknown book is not a limit.

    python risk_budget.py
    python risk_budget.py --json
    python risk_budget.py --check         # 2 = book unreadable, 1 = breach/unknown risk
"""

from __future__ import annotations

import argparse
import json
import math
from types import SimpleNamespace

# Conservative defaults, stated so they can be argued with.
LIMITS = {"max_open_risk_pct": 2.0, "max_class_risk_pct": 1.0,
          "min_margin_level": 300.0, "gap_stress_multiple": 3.0}


def _value_per_lot(info) -> float | None:
    """Account-currency value of one price unit per lot, from broker facts."""
    try:
        tick_value = float(info.trade_tick_value)
        tick_size = float(info.trade_tick_size)
    except (AttributeError, TypeError, ValueError):
        return None
    # inf and NaN pass a plain `<= 0` test and would price the risk as unknown-but-fine.
    if not all(math.isfinite(v) and v > 0 for v in (tick_value, tick_size)):
        return None
    return tick_value / tick_size


def position_risk(pos, info, currency: str) -> dict:
    """Stop risk and floating R for one position; unknown fields stay None."""
    stop = float(pos.sl or 0.0)
    stop_px = abs(float(pos.price_open) - stop) if stop else 0.0
    per_lot = _value_per_lot(info) if info is not None else None
    risk = stop_px * per_lot * float(pos.volume) if per_lot and stop_px else None
    if risk is not None and not math.isfinite(risk):
        risk = None
    floating = float(getattr(pos, "profit", 0.0) or 0.0)
    path = str(getattr(info, "path", "") or "")
    klass = path.split("\\")[0].split("/")[0] if path else "UNKNOWN"
    return {
        "ticket": int(pos.ticket), "symbol": str(pos.symbol),
        "side": "long" if int(pos.type) == 0 else "short",
        "volume": float(pos.volume),
        "entry": float(pos.price_open), "stop": stop or None,
        "class": klass, "currency": currency,
        "risk": None if risk is None else round(risk, 2),
        "floating": round(floating, 2),
        "floating_R": None if not risk else round(floating / risk, 3),
    }


def assess(positions, infos: dict, account, limits: dict | None = None) -> dict:
    """The whole book, or state "unknown" when a fact is missing."""
    limits = {**LIMITS, **(limits or {})}
    if account is None:
        return {"state": "unknown", "reason": "account_info unavailable"}
    try:
        equity = float(account.equity)
    except (AttributeError, TypeError, ValueError):
        return {"state": "unknown", "reason": "equity unavailable"}
    # NaN compares False with <=, so it used to skip every percentage check and
    # report within_budget: True. A non-finite equity is an unknown book.
    if not math.isfinite(equity) or equity <= 0:
        # A percentage of nothing is not a limit: 0 equity would silently skip
        # every percentage check.
        return {"state": "unknown", "reason": f"nonpositive or non-finite equity ({equity})"}
    currency = str(getattr(account, "currency", "") or "")
    rows = [position_risk(p, infos.get(str(p.symbol)), currency) for p in positions]
    priced = [r for r in rows if r["risk"] is not None]
    unknown = [r["symbol"] for r in rows if r["risk"] is None]
    open_risk = round(sum(r["risk"] for r in priced), 2)
    heat: dict[str, float] = {}
    for r in priced:
        heat[r["class"]] = round(heat.get(r["class"], 0.0) + r["risk"], 2)
    margin_level = getattr(account, "margin_level", None)
    margin_level = float(margin_level) if margin_level not in (None, 0) else None
    if margin_level is not None and not math.isfinite(margin_level):
        margin_level = None  # NaN would compare False with every limit
    try:
        free = float(getattr(account, "margin_free", 0.0) or 0.0)
    except (TypeError, ValueError):
        free = float("nan")
    free_out = round(free, 2) if math.isfinite(free) else None
    stress = round(open_risk * float(limits["gap_stress_multiple"]), 2)
    pct = (lambda v: round(100.0 * v / equity, 2)) if equity > 0 else (lambda v: None)
    breach = []
    if unknown:
        breach.append(f"risk unknown for {', '.join(unknown)}")
    if pct(open_risk) is not None and pct(open_risk) > limits["max_open_risk_pct"]:
        breach.append(f"open risk {pct(open_risk)}% > {limits['max_open_risk_pct']}%")
    for klass, value in heat.items():
        if pct(value) is not None and pct(value) > limits["max_class_risk_pct"]:
            breach.append(f"{klass} heat {pct(value)}% > {limits['max_class_risk_pct']}%")
    # MT5 reports margin_level = 0 on a flat book; that is not a missing fact.
    if rows and margin_level is None:
        breach.append("margin level unknown")
    elif margin_level is not None and margin_level < limits["min_margin_level"]:
        breach.append(f"margin level {margin_level:.0f} < {limits['min_margin_level']:.0f}")
    return {
        "state": "ok", "currency": currency, "equity": round(equity, 2),
        "positions": rows, "open_risk": open_risk,
        "open_risk_pct": pct(open_risk), "class_heat": heat,
        "gap_stress": stress, "gap_stress_pct": pct(stress),
        "margin_level": margin_level, "margin_free": free_out,
        "limits": limits, "breaches": breach,
        "within_budget": not breach,
    }


def entry_refusal(positions, infos: dict, account, *, symbol: str, side: str,
                  volume: float, entry: float, stop: float,
                  limits: dict | None = None) -> str | None:
    """Why one more position does not fit the budget, or None when it does.

    The open book must already be within budget, and must stay within it with
    the new position's stop risk added. Any unknown fact refuses.
    """
    if side not in ("long", "short") or not all(
            math.isfinite(v) and v > 0 for v in (volume, entry, stop)):
        return "invalid order facts"
    if (stop >= entry) if side == "long" else (stop <= entry):
        return "stop is not on the losing side of the entry"
    book = assess(positions, infos, account, limits)
    if book["state"] != "ok":
        return book["reason"]
    if book["breaches"]:
        return "; ".join(book["breaches"])
    candidate = SimpleNamespace(ticket=0, symbol=symbol, volume=volume,
                                type=0 if side == "long" else 1,
                                price_open=entry, sl=stop, profit=0.0)
    after = assess([*positions, candidate], infos, account, limits)
    # Margin was judged on the open book above. MT5 reports level 0 on a flat
    # book, which only looks unknown once the candidate is counted as open.
    breaches = [b for b in after.get("breaches", ["book unknown"])
                if not b.startswith("margin level")]
    return "with this order: " + "; ".join(breaches) if breaches else None


def _load(extra_symbol: str | None = None):
    import marketdata as md
    md.connect()
    positions = md.mt5.positions_get()
    if positions is None:
        raise RuntimeError(f"positions_get failed: {md.mt5.last_error()}")
    infos = {}
    for p in positions:
        if str(p.symbol) not in infos:
            infos[str(p.symbol)] = md.symbol_info(str(p.symbol))
    if extra_symbol and extra_symbol not in infos:
        infos[extra_symbol] = md.symbol_info(extra_symbol)
    return positions, infos, md.mt5.account_info()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--max-open-risk-pct", type=float, default=LIMITS["max_open_risk_pct"])
    ap.add_argument("--max-class-risk-pct", type=float, default=LIMITS["max_class_risk_pct"])
    ap.add_argument("--min-margin-level", type=float, default=LIMITS["min_margin_level"])
    a = ap.parse_args(argv)
    try:
        positions, infos, account = _load()
    except Exception as exc:
        doc = {"state": "unknown", "reason": f"{type(exc).__name__}: {exc}"}
        print(json.dumps(doc, indent=2) if a.json else f"risk budget: UNKNOWN — {doc['reason']}")
        return 2 if a.check else 0
    doc = assess(positions, infos, account,
                 {"max_open_risk_pct": a.max_open_risk_pct,
                  "max_class_risk_pct": a.max_class_risk_pct,
                  "min_margin_level": a.min_margin_level})
    if a.json:
        print(json.dumps(doc, indent=2))
    else:
        if doc["state"] == "unknown":
            print(f"risk budget: UNKNOWN — {doc['reason']}")
        else:
            print(f"open risk {doc['open_risk']} {doc['currency']} "
                  f"({doc['open_risk_pct']}% of equity) across {len(doc['positions'])} position(s)")
            print(f"class heat: {doc['class_heat']}")
            print(f"gap stress x{doc['limits']['gap_stress_multiple']}: "
                  f"{doc['gap_stress']} ({doc['gap_stress_pct']}%)")
            print(f"margin level: {doc['margin_level']}  free: {doc['margin_free']}")
            print("within budget" if doc.get("within_budget") else
                  "BREACH: " + "; ".join(doc.get("breaches") or []))
    if a.check and (doc["state"] == "unknown" or not doc.get("within_budget")):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
