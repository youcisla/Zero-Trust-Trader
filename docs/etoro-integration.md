# eToro integration — Zero-Trust Trader

Demo / paper only. Not financial advice. You can lose money.
No live Real trading, no auto live orders, no broker order endpoint.

## Sign-in portal

- `/login` is the dedicated sign-in portal. The dashboard header also
  opens the same portal in a modal. Login is **not** a dashboard section.
- Flow: `/login` → `GET /api/connect?action=start` (PKCE S256, signed
  state cookie, 10 min) → eToro SSO authorize (`scope=openid`) →
  `GET /api/connect?action=callback` → token exchange (Basic auth,
  `authorization_code` + `code_verifier`) → JWKS-validated ID token
  (RS256, issuer `https://www.etoro.com`, audience = client id) →
  access token stored **only** in an encrypted, httpOnly cookie
  (`ztt_etoro`, 1 hour) → **302 redirect to `/?connected=1#portfolio`**.
  Failures redirect to `/?error=<code>#connect` with a human-readable
  banner. The browser never lands on raw JSON.
- Disconnect (`action=disconnect`) revokes the token at eToro
  (best-effort) and deletes the cookie.

## Endpoints used

| Purpose | Endpoint |
|---|---|
| Discovery | `GET https://www.etoro.com/.well-known/openid-configuration` |
| Authorize | `authorization_endpoint` from discovery (code + PKCE) |
| Token | `POST token_endpoint` |
| Revoke | `POST revocation_endpoint` |
| Demo portfolio | `GET https://public-api.etoro.com/api/v1/trading/info/demo/portfolio` |
| Real portfolio (read-only) | `GET https://public-api.etoro.com/api/v1/trading/info/portfolio` |
| Instrument names | `GET https://public-api.etoro.com/api/v1/market-data/instruments?instrumentIds=…` |
| Live rates | `GET https://public-api.etoro.com/api/v1/market-data/instruments/rates?instrumentIds=…` |
| Instrument search | `GET https://public-api.etoro.com/api/v1/market-data/search?query=…` |

Headers on public-API calls: `Authorization: Bearer <token>`,
`x-request-id: <uuid>`, `Accept: application/json`. 15 s timeout.

Prices/catalogue fallback is Yahoo Finance (labelled in the UI):
the searchable universe (`src/lib/universe.ts`, `/api/universe`) is
Yahoo symbols; eToro market-data enriches portfolio instruments when
a token is present. Candles come from Yahoo OHLCV (`/api/history`),
rendered with TradingView Lightweight Charts.

## Scopes — read this

- Used: `openid` sign-in; Demo portfolio read first, Real read-only.
- **Never used:** write/trading scopes. There is no order endpoint in
  this app, so a granted write scope cannot be exercised by this code.
- The app owner granted almost all scopes when creating the eToro app.
  **Recommendation: narrow them** in the eToro Builders Portal
  (builders.etoro.com) to Demo read only, and rotate the client secret
  after narrowing. Least privilege is the professional default.

## Token lifecycle & errors

- Cookie: encrypted (Fernet-compatible, key from `APP_SECRET`),
  httpOnly, Secure, SameSite=Lax, 1 hour. No token in a database,
  log, or repo. Subject (`sub`) is stored only as a truncated hash.
- `401/403` from eToro → `etoro_token_expired`: cookie cleared, UI
  prompts sign-in again at `/login`. Nothing was traded.
- `429` → `etoro_rate_limited`; `5xx`/network → human-readable
  unavailable message. Enrichment failures (names/rates) degrade to
  IDs / “—” with a warning, never invented values.
- `GET /api/etoro/health` shows, without secrets: which env vars are
  configured, whether a token cookie is present, scopes/endpoints,
  and the last portfolio fetch time/outcome.

## Portfolio mapping

From `clientPortfolio`: `credit` = available cash, `positions[]` +
`mirrors[].positions[]` = open positions (direction from `isBuy`,
units, `openRate`, amount invested, `unrealizedPnL.pnL`),
`orders[]` + `ordersForOpen[]` = pending orders,
`history[]` / `closedPositions[]` = closed trades + realized P&L
**if eToro returns them**. Equity is labelled an estimate:
cash + invested + unrealized P&L. Any field eToro does not return
shows “—” and is listed under “eToro did not return: …”.
Raw response is available in a collapsed details panel for checking.

## NOT implemented (by design)

- **Live orders** (open/close/modify, Demo or Real): no endpoint,
  no code path. A Real trade is a manual ticket in eToro itself.
- **Account creation**: eToro does not offer creating Demo/Real
  accounts through this app/API. Open accounts at etoro.com.
- **Withdrawals / deposits**: never.
- **Copy trading / mirrors management**: mirrors are displayed
  read-only if present; never created or changed here.

## Env vars (Vercel, server-side only, never `NEXT_PUBLIC_`)

`ETORO_CLIENT_ID`, `ETORO_CLIENT_SECRET`,
`ETORO_REDIRECT_URI=https://youcisla-trade-bot.vercel.app/api/connect?action=callback`,
`APP_SECRET` (32+ random chars), `DEEPSEEK_API_KEY`,
`OPENROUTER_API_KEY`. Values are never shown in the UI or health API.

Preview retry: local `npm run build`, lint and tsc pass on this commit; if Vercel still fails, read the deployment build log in the dashboard (the log text is not exposed via the API/email).
