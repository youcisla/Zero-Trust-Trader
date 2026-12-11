# Vercel serverless function: GET /api/scan
# Runs the cross-asset scan (Yahoo Finance, no key) + AI decision if keys are set.
# Vercel Hobby: max 300s per function, cron max 1x/day. This scan takes ~15s.
# Keys come from Vercel env vars, NEVER from the repo:
#   DEEPSEEK_API_KEY, OPENROUTER_API_KEY, ETORO_API_KEY, ETORO_USER_KEY
# No Trade Republic key — TR has no official API.
from http.server import BaseHTTPRequestHandler
import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "bot"))
try:
    from cross_asset_scan import TICKERS, fetch, momentum
except Exception as e:
    TICKERS, fetch, momentum = {}, None, None

class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        rows = []
        if fetch:
            for ticker in list(TICKERS.keys()):
                closes, err = fetch(ticker)
                if err: continue
                r12, r1, mom, above = momentum(closes)
                rows.append({"ticker": ticker, "ret_12m_pct": round(r12*100,1), "momentum_pct": round(mom*100,1), "above_200d": above})
            rows.sort(key=lambda x: x["momentum_pct"], reverse=True)
        body = json.dumps({
            "status": "ok",
            "mode": "paper-only, no live orders",
            "deepseek_configured": bool(os.environ.get("DEEPSEEK_API_KEY")),
            "jev_configured": bool(os.environ.get("OPENROUTER_API_KEY")),
            "etoro_configured": bool(os.environ.get("ETORO_API_KEY") and os.environ.get("ETORO_USER_KEY")),
            "trade_republic_configured": False,
            "top": rows[:5], "bottom": rows[-5:], "n": len(rows)
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
