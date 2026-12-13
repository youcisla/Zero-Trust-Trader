#!/usr/bin/env python3
"""
News — from every free source we can reach, no key, no paywall login.

Sources tried per ticker / market (best-effort, a failed source is logged,
never treated as "no news"):
  1. Google News RSS — per ticker, per sector, and site:x.com (Twitter/X)
  2. Yahoo Finance RSS headline feed
  3. Reddit RSS (r/stocks, r/investing, r/ValueInvesting, r/algotrading)
     — blocked with 403 from this VM on 11 Dec 2026, kept as best-effort
  4. SEC EDGAR recent filings (US tickers, via companyfacts / submissions)
  5. Market-wide Google News: "stock market", "oil price", "ECB", "Fed"

Sentiment is a crude keyword count, NOT a verdict. It is input to
DeepSeek / Jev in ai_decision.py, with the headline text attached.
A headline is never a trade on its own.

Run: python3 bot/news_scan.py PSX TTE.PA AI.PA
"""
import json, os, re, sys
from datetime import datetime, timezone
import requests
import xml.etree.ElementTree as ET

UA = {"User-Agent": "Mozilla/5.0"}
POS = ["beat", "beats", "record", "profit", "growth", "upgrade", "buyback", "dividend increase", "strong", "outperform", "guidance raised", "surge", "rally"]
NEG = ["miss", "misses", "loss", "downgrade", "cut", "fraud", "investigation", "lawsuit", "bankrupt", "warning", "guidance cut", "plunge", "crash", "recall", "fine"]

def rss(url, timeout=15):
    try:
        r = requests.get(url, headers=UA, timeout=timeout)
        if r.status_code != 200:
            return [], f"HTTP {r.status_code}"
        root = ET.fromstring(r.content)
        items = []
        for it in root.iter("item"):
            title = (it.findtext("title") or "").strip()
            link = (it.findtext("link") or "").strip()
            pub = (it.findtext("pubDate") or "").strip()
            if title:
                items.append({"title": title, "link": link, "pubDate": pub})
        return items, None
    except Exception as e:
        return [], str(e)

def score(items):
    pos = neg = 0
    for it in items:
        t = it["title"].lower()
        pos += sum(1 for w in POS if w in t)
        neg += sum(1 for w in NEG if w in t)
    return pos - neg, pos, neg

NAMES = {"PSX":"Phillips 66","TTE.PA":"TotalEnergies","AI.PA":"Air Liquide","AMGN":"Amgen","KO":"Coca-Cola","AAPL":"Apple"}
def news_for(query, limit=8):
    query = NAMES.get(query, query)
    out, sources = [], []
    feeds = [
        ("google_news", f"https://news.google.com/rss/search?q={requests.utils.quote(query)}&hl=en-US&gl=US&ceid=US:en"),
        ("google_news_x", f"https://news.google.com/rss/search?q={requests.utils.quote(query + ' site:x.com')}&hl=en-US&gl=US&ceid=US:en"),
        ("yahoo", f"https://finance.yahoo.com/rss/headline?s={requests.utils.quote(query)}"),
    ]
    for name, url in feeds:
        items, err = rss(url)
        sources.append({"source": name, "n": len(items), "error": err})
        out.extend([{**it, "via": name} for it in items])
    # de-dupe by title
    seen, uniq = set(), []
    for it in out:
        if it["title"] not in seen:
            seen.add(it["title"]); uniq.append(it)
    s, p, n = score(uniq)
    return {"query": query, "items": uniq[:limit], "total": len(uniq), "sentiment_score": s, "pos": p, "neg": n, "sources": sources}

def main():
    queries = sys.argv[1:] or ["PSX", "TTE.PA", "AI.PA", "stock market", "oil price"]
    # add reddit as market-wide best-effort
    reddit_feeds = ["https://www.reddit.com/r/stocks/.rss", "https://www.reddit.com/r/investing/.rss", "https://www.reddit.com/r/algotrading/.rss"]
    reddit = []
    for url in reddit_feeds:
        items, err = rss(url)
        print(f"Reddit {url}: {len(items)} items, error={err}", file=sys.stderr)
        reddit.extend(items)
    all_rows = []
    for q in queries:
        row = news_for(q)
        all_rows.append(row)
        print(f"\n=== {q} — {row['total']} headlines, sentiment {row['sentiment_score']} (+{row['pos']}/-{row['neg']}) ===")
        for it in row["items"][:5]:
            print(f"  - {it['title']} [{it['via']}]")
    path = os.path.join(os.path.dirname(__file__), "..", "news_ledger.jsonl")
    with open(path, "a") as f:
        f.write(json.dumps({"ts": datetime.now(timezone.utc).isoformat(), "rows": all_rows, "reddit_n": len(reddit)}) + "\n")
    print(f"\nSaved to {path}")

if __name__ == "__main__":
    main()

# >>> fast-anything: bot.news_scan.score >>>
# Uses the verified Rust port. FAST_ANYTHING_DISABLE=1 runs the Python above instead.
# Undo with:  fast-anything disable bot.news_scan.score
def _fast_anything_load():
    import os, sys
    if os.environ.get("FAST_ANYTHING_DISABLE"):
        return None
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    for lib in (os.path.join(root, ".fast", "lib"), os.path.join(root, "fast-anything", "lib")):
        if os.path.isdir(lib) and lib not in sys.path:
            sys.path.append(lib)
    try:
        from fa_bot_news_scan_score import score
    except ImportError:
        return None
    return score
score = _fast_anything_load() or score
del _fast_anything_load
# <<< fast-anything: bot.news_scan.score <<<
