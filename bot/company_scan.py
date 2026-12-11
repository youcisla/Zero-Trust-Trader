#!/usr/bin/env python3
"""
Zero-Trust Trader v2 — Company scan, paper only, no keys, no live orders.

Universe: CAC 40 (~40, .PA / .AS) + S&P 500 largest ~100.
Source: Yahoo Finance chart API, 1y daily, no key.

Rules (same as cross-asset, plus quality proxy):
  - Momentum = 12m return minus 1m return
  - Trend: price above 200-day average
  - Quality proxy: max drawdown in last 12m (smaller = steadier).
    No fundamentals in this free feed — do NOT treat this as a quality
    rating. A real quality check needs ROE / margins / debt from filings.
  - Pass gate: momentum > 0 AND above 200d AND max drawdown > -25%
  - No trade is placed. This is a ranking.

Run: python3 bot/company_scan.py [--top 20]
"""
import argparse, json, os, sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import requests

CAC = [
    "AI.PA","AIR.PA","MT.AS","AXA.PA","BN.PA","BNP.PA","CAP.PA","CA.PA","ACA.PA",
    "DSY.PA","ENG.PA","EL.PA","EN.PA","OR.PA","MC.PA","ML.PA","RI.PA","PUB.PA",
    "RNO.PA","SAF.PA","SAN.PA","SU.PA","GLE.PA","STM.PA","TTE.PA","URW.AS",
    "VIE.PA","DG.PA","VIV.PA","HO.PA","LR.PA","KER.PA","RMS.PA","ALO.PA",
    "SGO.PA","EDEN.PA","SW.PA","AM.PA","WLN.PA",
]
SPX = [
    "AAPL","MSFT","NVDA","AMZN","GOOGL","META","AVGO","BRK-B","LLY","JPM","V","MA",
    "HD","PG","COST","UNH","XOM","CVX","MRK","ABBV","PEP","KO","WMT","BAC","NFLX",
    "CRM","ORCL","AMD","TSLA","ADBE","ACN","LIN","TMO","ABT","DHR","GE","CAT",
    "BA","GS","MS","BLK","SCHW","AXP","SPG","NKE","SBUX","MCD","DIS","CMCSA",
    "VZ","T","PFE","JNJ","AMGN","GILD","HON","UPS","LMT","RTX","NOC","GD",
    "DE","MMM","EMR","ITW","SHW","ECL","APD","NEM","FCX","COP","SLB","EOG",
    "MPC","PSX","VLO","OXY","HAL","DVN","WMB","KMI","DUK","SO","NEE","D",
    "AEP","EXC","SRE","XEL","PLD","AMT","EQIX","DLR","O","AVB","EQR","CCI",
    "REGN","VRTX","ISRG","SYK","ZTS","MDT","BSX","EW","DXCM",
]
TICKERS = [("CAC40", t) for t in CAC] + [("SP500", t) for t in SPX]
UA = {"User-Agent": "Mozilla/5.0"}

def fetch(item):
    universe, ticker = item
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}"
    try:
        r = requests.get(url, params={"range": "1y", "interval": "1d"}, headers=UA, timeout=15)
        if r.status_code != 200:
            return None
        j = r.json()
        res = j.get("chart", {}).get("result", [{}])[0]
        closes = res.get("indicators", {}).get("quote", [{}])[0].get("close", [])
        closes = [c for c in closes if c is not None]
        if len(closes) < 60:
            return None
        r12 = closes[-1] / closes[0] - 1 if len(closes) < 252 else closes[-1] / closes[-252] - 1
        r1 = closes[-1] / closes[-22] - 1
        mom = r12 - r1
        ma200 = sum(closes[-200:]) / min(200, len(closes))
        # max drawdown
        peak = closes[0]; mdd = 0.0
        for c in closes:
            peak = max(peak, c)
            mdd = min(mdd, c / peak - 1)
        high52 = max(closes)
        return {
            "universe": universe, "ticker": ticker, "price": round(closes[-1], 2),
            "ret_12m_pct": round(r12*100, 1), "ret_1m_pct": round(r1*100, 1),
            "momentum_pct": round(mom*100, 1), "above_200d": closes[-1] > ma200,
            "max_dd_pct": round(mdd*100, 1), "dist_52w_high_pct": round((closes[-1]/high52-1)*100, 1),
            "pass": bool(mom > 0 and closes[-1] > ma200 and mdd > -0.25),
        }
    except Exception as e:
        print(f"{ticker} ERROR {e}", file=sys.stderr)
        return None

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--top", type=int, default=20)
    args = ap.parse_args()
    rows = []
    with ThreadPoolExecutor(max_workers=12) as ex:
        for row in ex.map(fetch, TICKERS):
            if row: rows.append(row)
    rows.sort(key=lambda x: x["momentum_pct"], reverse=True)
    passed = [r for r in rows if r["pass"]]
    print(f"Company scan — {datetime.now(timezone.utc).isoformat()}  n={len(rows)}  pass={len(passed)}")
    print("Paper only. Momentum = 12m - 1m. Pass = mom>0 AND above 200d AND maxDD > -25%. No trade placed.")
    print(f"{'ticker':10} {'univ':6} {'12m%':>6} {'1m%':>6} {'mom%':>6} {'maxDD%':>7} {'52w%':>6}  200d  PASS")
    for r in rows[:args.top]:
        print(f"{r['ticker']:10} {r['universe']:6} {r['ret_12m_pct']:6.1f} {r['ret_1m_pct']:6.1f} {r['momentum_pct']:6.1f} {r['max_dd_pct']:7.1f} {r['dist_52w_high_pct']:6.1f}  {'ABOVE' if r['above_200d'] else 'below'}  {'YES' if r['pass'] else 'no'}")
    print("\n--- Bottom 10 ---")
    for r in rows[-10:]:
        print(f"{r['ticker']:10} {r['universe']:6} {r['ret_12m_pct']:6.1f} {r['ret_1m_pct']:6.1f} {r['momentum_pct']:6.1f} {r['max_dd_pct']:7.1f} {r['dist_52w_high_pct']:6.1f}  {'ABOVE' if r['above_200d'] else 'below'}  {'YES' if r['pass'] else 'no'}")
    print(f"\nCAC40 pass: {sum(1 for r in passed if r['universe']=='CAC40')} / {sum(1 for r in rows if r['universe']=='CAC40')}")
    print(f"SP500 pass: {sum(1 for r in passed if r['universe']=='SP500')} / {sum(1 for r in rows if r['universe']=='SP500')}")
    path = os.path.join(os.path.dirname(__file__), "..", "company_ledger.jsonl")
    with open(path, "a") as f:
        f.write(json.dumps({"ts": datetime.now(timezone.utc).isoformat(), "n": len(rows), "pass": len(passed), "rows": rows}) + "\n")
    print(f"Saved to {path}")

if __name__ == "__main__":
    main()
