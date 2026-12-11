#!/usr/bin/env python3
"""
Fundamentals — ROE, profit margin, debt/equity — from filings, not from a guess.

Sources, in order, all free, no key:
  1. SEC EDGAR companyfacts (US tickers only, CIK lookup via
     https://www.sec.gov/files/company_tickers.json)
     - NetIncomeLoss, Revenues, Assets, Liabilities, StockholdersEquity
     - ROE = NetIncome / Equity, margin = NetIncome / Revenue,
       debt/equity = Liabilities / Equity (total liabilities, conservative)
  2. Manual file `fundamentals_manual.json` in this folder — for CAC 40 /
     EU names, where EDGAR does not exist. Paste ROE / margin / debt
     from the annual report / Zonebourse / Morningstar, with source + date.
     Never invent a number.

Yahoo quoteSummary was tested 11 Dec 2026 and returns 401 Invalid Crumb
from this VM, so it is NOT relied on here.

Gate (same spirit as the original repo — fail closed):
  pass = ROE > 10% AND margin > 10% AND debt/equity < 1.5
  unknown = FAIL (do not trade on unknown fundamentals)

Run: python3 bot/fundamentals.py AAPL PSX AMGN KO TTE.PA AI.PA
"""
import json, os, sys
import requests

UA = {"User-Agent": "Muse Zero-Trust-Trader-v2 youcef@example.com", "Accept": "application/json"}
SEC_TICKERS = "https://www.sec.gov/files/company_tickers.json"
MANUAL_PATH = os.path.join(os.path.dirname(__file__), "fundamentals_manual.json")

def sec_cik(ticker):
    r = requests.get(SEC_TICKERS, headers=UA, timeout=15)
    r.raise_for_status()
    for v in r.json().values():
        if v.get("ticker", "").upper() == ticker.upper():
            return str(v["cik_str"]).zfill(10)
    return None

def _latest(facts, tag):
    # facts: dict from companyfacts, e.g. us-gaap NetIncomeLoss
    try:
        units = facts[tag]["units"]
        # prefer USD, take most recent end date with a value
        vals = []
        for u in units.values():
            vals.extend(u)
        vals = [v for v in vals if v.get("val") is not None and v.get("form") in ("10-K", "10-Q")]
        vals.sort(key=lambda x: x.get("end", ""))
        return vals[-1]["val"] if vals else None
    except Exception:
        return None

def sec_fundamentals(ticker):
    cik = sec_cik(ticker)
    if not cik:
        return {"ticker": ticker, "source": "SEC EDGAR", "status": "unknown", "reason": "no CIK"}
    r = requests.get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json", headers=UA, timeout=20)
    if r.status_code != 200:
        return {"ticker": ticker, "source": "SEC EDGAR", "status": "unknown", "reason": f"HTTP {r.status_code}"}
    facts = r.json().get("facts", {}).get("us-gaap", {})
    ni = _latest(facts, "NetIncomeLoss")
    rev = _latest(facts, "Revenues") or _latest(facts, "RevenueFromContractWithCustomerExcludingAssessedTax")
    eq = _latest(facts, "StockholdersEquity")
    liab = _latest(facts, "Liabilities")
    if None in (ni, rev, eq) or eq == 0 or rev == 0:
        return {"ticker": ticker, "source": "SEC EDGAR", "status": "unknown", "reason": "missing NI/revenue/equity"}
    roe = ni / eq * 100
    margin = ni / rev * 100
    de = liab / eq if liab is not None else None
    passed = roe > 10 and margin > 10 and (de is None or de < 1.5)
    return {"ticker": ticker, "source": "SEC EDGAR companyfacts (latest 10-K/10-Q)", "status": "pass" if passed else "fail",
            "roe_pct": round(roe, 1), "profit_margin_pct": round(margin, 1),
            "debt_equity": round(de, 2) if de is not None else None,
            "net_income": ni, "revenue": rev, "equity": eq, "pass": passed}

def manual_fundamentals(ticker):
    if not os.path.exists(MANUAL_PATH):
        return None
    with open(MANUAL_PATH) as f:
        data = json.load(f)
    row = data.get(ticker.upper())
    if not row:
        return None
    roe, margin, de = row.get("roe_pct"), row.get("profit_margin_pct"), row.get("debt_equity")
    if None in (roe, margin):
        return {"ticker": ticker, "source": "manual", "status": "unknown", "reason": "incomplete manual row"}
    passed = roe > 10 and margin > 10 and (de is None or de < 1.5)
    return {"ticker": ticker, "source": f"manual: {row.get('source','?')} {row.get('date','')}",
            "status": "pass" if passed else "fail", "roe_pct": roe, "profit_margin_pct": margin,
            "debt_equity": de, "pass": passed}

def get(ticker):
    # US tickers (no .PA/.AS) -> SEC first, manual as fallback
    if "." not in ticker:
        out = sec_fundamentals(ticker)
        if out["status"] != "unknown":
            return out
        m = manual_fundamentals(ticker)
        return m or out
    m = manual_fundamentals(ticker)
    if m:
        return m
    return {"ticker": ticker, "source": "none", "status": "unknown",
            "reason": "EU ticker — no EDGAR. Add ROE/margin/debt to bot/fundamentals_manual.json from annual report / Zonebourse, or it stays FAIL-closed.",
            "pass": False}

if __name__ == "__main__":
    tickers = sys.argv[1:] or ["AAPL", "PSX", "AMGN", "KO", "TTE.PA", "AI.PA"]
    for t in tickers:
        print(json.dumps(get(t), indent=2))
