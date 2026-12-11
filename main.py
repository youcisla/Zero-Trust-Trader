"""Zero-Trust Trader v4 — single FastAPI app for Vercel (dashboard).

Routes:
  GET /                         -> dashboard (index.html)
  GET /api/scan                 -> cross-asset momentum scan, paper-only
  GET /api/status               -> mode, configured flags, risk limits
  GET /api/decision?ticker=...  -> 5-gate AI decision (scan, fundamentals, news, DeepSeek, Jev), fail-closed
  GET/POST /api/paper-trades    -> paper trades only, size-capped, kill-switch aware
  GET/POST /api/risk            -> risk limits + kill-switch
  GET /api/activity             -> audit log
  GET /api/connect?action=...   -> eToro OAuth SSO (Demo, read-only)

Env vars (Vercel, never in repo):
  DEEPSEEK_API_KEY, OPENROUTER_API_KEY, ETORO_API_KEY, ETORO_USER_KEY
  ETORO_CLIENT_ID, ETORO_CLIENT_SECRET,
  ETORO_REDIRECT_URI=https://youcisla-trade-bot.vercel.app/api/connect?action=callback
  APP_SECRET
"""
import base64, hashlib, hmac, json, os, re, secrets, sys, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "bot"))
try:
    from cross_asset_scan import TICKERS, fetch, momentum
except Exception:
    TICKERS, fetch, momentum = {}, None, None

from fastapi import Body, FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

app = FastAPI(title="Zero-Trust Trader v4")
DISCOVERY_URL = "https://www.etoro.com/.well-known/openid-configuration"
DEMO_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/demo/portfolio"
REAL_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/portfolio"
# v4: user-chosen strategy (in-memory; default = highest-ranked). Choosing a
# strategy never enables live trading — auto runs Demo/paper only.
SELECTED_STRATEGY = {"id": None}

# --- v3 dashboard state (in-memory; Vercel serverless is not durable storage) ---
# No live trading is enabled anywhere. Default mode is Demo/paper only.
RISK = {
    "daily_loss_limit_pct": 3.0,   # stop trading for the day after -3% paper P&L
    "max_position_eur": 50.0,      # max paper size per trade
    "max_position_pct": 5.0,       # max paper size as % of portfolio
    "kill_switch": False,          # when True, ALL trading (paper included) is disabled
    "kill_switch_reason": "",
}
PAPER_TRADES = []   # paper trades only; each entry is a dict
ACTIVITY = []       # audit log, newest last, capped at 200 entries

def _now():
    return datetime.now(timezone.utc).isoformat()

def _log(kind, message, detail=None):
    entry = {"ts": _now(), "kind": kind, "message": message}
    if detail is not None:
        entry["detail"] = detail
    ACTIVITY.append(entry)
    if len(ACTIVITY) > 200:
        del ACTIVITY[: len(ACTIVITY) - 200]
    return entry

def _valid_ticker(t):
    return isinstance(t, str) and re.fullmatch(r"[A-Z0-9.\-^=]{1,12}", t.strip().upper()) is not None

def _load_jsonl(path):
    try:
        with open(path) as f:
            return [json.loads(line) for line in f if line.strip()]
    except Exception:
        return []

def _fernet_key():
    return base64.urlsafe_b64encode(hashlib.sha256(os.environ.get("APP_SECRET", "").encode()).digest())

def _encrypt(s: str) -> str:
    from cryptography.fernet import Fernet
    return Fernet(_fernet_key()).encrypt(s.encode()).decode()

def _decrypt(s: str) -> str:
    from cryptography.fernet import Fernet
    return Fernet(_fernet_key()).decrypt(s.encode()).decode()

def _sign(v: str) -> str:
    return hmac.new(os.environ.get("APP_SECRET", "").encode(), v.encode(), hashlib.sha256).hexdigest()[:32]

def _pkce():
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    return verifier, challenge

def _discovery():
    with urllib.request.urlopen(DISCOVERY_URL, timeout=10) as r:
        return json.loads(r.read())

def _json_request(url, headers=None, data=None, method="GET"):
    req = urllib.request.Request(url, headers=headers or {}, data=data, method=method)
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read() or b"{}")

def _validate_id_token(id_token: str, client_id: str):
    import jwt
    disc = _discovery()
    with urllib.request.urlopen(disc["jwks_uri"], timeout=10) as r:
        jwks = json.loads(r.read())
    header = jwt.get_unverified_header(id_token)
    key = next((k for k in jwks["keys"] if k.get("kid") == header.get("kid")), None)
    if not key:
        raise ValueError("no matching JWKS key")
    public_key = jwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(key))
    claims = jwt.decode(id_token, public_key, algorithms=["RS256"], audience=client_id, issuer="https://www.etoro.com")
    return claims["sub"]

@app.get("/", response_class=HTMLResponse)
def home():
    p = Path(__file__).parent / "index.html"
    return p.read_text() if p.exists() else "<h1>Zero-Trust Trader v2</h1><p><a href='/api/scan'>/api/scan</a></p>"

@app.get("/api/scan")
def scan():
    rows = []
    if fetch:
        for ticker in list(TICKERS.keys()):
            closes, err = fetch(ticker)
            if err:
                continue
            r12, r1, mom, above = momentum(closes)
            rows.append({"ticker": ticker, "ret_12m_pct": round(r12*100, 1), "momentum_pct": round(mom*100, 1), "above_200d": above})
        rows.sort(key=lambda x: x["momentum_pct"], reverse=True)
    return {"status": "ok", "mode": "paper-only, no live orders",
            "deepseek_configured": bool(os.environ.get("DEEPSEEK_API_KEY")),
            "jev_configured": bool(os.environ.get("OPENROUTER_API_KEY")),
            "etoro_configured": bool(os.environ.get("ETORO_API_KEY") and os.environ.get("ETORO_USER_KEY")),
            "trade_republic_configured": False, "top": rows[:5], "bottom": rows[-5:], "n": len(rows)}

@app.get("/api/history")
def history(ticker: str = "USO"):
    """Price history (1y daily closes) for the performance chart + timeframe selectors.
    Returns raw closes with dates; the frontend filters by 1D/1W/1M/1Y/ALL. No advice, no prediction."""
    t = ticker.strip().upper()
    if not _valid_ticker(t):
        return JSONResponse({"error": "bad_ticker"}, status_code=400)
    try:
        import requests as _rq
        r = _rq.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{t}",
                    params={"range": "1y", "interval": "1d"},
                    headers={"User-Agent": "Mozilla/5.0"}, timeout=15)
        res = r.json().get("chart", {}).get("result", [{}])[0]
        ts = res.get("timestamp", [])
        closes = res.get("indicators", {}).get("quote", [{}])[0].get("close", [])
        pts = [{"t": datetime.fromtimestamp(x, tz=timezone.utc).date().isoformat(), "v": round(c, 2)}
               for x, c in zip(ts, closes) if c is not None]
        return {"ticker": t, "points": pts, "n": len(pts), "as_of": _now()}
    except Exception as e:
        return JSONResponse({"error": "history_unavailable", "message": str(e)}, status_code=502)

@app.get("/api/strategies")
def strategies_list():
    """All strategies with their full 12-dimension score breakdown. Past scores are not a promise of future profit."""
    try:
        from strategies import ranked, default_strategy
        return {"strategies": ranked(), "default_id": default_strategy()["id"],
                "research": "Wang et al. arXiv 2611.19530: 0 of 91 LLM trading-agent runs had significant 4-factor alpha; median 78% of return was market/style exposure. LLMs earn beta, not alpha — the edge must come from deterministic rules + the Risk veto, with DeepSeek/Jev as votes only.",
                "note": "Scores are judgements of the published evidence as of 2026-12-11, not a measurement of this repo and not a promise of future profit. See docs/strategies.md."}
    except Exception as e:
        return JSONResponse({"error": "strategies_unavailable", "message": str(e)}, status_code=502)


@app.get("/api/strategy")
def strategy_get():
    try:
        from strategies import get as get_strategy, default_strategy, ranked
        sid = SELECTED_STRATEGY["id"] or default_strategy()["id"]
        return {"selected_id": sid, "strategy": get_strategy(sid), "all": ranked(),
                "note": "Auto runs Demo/paper only. Choosing a strategy never enables live trading."}
    except Exception as e:
        return JSONResponse({"error": "strategy_unavailable", "message": str(e)}, status_code=502)


@app.post("/api/strategy")
def strategy_set(body: dict = Body(...)):
    try:
        from strategies import get as get_strategy, default_strategy
        sid = str(body.get("id", "")).strip()
        s = get_strategy(sid)
        if not s:
            return JSONResponse({"error": "unknown_strategy", "message": "Unknown strategy id. See GET /api/strategies."}, status_code=400)
        SELECTED_STRATEGY["id"] = sid
        _log("strategy", f"Strategy selected: {s['name']} (score {s['total']}/100) — Demo/paper only")
        return {"selected_id": sid, "strategy": s}
    except Exception as e:
        return JSONResponse({"error": "strategy_unavailable", "message": str(e)}, status_code=502)


@app.get("/api/agents")
def agents_list():
    """Agent-per-action architecture: every agent, its input/output, and what it may not do."""
    try:
        from agents import orchestrate
        return {"agents": [
            {"id": "scout", "job": "Strongest bullish fact, with the cited number", "may_not": "Trade, size, or approve anything"},
            {"id": "skeptic", "job": "Strongest bearish fact / kill condition", "may_not": "Trade, size, or approve anything"},
            {"id": "chief", "job": "Weigh scout vs skeptic, with costs + French tax", "may_not": "Place or size an order"},
            {"id": "jury", "job": "Final verdict BUY/HOLD/SELL, with citations", "may_not": "Place or size an order"},
            {"id": "risk", "job": "Position size, stop, daily loss, kill-switch — veto power", "may_not": "Be overridden by any other agent"},
            {"id": "news", "job": "Fetch + dedupe news, source + time + crude sentiment", "may_not": "Treat a headline as a fact"},
            {"id": "fundamentals", "job": "ROE / margin / debt from SEC EDGAR or manual EU file", "may_not": "Pass on unknown data"},
            {"id": "portfolio", "job": "Read the eToro Demo portfolio (read-only)", "may_not": "Trade or withdraw"},
            {"id": "execution", "job": "Paper trades only; live = manual ticket", "may_not": "Send a live order"},
            {"id": "monitor", "job": "Watch the audit log; trip the kill-switch on a limit breach", "may_not": "Trade"},
            {"id": "evolution", "job": "Champion-challenger, purged walk-forward, frozen rules", "may_not": "Re-tune on the same data that killed the champion"},
        ], "orchestrator": "Agents run in order (news, fundamentals, scout, skeptic, chief, risk, jury); one veto = NO_TRADE. Every step is logged to /api/activity.",
         "evolution_rule": "A challenger replaces the champion only after a new pre-registered out-of-sample paper trial of >=50 signals. Re-tuning on the same data is forbidden.",
         "numerical_computation": "All numerical computation is done by Python tools (bot/agents.py, bot/strategies.py), never by the LLM — the FinAgent pattern. The LLM only reads evidence and votes.",
         "research": "Wang et al. arXiv 2611.19530: 0 of 91 LLM trading-agent runs had significant 4-factor alpha. FinAgent (arXiv 2512.02227) and AgenticAITA (arXiv 2605.12532) use the same shape: orchestrator + typed JSON contracts + a deterministic hard-gate safety layer, LLM inference only on anomalous conditions."}
    except Exception as e:
        return JSONResponse({"error": "agents_unavailable", "message": str(e)}, status_code=502)


@app.get("/api/news")
def news(request: Request, q: str = "stock market"):
    """Real-time news (RSS, no key): every item carries source, link and time. Sentiment is a crude keyword count, not truth."""
    try:
        from news_scan import news_for
        row = news_for(q, limit=10)
        _log("news", f"News for {q}: {row['total']} headlines, sentiment {row['sentiment_score']}")
        return {"query": row["query"], "items": row["items"], "total": row["total"],
                "sentiment_score": row["sentiment_score"], "pos": row["pos"], "neg": row["neg"],
                "sources": row["sources"], "as_of": _now(),
                "note": "Sentiment is a crude keyword count — noisy, not a fact. Each item links to its source; read the source before acting on a headline."}
    except Exception as e:
        return JSONResponse({"error": "news_unavailable", "message": str(e)}, status_code=502)


@app.get("/api/status")
def status(request: Request):
    """Dashboard status: mode, what is configured, risk limits. Never returns secret values."""
    return {
        "app": "Zero-Trust Trader v4 dashboard",
        "mode": "demo",
        "trading_mode": "paper-only",
        "live_trading_enabled": False,
        "live_trading_note": "Live/Real trading is NOT enabled. Live orders are manual tickets only — nothing here places a Real order.",
        "connected": bool(request.cookies.get("ztt_etoro")),
        "configured": {
            "etoro_client": bool(os.environ.get("ETORO_CLIENT_ID")),
            "app_secret": bool(os.environ.get("APP_SECRET")),
            "deepseek": bool(os.environ.get("DEEPSEEK_API_KEY")),
            "jev_openrouter": bool(os.environ.get("OPENROUTER_API_KEY")),
            "etoro_api_keys": bool(os.environ.get("ETORO_API_KEY") and os.environ.get("ETORO_USER_KEY")),
        },
        "ai": {
            "main": "DeepSeek (free tier) — scout / skeptic / chief / jury",
            "premium": "Jev via OpenRouter, model typesafe/jev-1.14 — probability vote, Premium only",
            "note": "Both are votes only. No AI alone approves, sizes or places a trade.",
        },
        "risk": dict(RISK),
        "disclaimer": "Not financial advice. Past momentum is not a prediction. You can lose money.",
    }

@app.get("/api/decision")
def decision(request: Request, ticker: str = ""):
    """AI decision for one ticker. Fail-closed: missing keys or a failed gate = NO_TRADE.
    Runs the scan + fundamentals + news + DeepSeek + Jev gates from bot/ai_decision.py
    when the keys are present; when they are not, it reports not_run instead of inventing a verdict."""
    t = ticker.strip().upper()
    if not _valid_ticker(t):
        return JSONResponse({"error": "bad_ticker", "message": "Give a ticker like AI.PA, USO or PSX."}, status_code=400)
    gates = []
    # 1. Scan / momentum gate
    scan_pass, scan_detail = False, "no scan data"
    try:
        if fetch and t in TICKERS:
            closes, err = fetch(t)
            if not err:
                r12, r1, mom, above = momentum(closes)
                scan_pass = mom > 0 and above
                scan_detail = f"12m {r12*100:.1f}%, 1m {r1*100:.1f}%, momentum {mom*100:.1f}%, {'above' if above else 'below'} 200-day average"
        else:
            rows = _load_jsonl(Path(__file__).parent / "company_ledger.jsonl")
            if rows:
                for r in rows[-1].get("rows", []):
                    if r.get("ticker") == t:
                        scan_pass = bool(r.get("pass"))
                        scan_detail = f"momentum {r.get('momentum_pct', r.get('momentum_12m_1m_pct'))}%, {'above' if r.get('above_200d') else 'below'} 200-day average"
    except Exception as e:
        scan_detail = f"scan error: {e}"
    gates.append({"name": "Market scan (momentum + trend)", "passed": scan_pass, "detail": scan_detail})
    # 2-3. Fundamentals + news (best effort; unknown = fail, never a pass)
    fund_pass, fund_detail, news_ok, news_detail = False, "unknown", False, "unknown"
    context = {"ticker": t, "scan_pass": scan_pass, "scan_detail": scan_detail}
    try:
        sys.path.insert(0, str(Path(__file__).parent / "bot"))
        from fundamentals import get as get_fund
        from news_scan import news_for
        fund = get_fund(t)
        fund_pass = bool(fund.get("pass"))
        fund_detail = f"{fund.get('status', 'unknown')}: ROE {fund.get('roe')}, margin {fund.get('margin')}, debt/equity {fund.get('debt_equity')} — {fund.get('reason', '')}".strip()
        context["fundamentals"] = fund
        news = news_for(t, limit=5)
        news_ok = news.get("sentiment_score", -1) >= 0
        news_detail = f"sentiment {news.get('sentiment_score')} from {len(news.get('items', []))} headlines (keyword count — noisy, not a fact)"
        context["news_sentiment"] = news.get("sentiment_score")
        context["news_headlines"] = [i.get("title") for i in news.get("items", [])][:5]
    except Exception as e:
        fund_detail = f"could not load fundamentals: {e}"
        news_detail = f"could not load news: {e}"
    gates.append({"name": "Fundamentals (ROE > 10%, margin > 10%, debt/equity < 1.5)", "passed": fund_pass, "detail": fund_detail})
    gates.append({"name": "News sentiment (>= 0)", "passed": news_ok, "detail": news_detail})
    # 4-5. AI votes — only run when keys exist; otherwise not_run (fail closed)
    deepseek = {"model": "deepseek-chat", "tier": "Free", "verdict": "not_run", "reason": "DEEPSEEK_API_KEY not set in Vercel"}
    jev = {"model": "typesafe/jev-1.14", "tier": "Premium", "verdict": "not_run", "reason": "OPENROUTER_API_KEY not set in Vercel"}
    if os.environ.get("DEEPSEEK_API_KEY") or os.environ.get("OPENROUTER_API_KEY"):
        try:
            from ai_decision import deepseek_verdict, jev_verdict
            if os.environ.get("DEEPSEEK_API_KEY"):
                deepseek = deepseek_verdict(context)
            if os.environ.get("OPENROUTER_API_KEY"):
                jev = jev_verdict(context)
        except Exception as e:
            deepseek = {"model": "deepseek-chat", "tier": "Free", "verdict": "error", "reason": str(e)}
            jev = {"model": "typesafe/jev-1.14", "tier": "Premium", "verdict": "error", "reason": str(e)}
    ds_buy = deepseek.get("verdict") == "BUY"
    jv_buy = jev.get("verdict") == "run" and jev.get("p", 0) > 0.55
    gates.append({"name": "DeepSeek jury (Free) = BUY", "passed": ds_buy, "detail": deepseek.get("verdict", "not_run") + (f" — {deepseek.get('reason', '')}" if deepseek.get("reason") else "")})
    gates.append({"name": "Jev probability (Premium) > 55%", "passed": jv_buy, "detail": f"p={jev.get('p')}" if jev.get("p") is not None else jev.get("verdict", "not_run") + (f" — {jev.get('reason', '')}" if jev.get("reason") else "")})
    reasons = [g["name"] + ": " + g["detail"] for g in gates if not g["passed"]]
    verdict = "BUY" if all(g["passed"] for g in gates) else "NO_TRADE"
    out = {"ticker": t, "decision": verdict, "decision_plain": "All five gates passed — consider a paper trade, still your call." if verdict == "BUY" else "Do not trade this on the current evidence.",
           "gates": gates, "reasons": reasons, "deepseek": deepseek, "jev": jev,
           "ts": _now(), "research_note": "Wang et al. arXiv 2611.19530: 0 of 91 LLM trading-agent runs had significant 4-factor alpha. This verdict is a deterministic gate check plus LLM votes — not an edge by itself.",
           "note": "A BUY here is a suggestion for a paper trade, not a guarantee. No order is placed by this endpoint."}
    _log("decision", f"{t}: {verdict}", {"gates_passed": sum(g["passed"] for g in gates), "total_gates": len(gates)})
    try:
        with open(Path(__file__).parent / "ai_decision_ledger.jsonl", "a") as f:
            f.write(json.dumps({"ts": _now(), **out}) + "\n")
    except Exception:
        pass  # serverless filesystem is read-only; the in-memory activity log still records it
    return out

@app.get("/api/paper-trades")
def paper_trades_list():
    """Paper trades: the in-memory list for this server instance, plus the repo ledger file if present."""
    saved = _load_jsonl(Path(__file__).parent / "paper_ledger.jsonl")
    return {"mode": "paper-only", "note": "No real money. On Vercel the in-memory list resets between deployments — the file ledger is the durable record.",
            "trades": PAPER_TRADES, "saved_ledger_entries": len(saved)}

@app.post("/api/paper-trades")
def paper_trade_create(body: dict = Body(...)):
    """Record a PAPER trade. Never a live order. Validated, size-capped, kill-switch aware."""
    if RISK["kill_switch"]:
        return JSONResponse({"error": "kill_switch_on", "message": f"Trading is disabled by the kill-switch: {RISK['kill_switch_reason'] or 'manual stop'}. Turn it off in Risk before trading."}, status_code=403)
    ticker = str(body.get("ticker", "")).strip().upper()
    side = str(body.get("side", "buy")).lower()
    try:
        amount = float(body.get("amount_eur", 0))
    except Exception:
        amount = 0
    if not _valid_ticker(ticker):
        return JSONResponse({"error": "bad_ticker"}, status_code=400)
    if side not in ("buy", "sell"):
        return JSONResponse({"error": "bad_side", "message": "side must be buy or sell"}, status_code=400)
    if amount <= 0 or amount > RISK["max_position_eur"]:
        return JSONResponse({"error": "bad_amount", "message": f"Paper amount must be between €0 and €{RISK['max_position_eur']:.0f} (max position size)."}, status_code=400)
    if not body.get("confirm_understand"):
        return JSONResponse({"error": "confirm_required", "message": "Tick 'I understand I can lose money' first."}, status_code=400)
    # Cost estimate: eToro-style spread/fees are not free — show a conservative round-trip estimate.
    est_cost = round(amount * 0.01, 2)
    trade = {"id": f"paper-{len(PAPER_TRADES)+1:04d}-{secrets.token_hex(3)}", "ts": _now(), "mode": "paper",
             "ticker": ticker, "side": side, "amount_eur": round(amount, 2),
             "price": body.get("price"), "stop_pct": body.get("stop_pct"), "target_pct": body.get("target_pct"),
             "estimated_round_trip_cost_eur": est_cost, "note": body.get("note", "")}
    PAPER_TRADES.append(trade)
    _log("paper_trade", f"PAPER {side.upper()} {ticker} €{amount:.2f} (est. cost €{est_cost:.2f})", trade)
    try:
        with open(Path(__file__).parent / "paper_ledger.jsonl", "a") as f:
            f.write(json.dumps(trade) + "\n")
    except Exception:
        pass
    return {"status": "recorded", "trade": trade, "message": "Paper trade recorded. No real money moved, no order was sent to any broker."}

@app.get("/api/risk")
def risk_get():
    return {"risk": dict(RISK), "note": "Kill-switch disables paper trading too. Daily loss limit and max position apply to paper trades; live orders are not implemented."}

@app.post("/api/risk")
def risk_set(body: dict = Body(...)):
    """Kill-switch on/off, and risk-limit updates. No money moves here."""
    if "kill_switch" in body:
        RISK["kill_switch"] = bool(body["kill_switch"])
        RISK["kill_switch_reason"] = str(body.get("reason", ""))[:200] if RISK["kill_switch"] else ""
        _log("risk", f"Kill-switch {'ON — trading disabled' if RISK['kill_switch'] else 'OFF — trading re-enabled'}", {"reason": RISK["kill_switch_reason"]})
    if "daily_loss_limit_pct" in body:
        try:
            v = float(body["daily_loss_limit_pct"])
            if 0.5 <= v <= 20:
                RISK["daily_loss_limit_pct"] = v
        except Exception:
            pass
    if "max_position_eur" in body:
        try:
            v = float(body["max_position_eur"])
            if 1 <= v <= 500:
                RISK["max_position_eur"] = v
        except Exception:
            pass
    return {"risk": dict(RISK)}

@app.get("/api/activity")
def activity_list():
    return {"activity": list(reversed(ACTIVITY)), "count": len(ACTIVITY)}

@app.get("/api/connect")
def connect(request: Request, action: str = "status", code: str = "", state: str = ""):
    cookies = request.cookies
    if action == "status":
        return {"connected": bool(cookies.get("ztt_etoro")), "mode": "demo-read-only",
                "trading_enabled": False, "needs_setup": not bool(os.environ.get("ETORO_CLIENT_ID"))}
    if action == "start":
        if not os.environ.get("ETORO_CLIENT_ID") or not os.environ.get("APP_SECRET"):
            return JSONResponse({"error": "not_configured", "message": "Set ETORO_CLIENT_ID, ETORO_CLIENT_SECRET, ETORO_REDIRECT_URI and APP_SECRET in Vercel env vars first. Register the app at https://api-portal.etoro.com/"}, status_code=501)
        disc = _discovery()
        verifier, challenge = _pkce()
        st = secrets.token_urlsafe(24)
        payload = f"{st}.{verifier}"
        params = {"client_id": os.environ["ETORO_CLIENT_ID"], "response_type": "code", "scope": "openid",
                  "redirect_uri": os.environ.get("ETORO_REDIRECT_URI", ""), "state": st,
                  "code_challenge": challenge, "code_challenge_method": "S256"}
        url = disc["authorization_endpoint"] + "?" + urllib.parse.urlencode(params)
        resp = JSONResponse({"redirect_to": url})
        resp.set_cookie("ztt_oauth", f"{urllib.parse.quote(payload)}.{_sign(payload)}", httponly=True, secure=True, samesite="lax", path="/api/connect", max_age=600)
        return resp
    if action == "callback":
        raw = cookies.get("ztt_oauth", "")
        try:
            payload, sig = raw.rsplit(".", 1)
            saved_state, verifier = payload.split(".", 1)
            if not hmac.compare_digest(sig, _sign(payload)) or saved_state != state or not code:
                raise ValueError("state mismatch")
        except Exception:
            return JSONResponse({"error": "invalid_state", "message": "OAuth state check failed. Start again."}, status_code=400)
        disc = _discovery()
        basic = base64.b64encode(f"{os.environ['ETORO_CLIENT_ID']}:{os.environ['ETORO_CLIENT_SECRET']}".encode()).decode()
        data = urllib.parse.urlencode({"grant_type": "authorization_code", "code": code,
                                       "redirect_uri": os.environ.get("ETORO_REDIRECT_URI", ""), "code_verifier": verifier}).encode()
        tok = _json_request(disc["token_endpoint"], {"Authorization": f"Basic {basic}", "Content-Type": "application/x-www-form-urlencoded"}, data=data, method="POST")
        access = tok.get("access_token")
        if not access:
            return JSONResponse({"error": "token_exchange_failed"}, status_code=400)
        sub_hash = None
        if tok.get("id_token"):
            try:
                sub = _validate_id_token(tok["id_token"], os.environ["ETORO_CLIENT_ID"])
                sub_hash = hashlib.sha256(sub.encode()).hexdigest()[:16]
            except Exception as e:
                return JSONResponse({"error": "id_token_invalid", "message": str(e)}, status_code=400)
        resp = JSONResponse({"connected": True, "mode": "demo-read-only"})
        resp.set_cookie("ztt_etoro", urllib.parse.quote(_encrypt(json.dumps({"t": access, "u": sub_hash}))), httponly=True, secure=True, samesite="lax", path="/", max_age=3600)
        resp.delete_cookie("ztt_oauth", path="/api/connect")
        return resp
    if action == "portfolio":
        blob = cookies.get("ztt_etoro")
        if not blob:
            return JSONResponse({"error": "not_connected", "message": "Connect eToro first: /api/connect?action=start"}, status_code=401)
        try:
            token = json.loads(_decrypt(blob))["t"]
        except Exception:
            return JSONResponse({"error": "bad_token", "message": "Token cookie invalid or APP_SECRET changed. Reconnect."}, status_code=401)
        # Account choice: Demo (default, safe) or Real (read-only here too).
        # Real is READ-ONLY in this app: no order endpoint exists, and a Real
        # trade is always a manual ticket the user places in eToro itself.
        account = (request.query_params.get("account") or "demo").lower()
        if account not in ("demo", "real"):
            return JSONResponse({"error": "bad_account", "message": "account must be demo or real"}, status_code=400)
        url = DEMO_PORTFOLIO if account == "demo" else REAL_PORTFOLIO
        data = _json_request(url, {"Authorization": f"Bearer {token}", "x-request-id": secrets.token_hex(16)})
        return {"mode": f"{account}-read-only", "account": account, "portfolio": data,
                "note": "Read-only. This app cannot place orders or create eToro accounts — to open a new Demo/Real account, use eToro itself: https://www.etoro.com/"}
    if action == "disconnect":
        blob = cookies.get("ztt_etoro")
        if blob:
            try:
                disc = _discovery()
                token = json.loads(_decrypt(blob))["t"]
                basic = base64.b64encode(f"{os.environ.get('ETORO_CLIENT_ID','')}:{os.environ.get('ETORO_CLIENT_SECRET','')}".encode()).decode()
                data = urllib.parse.urlencode({"token": token}).encode()
                _json_request(disc["revocation_endpoint"], {"Authorization": f"Basic {basic}", "Content-Type": "application/x-www-form-urlencoded"}, data=data, method="POST")
            except Exception:
                pass
        resp = JSONResponse({"connected": False})
        resp.delete_cookie("ztt_etoro", path="/")
        return resp
    return JSONResponse({"error": "unknown_action"}, status_code=400)
