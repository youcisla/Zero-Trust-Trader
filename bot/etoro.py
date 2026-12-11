#!/usr/bin/env python3
"""
eToro — the one broker here WITH an official API (unlike Trade Republic).

Checked 11 Dec 2026:
  - eToro launched public APIs in October 2025: market data, portfolio
    data, order execution with stop-loss and take-profit, and social.
    Requests carry x-api-key, x-user-key and x-request-id.
  - Keys: Settings > Trading > API Key Management > Create New Key;
    choose Read or Write, optional IP whitelist and expiry.
    Verified eToro account required. Rollout varies by region — check
    in your app whether API Key Management appears for you in France.
  - Base: https://public-api.etoro.com/api/v1/
    WebSocket: wss://ws.etoro.com/ws
  - Demo: the environment is bound to the key when it is created,
    Demo or Real, each key supports one environment only.
  - Rate limits: 60/min reads, 20/min trading/writes.
  - Older May 2026 guides said "no public API, partner-only" — that
    was before / during the Oct 2025 rollout. Verify in-app, don't
    assume.

France downsides (vs Trade Republic):
  - eToro does not offer a PEA, so no associated tax advantage.
    CTO only, gains taxed at PFU 31.4% in 2026, account declared on
    form 3916, €1,500 fine per undeclared account per year.
  - USD account, EUR->USD conversion 1.5% card / 0.5% bank, $5 withdrawal,
    $10/month inactivity after 12 months.
  - CopyTrader: copying other traders is eToro's native automation,
    but our earlier Twitter/Reddit check showed copy trading loses
    after latency — copying the best wallet lost 17% a trade even 0.5s late.
    Do NOT use CopyTrader as a substitute for ai_decision.py.

Usage (keys NEVER in repo — env only, see .env.example):
  ETORO_API_KEY=...  ETORO_USER_KEY=...
  python3 bot/etoro.py --balances        # Demo key first, read-only
  python3 bot/etoro.py --portfolio
  python3 bot/etoro.py --search "Air Liquide"
  python3 bot/etoro.py --demo-buy 12345 --amount-usd 50   # gated, demo only
"""
import argparse, json, os, sys, uuid
import requests

BASE = "https://public-api.etoro.com/api/v1"

def headers():
    api_key = os.environ.get("ETORO_API_KEY")
    user_key = os.environ.get("ETORO_USER_KEY")
    if not api_key or not user_key:
        print("ETORO_API_KEY / ETORO_USER_KEY not set in env.", file=sys.stderr)
        print("Get them in eToro: Settings > Trading > API Key Management", file=sys.stderr)
        print("Create a DEMO + READ key first. Never paste keys in chat or in the repo.", file=sys.stderr)
        return None
    return {"x-api-key": api_key, "x-user-key": user_key, "x-request-id": str(uuid.uuid4()), "Content-Type": "application/json"}

def get(path):
    h = headers()
    if not h: return 2
    r = requests.get(BASE + path, headers=h, timeout=20)
    print(f"GET {path} -> {r.status_code}")
    print(r.text[:3000])
    return 0 if r.status_code == 200 else 1

def demo_buy(instrument_id, amount_usd):
    if os.environ.get("ETORO_ENV") != "demo":
        print("REFUSED: set ETORO_ENV=demo for demo trading.", file=sys.stderr); return 2
    if os.environ.get("ZTT_LIVE_CONFIRM") != "I_UNDERSTAND_I_CAN_LOSE_EVERYTHING":
        print("REFUSED: set ZTT_LIVE_CONFIRM", file=sys.stderr); return 2
    h = headers()
    if not h: return 2
    body = {"InstrumentID": int(instrument_id), "IsBuy": True, "Leverage": 1, "Amount": float(amount_usd)}
    print(f"DEMO BUY (no real money): {body}")
    r = requests.post(BASE + "/trading/execution/demo/market-open-orders/by-amount", headers=h, json=body, timeout=20)
    print(f"POST -> {r.status_code}\n{r.text[:3000]}")
    return 0 if r.status_code in (200, 201) else 1

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--balances", action="store_true")
    ap.add_argument("--portfolio", action="store_true")
    ap.add_argument("--search", help="instrument search query")
    ap.add_argument("--demo-buy", type=int, help="instrumentId to buy in DEMO")
    ap.add_argument("--amount-usd", type=float, default=50)
    args = ap.parse_args()
    if args.balances: return get("/balances")
    if args.portfolio: return get("/trading/info/demo/portfolio")
    if args.search:
        h = headers()
        if not h: return 2
        r = requests.get(BASE + "/market-data/search", headers=h, params={"search": args.search}, timeout=20)
        print(f"SEARCH {args.search} -> {r.status_code}\n{r.text[:3000]}")
        return 0
    if args.demo_buy: return demo_buy(args.demo_buy, args.amount_usd)
    print(__doc__); return 0

if __name__ == "__main__":
    raise SystemExit(main())
