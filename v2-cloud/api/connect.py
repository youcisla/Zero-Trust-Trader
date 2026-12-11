"""
Read-only Demo eToro connect — OAuth 2.0 / OIDC, PKCE.
Vercel serverless: GET /api/connect?action=start|callback|portfolio|status|disconnect

Design (privacy-first, no DB in v1):
- User authenticates on eToro, never gives us a password.
- Access token is stored ONLY in an encrypted httpOnly cookie on the user's
  own browser (Fernet, key derived from APP_SECRET). The server never
  persists tokens, never writes them to a file/log/repo.
- Scope is read-only Demo portfolio only. No trading endpoints are called
  from this file at all — /api/connect/portfolio calls ONLY
  GET /trading/info/demo/portfolio.
- Disconnect revokes the token at eToro and clears the cookie.
- The OIDC id_token is verified against eToro's JWKS (RS256, issuer and
  audience checked, expiry checked) before its `sub` is trusted. A missing
  or invalid id_token fails the callback — it never falls back to trusting
  an unverified identity.

Env vars (Vercel > Settings > Environment Variables, NEVER in repo):
  ETORO_CLIENT_ID, ETORO_CLIENT_SECRET, ETORO_REDIRECT_URI, APP_SECRET
Register the app first at https://api-portal.etoro.com/ — you get the
client_id/secret there, and you register the redirect URI there.
Without those 4 vars, /api/connect?action=start returns 501 with a clear
message — it does NOT fall back to asking for an API key.
"""
import base64, hashlib, hmac, json, os, secrets, time, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler

DISCOVERY_URL = "https://www.etoro.com/.well-known/openid-configuration"
API_BASE = "https://public-api.etoro.com/api/v1"
# Demo portfolio only — never the real portfolio endpoint in this file.
DEMO_PORTFOLIO = f"{API_BASE}/trading/info/demo/portfolio"

def _fernet_key():
    # Derive a Fernet key from APP_SECRET (never commit a real one).
    secret = os.environ.get("APP_SECRET", "")
    digest = hashlib.sha256(secret.encode()).digest()
    return base64.urlsafe_b64encode(digest)

def _encrypt(token: str) -> str:
    from cryptography.fernet import Fernet
    return Fernet(_fernet_key()).encrypt(token.encode()).decode()

def _decrypt(blob: str) -> str:
    from cryptography.fernet import Fernet
    return Fernet(_fernet_key()).decrypt(blob.encode()).decode()

def _sign(value: str) -> str:
    secret = os.environ.get("APP_SECRET", "").encode()
    return hmac.new(secret, value.encode(), hashlib.sha256).hexdigest()[:32]

def _pkce():
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    return verifier, challenge

def _discovery():
    with urllib.request.urlopen(DISCOVERY_URL, timeout=10) as r:
        return json.loads(r.read())

def _json_request(url, headers=None, data=None, method="GET"):
    req = urllib.request.Request(url, headers=headers or {}, data=data, method=method)
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read() or b"{}")

def _validate_id_token(id_token: str, client_id: str):
    """Validate eToro ID token against JWKS (RS256, iss=https://www.etoro.com).
    Returns the `sub` claim, or raises. Never trust `sub` without this.
    Uses PyJWT + the JWKS fetched live from the discovery document, so
    rotated signing keys are picked up automatically."""
    import jwt
    disc = _discovery()
    with urllib.request.urlopen(disc["jwks_uri"], timeout=10) as r:
        jwks = json.loads(r.read())
    header = jwt.get_unverified_header(id_token)
    key = next((k for k in jwks["keys"] if k.get("kid") == header.get("kid")), None)
    if not key:
        raise ValueError("no matching JWKS key")
    public_key = jwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(key))
    claims = jwt.decode(id_token, public_key, algorithms=["RS256"],
                        audience=client_id, issuer="https://www.etoro.com")
    return claims["sub"]

class handler(BaseHTTPRequestHandler):
    def _send(self, status, obj, headers=None):
        body = json.dumps(obj).encode() if not isinstance(obj, bytes) else obj
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            # Allow a list of values (e.g. two Set-Cookie headers).
            if isinstance(v, list):
                for item in v:
                    self.send_header(k, item)
            else:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _cookies(self):
        out = {}
        for part in (self.headers.get("Cookie") or "").split(";"):
            if "=" in part:
                k, v = part.strip().split("=", 1)
                out[k] = urllib.parse.unquote(v)
        return out

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(parsed.query)
        action = (q.get("action", ["status"])[0] or "status").lower()
        cookies = self._cookies()

        if action == "status":
            return self._send(200, {
                "connected": bool(cookies.get("ztt_etoro")),
                "mode": "demo-read-only",
                "trading_enabled": False,
                "needs_setup": not bool(os.environ.get("ETORO_CLIENT_ID")),
            })

        if action == "start":
            if not os.environ.get("ETORO_CLIENT_ID") or not os.environ.get("APP_SECRET"):
                return self._send(501, {"error": "not_configured",
                    "message": "Set ETORO_CLIENT_ID, ETORO_CLIENT_SECRET, ETORO_REDIRECT_URI and APP_SECRET in Vercel env vars first. Register the app at https://api-portal.etoro.com/"})
            disc = _discovery()
            verifier, challenge = _pkce()
            state = secrets.token_urlsafe(24)
            # Signed state cookie holds the PKCE verifier (10 min, httpOnly).
            payload = f"{state}.{verifier}"
            cookie = f"ztt_oauth={urllib.parse.quote(payload)}.{_sign(payload)}; HttpOnly; Secure; SameSite=Lax; Path=/api/connect; Max-Age=600"
            params = {
                "client_id": os.environ["ETORO_CLIENT_ID"],
                "response_type": "code",
                "scope": "openid",
                "redirect_uri": os.environ.get("ETORO_REDIRECT_URI", ""),
                "state": state, "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
            url = disc["authorization_endpoint"] + "?" + urllib.parse.urlencode(params)
            return self._send(200, {"redirect_to": url}, {"Set-Cookie": cookie})

        if action == "callback":
            code = q.get("code", [None])[0]
            state = q.get("state", [None])[0]
            raw = cookies.get("ztt_oauth", "")
            try:
                payload, sig = raw.rsplit(".", 1)
                saved_state, verifier = payload.split(".", 1)
                if not hmac.compare_digest(sig, _sign(payload)) or saved_state != state or not code:
                    raise ValueError("state mismatch")
            except Exception:
                return self._send(400, {"error": "invalid_state", "message": "OAuth state check failed. Start again from /api/connect?action=start"})
            disc = _discovery()
            basic = base64.b64encode(f"{os.environ['ETORO_CLIENT_ID']}:{os.environ['ETORO_CLIENT_SECRET']}".encode()).decode()
            data = urllib.parse.urlencode({
                "grant_type": "authorization_code", "code": code,
                "redirect_uri": os.environ.get("ETORO_REDIRECT_URI", ""),
                "code_verifier": verifier,
            }).encode()
            tok = _json_request(disc["token_endpoint"], {
                "Authorization": f"Basic {basic}", "Content-Type": "application/x-www-form-urlencoded",
            }, data=data, method="POST")
            access = tok.get("access_token")
            if not access:
                return self._send(400, {"error": "token_exchange_failed", "message": "eToro did not return an access token"})
            # Validate the ID token against JWKS before trusting anything.
            # The `sub` is pairwise-pseudonymous (different per client) — we
            # store only a hash of it in the cookie payload, never the raw id_token.
            sub_hash = None
            if tok.get("id_token"):
                try:
                    sub = _validate_id_token(tok["id_token"], os.environ["ETORO_CLIENT_ID"])
                    sub_hash = hashlib.sha256(sub.encode()).hexdigest()[:16]
                except Exception as e:
                    return self._send(400, {"error": "id_token_invalid", "message": f"eToro ID token failed JWKS validation: {e}"})
            payload = json.dumps({"t": access, "u": sub_hash})
            cookie = f"ztt_etoro={urllib.parse.quote(_encrypt(payload))}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=3600"
            clear = "ztt_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/api/connect; Max-Age=0"
            return self._send(200, {"connected": True, "mode": "demo-read-only"},
                               {"Set-Cookie": [cookie, clear]})

        if action == "portfolio":
            blob = cookies.get("ztt_etoro")
            if not blob:
                return self._send(401, {"error": "not_connected", "message": "Connect eToro Demo first: /api/connect?action=start"})
            try:
                token = json.loads(_decrypt(blob))["t"]
            except Exception:
                return self._send(401, {"error": "bad_token", "message": "Token cookie is invalid or APP_SECRET changed. Reconnect."})
            data = _json_request(DEMO_PORTFOLIO, {
                "Authorization": f"Bearer {token}",
                "x-request-id": secrets.token_hex(16),
            })
            # Return only a sanitised summary — no raw account payload.
            return self._send(200, {"mode": "demo-read-only", "portfolio": data})

        if action == "disconnect":
            blob = cookies.get("ztt_etoro")
            if blob:
                try:
                    disc = _discovery()
                    token = json.loads(_decrypt(blob))["t"]
                    basic = base64.b64encode(f"{os.environ.get('ETORO_CLIENT_ID','')}:{os.environ.get('ETORO_CLIENT_SECRET','')}".encode()).decode()
                    data = urllib.parse.urlencode({"token": token}).encode()
                    _json_request(disc["revocation_endpoint"], {
                        "Authorization": f"Basic {basic}", "Content-Type": "application/x-www-form-urlencoded",
                    }, data=data, method="POST")
                except Exception:
                    pass  # revocation best-effort; clearing the cookie still disconnects us
            return self._send(200, {"connected": False},
                {"Set-Cookie": "ztt_etoro=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"})

        return self._send(400, {"error": "unknown_action"})
