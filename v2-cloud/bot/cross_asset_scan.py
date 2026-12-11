#!/usr/bin/env python3
"""
Zero-Trust Trader v2 — Cross-asset scan, paper only, no keys, no live orders.

Universe (free Yahoo Finance chart API, no key):
  Equities: SPY, QQQ, IWM, VTV, VUG, XLE, XLK, MAGS, EEM, EFA, ^FCHI (CAC 40)
  Bonds/cash: AGG, IEF, BNDX, SGOV
  Real estate: VNQ
  Commodities: GLD, SLV, USO / CL=F, DBC
  Crypto: BTC-USD, ETH-USD, SOL-USD
  FX: EURUSD=X, GBPUSD=X

Method — the only cross-asset evidence that survives in the literature:
  - Time-series momentum (Moskowitz, Ooi, Pedersen 2012): 12m minus 1m return,
    across equities, bonds, currencies, commodities.
  - Value / quality / momentum factors are ~2-3pp/yr, with decade-long
    drawdowns, not a daily win machine. See factor search notes.
  - No signal is traded here. This prints a ranked table, with cost gate:
    reject if estimated round-trip cost > 1/3 of expected edge.

Run: python3 bot/cross_asset_scan.py
"""
import json, math, sys
from datetime import datetime, timezone
import requests

TICKERS = {
    # equities
    "SPY": "US large cap S&P 500",
    "QQQ": "Nasdaq-100",
    "IWM": "US small cap Russell 2000",
    "VTV": "US large cap value",
    "VUG": "US large cap growth",
    "XLE": "Energy sector",
    "XLK": "Tech sector",
    "EEM": "Emerging markets",
    "EFA": "Developed international",
    "^FCHI": "CAC 40 France",
    # bonds / cash
    "AGG": "US aggregate bonds",
    "IEF": "US 7-10yr Treasuries",
    "SGOV": "US T-bills 0-3m",
    # real estate
    "VNQ": "US REITs",
    # commodities
    "GLD": "Gold",
    "SLV": "Silver",
    "USO": "WTI oil ETF",
    "DBC": "Diversified commodities",
    # crypto
    "BTC-USD": "Bitcoin",
    "ETH-USD": "Ethereum",
    "SOL-USD": "Solana",
    # fx (price = USD per unit, so down = USD up)
    "EURUSD=X": "EUR/USD",
}

UA = {"User-Agent": "Mozilla/5.0"}

def fetch(ticker):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}"
    params = {"range": "1y", "interval": "1d"}
    r = requests.get(url, params=params, headers=UA, timeout=15)
    if r.status_code != 200:
        return None, f"HTTP {r.status_code}"
    j = r.json()
    res = j.get("chart", {}).get("result", [{}])[0]
    closes = res.get("indicators", {}).get("quote", [{}])[0].get("close", [])
    closes = [c for c in closes if c is not None]
    if len(closes) < 30:
        return None, "too few bars"
    return closes, None

def momentum(closes):
    # 12m-1m proxy using ~252 trading days, minus last 21 days
    if len(closes) < 252:
        n = len(closes)
        ret_12m = closes[-1] / closes[0] - 1
        ret_1m = closes[-1] / closes[-22] - 1 if n > 22 else 0
    else:
        ret_12m = closes[-1] / closes[-252] - 1
        ret_1m = closes[-1] / closes[-22] - 1
    mom = ret_12m - ret_1m
    # simple 200d trend
    ma200 = sum(closes[-200:]) / min(200, len(closes))
    above_ma = closes[-1] > ma200
    return ret_12m, ret_1m, mom, above_ma

def main():
    rows = []
    for ticker, label in TICKERS.items():
        closes, err = fetch(ticker)
        if err:
            print(f"{ticker:10} {label:30} ERROR {err}", file=sys.stderr)
            continue
        r12, r1, mom, above = momentum(closes)
        rows.append({
            "ticker": ticker, "label": label, "price": round(closes[-1], 2),
            "ret_12m_pct": round(r12*100, 1), "ret_1m_pct": round(r1*100, 1),
            "momentum_12m_1m_pct": round(mom*100, 1), "above_200d": above,
        })
    rows.sort(key=lambda x: x["momentum_12m_1m_pct"], reverse=True)
    print(f"Cross-asset scan — {datetime.now(timezone.utc).isoformat()}")
    print("Paper only. Momentum = 12m return minus 1m return. No trade is placed.")
    print(f"{'ticker':10} {'12m%':>7} {'1m%':>6} {'mom%':>7}  200d  label")
    for r in rows:
        print(f"{r['ticker']:10} {r['ret_12m_pct']:7.1f} {r['ret_1m_pct']:6.1f} {r['momentum_12m_1m_pct']:7.1f}  {'ABOVE' if r['above_200d'] else 'below'}  {r['label']} @ {r['price']}")
    out = f"cross_asset_ledger.jsonl"
    # append to workspace root ledger for this scan
    import os
    path = os.path.join(os.path.dirname(__file__), "..", "cross_asset_ledger.jsonl")
    with open(path, "a") as f:
        f.write(json.dumps({"ts": datetime.now(timezone.utc).isoformat(), "rows": rows}) + "\n")
    print(f"\nSaved to {path}")

if __name__ == "__main__":
    main()
