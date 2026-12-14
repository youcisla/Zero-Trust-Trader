# eToro integration — Zero-Trust Trader

Real account read-only by default, Demo optional. Paper trading places
no real orders. Not financial advice. You can lose money.
No live Real trading, no auto live orders, no broker order endpoint.

## Sign-in portal

- `/login` is the dedicated sign-in portal — the single sign-in door.
  Login is **not** a dashboard section or modal.
- Flow: `/login` → `GET /api/connect?action=start` (PKCE S256, signed
  state cookie, 10 min) → eToro SSO authorize (exact read-only
  scopes, see below) →
  `GET /api/connect?action=callback` → token exchange (Basic auth,
  `authorization_code` + `code_verifier`) → JWKS-validated ID token
  (RS256, issuer `https://www.etoro.com`, audience = client id) →
  access token stored **only** in an encrypted, httpOnly cookie
  (`ztt_etoro`, 1 hour, carrying the chosen account) → **302 redirect
  to `/portfolio?connected=1&account=real`** (or `account=demo` when
  Demo was explicitly chosen). Failures redirect to
  `/login?error=<code>` with a human-readable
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
| Real portfolio (read-only, default) | `GET https://public-api.etoro.com/api/v1/trading/info/portfolio` |
| Demo portfolio (optional) | `GET https://public-api.etoro.com/api/v1/trading/info/demo/portfolio` |
| Real aggregate totals (best-effort) | `GET https://public-api.etoro.com/api/v1/trading/info/aggregate-portfolio` |
| Demo aggregate totals (best-effort) | `GET https://public-api.etoro.com/api/v1/trading/info/demo/aggregate-portfolio` |
| Instrument names | `GET https://public-api.etoro.com/api/v1/market-data/instruments?instrumentIds=…` |
| Live rates | `GET https://public-api.etoro.com/api/v1/market-data/instruments/rates?instrumentIds=…` |
| Instrument search (helper in code, not currently called) | `GET https://public-api.etoro.com/api/v1/market-data/search?query=…` |

Headers on public-API calls: `Authorization: Bearer <token>`,
`x-request-id: <uuid>`, `Accept: application/json`. 15 s timeout.

Prices/catalogue fallback is Yahoo Finance (labelled in the UI):
the searchable universe (`src/lib/universe.ts`, `/api/universe`) is
Yahoo symbols; eToro market-data enriches portfolio instruments when
a token is present. Candles come from Yahoo OHLCV (`/api/history`),
rendered with TradingView Lightweight Charts.

## Scopes — read this

Verified against eToro's primary API portal (api-portal.etoro.com,
OpenAPI v1.461.0, checked 2026-12-14). Each operation lists
alternative scopes; a token needs only ONE of them.

Requested at sign-in (`ETORO_OAUTH_SCOPES` in `src/lib/etoro.ts`,
also shown by `GET /api/etoro/health` as `scopes_requested`):

| Scope | Grants |
|---|---|
| `openid` | ID token / sign-in identity |
| `etoro-public:trade.real:read` | Real portfolio **and** Real aggregate (aggregate accepts only this scope; portfolio also accepts `real:read`, so requesting both pairs would be broader) |
| `etoro-public:trade.demo:read` | Demo portfolio **and** Demo aggregate |
| `etoro-public:market-data:read` | Instrument names/rates enrichment |

- **Not requested:** `etoro-public:money.balance:read` — it gates only
  `GET /api/v1/balances` (aggregated balances across account types),
  which this app does not call. Balances come from the portfolio and
  aggregate reads, so it is not required for balances here. This
  resolves the earlier "verify before removing" caution.
- **Never used:** any write/trading/transfer/withdrawal scope. There
  is no order endpoint in this app, so a granted write scope cannot
  be exercised by this code — but it should not be granted anyway.
- **Owner action:** narrow the app registration in the eToro
  Builders Portal (builders.etoro.com) to exactly the four scopes
  above, remove everything else, then rotate the client secret.
  Order matters: requesting a scope the registration lacks fails
  authorization, so update the registration **before** deploying a
  scope change, and verify with a live sign-in after. A failed Real
  read is shown as a failure with Demo offered as an explicit
  fallback — Demo data is never silently substituted or labelled Real.

## Token lifecycle & errors

- Cookie: encrypted (Fernet-compatible, key from `APP_SECRET`),
  httpOnly, Secure, SameSite=Lax, 1 hour. No token in a database,
  log, or repo. Subject (`sub`) is stored only as a truncated hash.
- Error taxonomy (`EtoroError.category` + `retryable`, returned by
  the portfolio API as `error_category` / `retryable` /
  `retry_after_seconds`): `401` → `etoro_token_expired`
  (`auth_expired`, cookie cleared, sign in again at `/login`);
  `403` → `etoro_forbidden` (`forbidden_scope`, cookie kept);
  `429` → `etoro_rate_limited` (`rate_limited`, retryable,
  `Retry-After` honoured when eToro sends it; documented limit
  60 requests/60 s shared across related endpoints);
  `400`/`422` → `etoro_bad_request`; `404` → `etoro_not_found`;
  `5xx` → `etoro_unavailable` (`provider_unavailable`, retryable);
  network → `etoro_network` (retryable); unreadable body →
  `etoro_bad_response` (retryable). Nothing was traded in any case.
- Enrichment failures (names/rates/aggregate) degrade to IDs / “—” /
  breakdown-only with a warning naming the error code, never
  invented values.
- `GET /api/etoro/health` shows, without secrets: which env vars are
  configured, whether a token cookie is present, and the
  scopes/endpoints used. It must not expose per-account data (such as
  the last fetcher's position count) to unauthenticated callers.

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

Aggregate totals (best-effort, sanitised allowlist — `cid`/`mirrorId`
stripped) carry eToro-defined semantics: `accountAvailableCash` =
`accountBalance` − `accountFrozenCash` (reserved for pending orders);
`accountTotalValue` = available cash + `accountTotalUsedMargin` +
`accountCurrentPnl`; `accountCurrency` is the account base currency.
If the aggregate read fails (e.g. an older token without
`trade.*:read`), the breakdown is still served with a warning.

Freshness: the portfolio API returns `fetched_at` (when the portfolio
read completed), `age_seconds`, `stale` and `stale_after_seconds`
(90 s = three missed 30 s polls), plus `snapshot_at` /
`snapshot_age_seconds` / `snapshot_stale` from the aggregate
`timestamp` (when eToro calculated that snapshot). Unknown or
future-dated timestamps count as stale, never fresh. Polling is not
streaming; delayed is not live.

## NOT implemented (by design)

- **Live orders** (open/close/modify, Real or Demo): no endpoint,
  no code path. A Real trade is a manual ticket in eToro itself.
- **Account creation**: eToro does not offer creating Real/Demo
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
