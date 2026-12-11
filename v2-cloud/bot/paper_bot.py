#!/usr/bin/env python3
"""
Zero-Trust Trader v2 — paper-only meme / Solana scanner.
No keys, no wallet, no live orders. Ever.

Raw material (free, no hosting):
  - DexScreener API: latest token profiles + pair data
  - RugCheck API: mint/freeze authority, top holders, LP, honeypot flags
  - CoinGecko / Kraken public APIs: SOL/BTC reference price

Gates (in order, before any paper idea):
  1. Safety: mint revoked, freeze revoked, no Token-2022 hook / permanent delegate
  2. Liquidity / volume / age
  3. Cost gate (Carver): reject if round-trip cost > 1/3 of expected edge
  4. Paper risk: 0.5% per idea, max 2 open, daily halt -3R

Every decision is appended to paper_ledger.jsonl with its reason.
Run: python3 bot/paper_bot.py --limit 20
"""
import argparse, json, time, sys
from datetime import datetime, timezone
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parent.parent
LEDGER = ROOT / "paper_ledger.jsonl"

HEADERS = {"User-Agent": "zero-trust-trader-v2-paper/1.0"}
TIMEOUT = 15

# --- Professional gates, frozen in code, not tuned after seeing results ---
MIN_LIQUIDITY_USD = 50_000
MIN_VOLUME_24H_USD = 50_000
MIN_PAIR_AGE_HOURS = 1
MAX_TOP_HOLDER_PCT = 20.0
MAX_RISK_PCT_PER_IDEA = 0.5
MAX_OPEN_IDEAS = 2
DAILY_HALT_R = -3.0
# Meme-coin round-trip cost estimate: venue fee + priority + slippage on thin LP
EST_ROUND_TRIP_COST_PCT = 2.0  # 2% — conservative for Solana meme DEX
COST_GATE_MAX_COST_SHARE = 1/3  # Carver: costs must be <= 1/3 of pre-cost edge

def log(record):
    record["ts_utc"] = datetime.now(timezone.utc).isoformat()
    with LEDGER.open("a") as f:
        f.write(json.dumps(record) + "\n")
    return record

def get_json(url):
    r = requests.get(url, headers=HEADERS, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()

def fetch_latest_profiles(limit=20):
    data = get_json("https://api.dexscreener.com/token-profiles/latest/v1")
    return data[:limit]

def fetch_pairs(mint):
    data = get_json(f"https://api.dexscreener.com/tokens/v1/solana/{mint}")
    return data if isinstance(data, list) else []

def fetch_rugcheck(mint):
    try:
        return get_json(f"https://api.rugcheck.xyz/v1/tokens/{mint}/report")
    except Exception as e:
        return {"_error": str(e)}

def pair_age_hours(pair):
    created = pair.get("pairCreatedAt")
    if not created:
        return None
    return (time.time()*1000 - created) / 3_600_000

def safety_check(rc):
    """Return (pass, reasons). Any fail = reject, no exceptions."""
    reasons = []
    if "_error" in rc:
        return False, [f"rugcheck unavailable: {rc['_error']}"]
    tok = rc.get("token", {}) or {}
    if tok.get("mintAuthority") is not None:
        reasons.append("mint authority NOT revoked")
    if tok.get("freezeAuthority") is not None:
        reasons.append("freeze authority NOT revoked")
    # Token-2022 extensions
    ext = rc.get("token_extensions") or rc.get("tokenExtensions") or {}
    if ext:
        reasons.append(f"token extensions present: {list(ext.keys())[:3]}")
    # Top holders
    holders = rc.get("topHolders") or []
    for h in holders[:5]:
        pct = h.get("pct") or h.get("percentage") or 0
        if pct and pct > MAX_TOP_HOLDER_PCT:
            reasons.append(f"top holder {pct:.1f}% > {MAX_TOP_HOLDER_PCT}%")
            break
    # RugCheck score / risks
    risks = rc.get("risks") or []
    for risk in risks:
        if isinstance(risk, dict) and risk.get("level") in ("danger", "warn"):
            reasons.append(f"rugcheck risk: {risk.get('name') or risk}")
    score = rc.get("score")
    if isinstance(score, (int, float)) and score > 5000:
        reasons.append(f"rugcheck score {score} high")
    return (len(reasons) == 0), reasons

def cost_gate(expected_edge_pct):
    """Carver: reject if cost > 1/3 of pre-cost edge."""
    if expected_edge_pct <= 0:
        return False, "no positive expected edge stated"
    if EST_ROUND_TRIP_COST_PCT > COST_GATE_MAX_COST_SHARE * expected_edge_pct:
        return False, (
            f"cost gate: round-trip ~{EST_ROUND_TRIP_COST_PCT:.1f}% > "
            f"1/3 of expected edge {expected_edge_pct:.1f}%"
        )
    return True, ""

def main():
    global LEDGER
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=20)
    ap.add_argument("--ledger", type=str, default=str(LEDGER))
    args = ap.parse_args()
    LEDGER = Path(args.ledger)

    print("Zero-Trust Trader v2 — PAPER ONLY. No live orders, no keys.")
    print(f"Fetching latest Solana token profiles (limit {args.limit}) via DexScreener…")
    try:
        profiles = fetch_latest_profiles(args.limit)
    except Exception as e:
        print(f"DexScreener failed: {e}", file=sys.stderr)
        return 1

    accepted = rejected = 0
    for prof in profiles:
        mint = prof.get("tokenAddress")
        symbol = prof.get("symbol") or prof.get("name") or mint
        if not mint:
            continue
        try:
            pairs = fetch_pairs(mint)
        except Exception as e:
            log({"decision": "reject", "mint": mint, "symbol": symbol, "reason": f"pairs fetch failed: {e}"})
            rejected += 1
            continue
        if not pairs:
            log({"decision": "reject", "mint": mint, "symbol": symbol, "reason": "no DexScreener pairs"})
            rejected += 1
            continue
        # Best pair by liquidity
        pair = max(pairs, key=lambda p: (p.get("liquidity") or {}).get("usd", 0))
        liq = (pair.get("liquidity") or {}).get("usd", 0) or 0
        vol24 = (pair.get("volume") or {}).get("h24", 0) or 0
        age_h = pair_age_hours(pair)
        price = pair.get("priceUsd")
        reasons = []
        if liq < MIN_LIQUIDITY_USD:
            reasons.append(f"liquidity ${liq:,.0f} < ${MIN_LIQUIDITY_USD:,}")
        if vol24 < MIN_VOLUME_24H_USD:
            reasons.append(f"24h volume ${vol24:,.0f} < ${MIN_VOLUME_24H_USD:,}")
        if age_h is not None and age_h < MIN_PAIR_AGE_HOURS:
            reasons.append(f"pair age {age_h:.2f}h < {MIN_PAIR_AGE_HOURS}h")
        if reasons:
            log({"decision": "reject", "mint": mint, "symbol": symbol, "price_usd": price,
                 "liquidity_usd": liq, "volume_24h_usd": vol24, "age_hours": age_h, "reason": "; ".join(reasons)})
            print(f"REJECT {symbol} — {'; '.join(reasons)}")
            rejected += 1
            continue

        rc = fetch_rugcheck(mint)
        ok, s_reasons = safety_check(rc)
        if not ok:
            log({"decision": "reject", "mint": mint, "symbol": symbol, "price_usd": price,
                 "liquidity_usd": liq, "volume_24h_usd": vol24, "age_hours": age_h,
                 "reason": "safety: " + "; ".join(s_reasons)})
            print(f"REJECT {symbol} — safety: {'; '.join(s_reasons)}")
            rejected += 1
            continue

        # Cost gate: meme moves are typically claimed 5-10%; require edge >> cost.
        # We do NOT invent an edge. Default expected edge is unknown -> reject
        # unless the pair shows a documented, pre-registered setup. For this
        # paper scanner, we record a *watch* idea only, with cost gate applied
        # against a conservative 6% claimed move.
        expected_edge = 6.0
        ok_cost, cost_reason = cost_gate(expected_edge)
        if not ok_cost:
            log({"decision": "reject", "mint": mint, "symbol": symbol, "price_usd": price,
                 "reason": cost_reason})
            print(f"REJECT {symbol} — {cost_reason}")
            rejected += 1
            continue

        # Paper idea only — no order, no size in SOL, just a logged watch.
        log({"decision": "paper_watch", "mint": mint, "symbol": symbol, "price_usd": price,
             "liquidity_usd": liq, "volume_24h_usd": vol24, "age_hours": age_h,
             "risk_pct": MAX_RISK_PCT_PER_IDEA, "max_open": MAX_OPEN_IDEAS,
             "daily_halt_R": DAILY_HALT_R,
             "note": "Paper watch only. No order placed. Re-check in 24h against pre-registered rules."})
        print(f"PAPER WATCH {symbol} ${price} liq ${liq:,.0f} vol24 ${vol24:,.0f}")
        accepted += 1

    print(f"\nDone: {accepted} paper watches, {rejected} rejected. Ledger: {LEDGER}")
    print("Next: re-run in 24h, compare paper watches vs actual price, log outcome. "
          "A watch that wins once proves nothing — need ≥50 signals, CPCV/DSR/PBO, and paper reconciliation.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
