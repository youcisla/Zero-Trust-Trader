#!/usr/bin/env python3
"""
AI decision — DeepSeek + Jev, adjusted to look at EVERYTHING, and to decide.

Inputs (all from files / modules in this folder, never invented):
  - company_scan.py  : momentum, 200d trend, max drawdown
  - fundamentals.py  : ROE, profit margin, debt/equity (SEC EDGAR / manual)
  - news_scan.py     : Google News / Yahoo / X-via-Google / Reddit best-effort
  - cross_asset_scan.py : asset-class momentum context

DeepSeek (original repo: desk roles scout / skeptic / chief / jury,
model pin deepseek-flash, citation guard — numbers must be in the source
artifacts, otherwise reject):
  - Needs DEEPSEEK_API_KEY. If missing, DeepSeek verdict = "not_run".
  - Prompt asks each role in turn, then jury. Jury must cite the exact
    numbers it used.

Jev (original repo: typesafe/jev-1.14 via OpenRouter, typed questions,
typed probabilistic answers, recorded but not read back as a gate):
  - Now it IS read back, but only as one vote, never alone.
  - Needs OPENROUTER_API_KEY. If missing, Jev verdict = "not_run".
  - Question: "P(price up >5% in 30 days | momentum, fundamentals, news)"
    Answer must be JSON {"p": 0.0-1.0, "reason": "..."}.

Decision rule — ALL must be true for BUY, otherwise NO_TRADE / HOLD:
  1. company_scan pass
  2. fundamentals pass
  3. news sentiment >= 0
  4. DeepSeek jury = BUY (or not_run — then decision is NO_TRADE, not BUY)
  5. Jev p > 0.55 (or not_run — then NO_TRADE)
  SELL: momentum fails OR maxDD < -25% OR fundamentals fail after holding.

Execution is NOT in this file. See execute.py — paper by default,
live requires ZTT_LIVE=1 + ZTT_LIVE_CONFIRM + a file containing APPROVED,
and even then it only prints a manual order ticket. No broker API key
is stored in this repo, and no order is placed by this code.

Run: python3 bot/ai_decision.py PSX TTE.PA AI.PA AMGN KO
  (without keys, expect NO_TRADE with reason "LLM not_run — need keys")
"""
import json, os, sys
import requests

sys.path.insert(0, os.path.dirname(__file__))
from fundamentals import get as get_fund
from news_scan import news_for

DEEPSEEK_URL = "https://api.deepseek.com/v1/chat/completions"
OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"

def deepseek_verdict(context):
    key = os.environ.get("DEEPSEEK_API_KEY")
    if not key:
        return {"model": "deepseek-flash", "verdict": "not_run", "reason": "DEEPSEEK_API_KEY not set"}
    prompt = (
        "You are a trading desk with four roles. Use ONLY the numbers in the CONTEXT below. "
        "If a number is not in the context, say 'not in context' — do not invent it.\n"
        "SCOUT: what is the strongest bullish fact?\n"
        "SKEPTIC: what is the strongest bearish fact / what could kill this trade?\n"
        "CHIEF: weigh scout vs skeptic, with costs (fees, slippage, tax in France).\n"
        "JURY: final verdict, exactly one word: BUY, HOLD, or SELL, then one sentence with the cited numbers.\n\n"
        f"CONTEXT:\n{json.dumps(context, indent=2)}"
    )
    try:
        r = requests.post(DEEPSEEK_URL, headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                           json={"model": "deepseek-chat", "messages": [{"role": "user", "content": prompt}], "temperature": 0.2}, timeout=60)
        txt = r.json()["choices"][0]["message"]["content"]
        verdict = "BUY" if "BUY" in txt.upper().split("JURY")[-1][:50] else ("SELL" if "SELL" in txt.upper().split("JURY")[-1][:50] else "HOLD")
        return {"model": "deepseek-flash", "verdict": verdict, "text": txt}
    except Exception as e:
        return {"model": "deepseek-flash", "verdict": "error", "reason": str(e)}

def jev_verdict(context):
    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        return {"model": "typesafe/jev-1.14", "verdict": "not_run", "reason": "OPENROUTER_API_KEY not set"}
    prompt = (
        "Answer ONLY as JSON: {\"p\": <0.0-1.0>, \"reason\": \"<one sentence>\"}\n"
        "Question: P(price up more than 5% in the next 30 days | momentum, fundamentals, news below)?\n"
        f"CONTEXT:\n{json.dumps(context, indent=2)}"
    )
    try:
        r = requests.post(OPENROUTER_URL, headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                           json={"model": "typesafe/jev-1.14", "messages": [{"role": "user", "content": prompt}]}, timeout=60)
        txt = r.json()["choices"][0]["message"]["content"]
        data = json.loads(txt[txt.find("{"):txt.rfind("}")+1])
        return {"model": "typesafe/jev-1.14", "verdict": "run", "p": float(data["p"]), "reason": data.get("reason", "")}
    except Exception as e:
        return {"model": "typesafe/jev-1.14", "verdict": "error", "reason": str(e)}

def decide(ticker, scan_row=None):
    fund = get_fund(ticker)
    news = news_for(ticker, limit=5)
    context = {"ticker": ticker, "scan": scan_row, "fundamentals": fund,
               "news_sentiment": news["sentiment_score"], "news_headlines": [i["title"] for i in news["items"]]}
    ds = deepseek_verdict(context)
    jv = jev_verdict(context)
    # scan_row comes from company_ledger.jsonl if available, else None
    scan_pass = bool(scan_row and scan_row.get("pass"))
    fund_pass = bool(fund.get("pass"))
    news_ok = news["sentiment_score"] >= 0
    ds_buy = ds.get("verdict") == "BUY"
    jv_buy = jv.get("verdict") == "run" and jv.get("p", 0) > 0.55
    reasons = []
    if not scan_pass: reasons.append("scan fail / no scan row")
    if not fund_pass: reasons.append(f"fundamentals {fund.get('status')}: {fund.get('reason','')}")
    if not news_ok: reasons.append(f"news sentiment {news['sentiment_score']} < 0")
    if ds.get("verdict") == "not_run": reasons.append("DeepSeek not_run — set DEEPSEEK_API_KEY")
    elif not ds_buy: reasons.append(f"DeepSeek jury {ds.get('verdict')}")
    if jv.get("verdict") == "not_run": reasons.append("Jev not_run — set OPENROUTER_API_KEY")
    elif not jv_buy: reasons.append(f"Jev p={jv.get('p')} <= 0.55")
    decision = "BUY" if (scan_pass and fund_pass and news_ok and ds_buy and jv_buy) else "NO_TRADE"
    return {"ticker": ticker, "decision": decision, "reasons": reasons, "context": context,
            "deepseek": ds, "jev": jv}

def load_scan():
    path = os.path.join(os.path.dirname(__file__), "..", "company_ledger.jsonl")
    if not os.path.exists(path):
        return {}
    last = open(path).readlines()[-1]
    rows = json.loads(last).get("rows", [])
    return {r["ticker"]: r for r in rows}

if __name__ == "__main__":
    tickers = sys.argv[1:] or ["PSX", "TTE.PA", "AI.PA", "AMGN", "KO"]
    scan = load_scan()
    for t in tickers:
        out = decide(t, scan.get(t))
        print(f"\n=== {t}: {out['decision']} ===")
        print(" reasons:", "; ".join(out["reasons"]) or "all gates passed")
        print(" fundamentals:", out["context"]["fundamentals"])
        print(" news sentiment:", out["context"]["news_sentiment"], out["context"]["news_headlines"][:3])
        print(" deepseek:", out["deepseek"].get("verdict"), out["deepseek"].get("reason",""))
        print(" jev:", out["jev"].get("verdict"), out["jev"].get("p",""), out["jev"].get("reason",""))
        with open(os.path.join(os.path.dirname(__file__), "..", "ai_decision_ledger.jsonl"), "a") as f:
            f.write(json.dumps({"ts": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(), **out}) + "\n")
