"""Zero-Trust Trader v2 — single FastAPI app for Vercel.

Vercel's current Python runtime loads ONE app named `app` from a
detected entrypoint (main.py / app.py / index.py, or [tool.vercel]
entrypoint in pyproject.toml). It does NOT run multiple old-style
BaseHTTPRequestHandler files in api/. The previous api/scan.py +
api/connect.py layout therefore failed with:
  "No python entrypoint found in default locations"
This file is the fix: one FastAPI app, all routes here.

Routes:
  GET /                         -> index.html (connect page)
  GET /api/scan                 -> cross-asset momentum scan, paper-only
  GET /api/connect?action=...   -> eToro OAuth SSO (Demo, read-only)
  GET /api/connect?action=status|start|callback|portfolio|disconnect

Env vars (Vercel, never in repo):
  DEEPSEEK_API_KEY, OPENROUTER_API_KEY, ETORO_API_KEY, ETORO_USER_KEY
  ETORO_CLIENT_ID, ETORO_CLIENT_SECRET,
  ETORO_REDIRECT_URI=https://youcisla-trade-bot.vercel.app/api/connect?action=callback
  APP_SECRET
"""
import base64, hashlib, hmac, json, os, secrets, sys, urllib.parse, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "bot"))
try:
    from cross_asset_scan import TICKERS, fetch, momentum
except Exception:
    TICKERS, fetch, momentum = {}, None, None

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

app = FastAPI(title="Zero-Trust Trader v2")
DISCOVERY_URL = "https://www.etoro.com/.well-known/openid-configuration"
DEMO_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/demo/portfolio"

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
            return JSONResponse({"error": "not_connected", "message": "Connect eToro Demo first: /api/connect?action=start"}, status_code=401)
        try:
            token = json.loads(_decrypt(blob))["t"]
        except Exception:
            return JSONResponse({"error": "bad_token", "message": "Token cookie invalid or APP_SECRET changed. Reconnect."}, status_code=401)
        data = _json_request(DEMO_PORTFOLIO, {"Authorization": f"Bearer {token}", "x-request-id": secrets.token_hex(16)})
        return {"mode": "demo-read-only", "portfolio": data}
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
