# eToro integration — Zero-Trust Trader

Real account read-only by default, Demo optional. Paper trading places
no real orders. Not financial advice. You can lose money.
No live Real trading, no auto live orders, no broker order endpoint.

## Sign-in portal

- `/login` is the dedicated sign-in portal — the single sign-in door.
  Login is **not** a dashboard section or modal.
- Flow: `/login` → `GET /api/connect?action=start` (PKCE S256, signed
  state cookie, 10 min) → eToro SSO authorize (`scope=openid`
  only, see below) →
  `GET /api/connect?action=callback` → token exchange (Basic auth,
  `authorization_code` + `code_verifier`) → JWKS-validated ID token
  (RS256, issuer `https://www.etoro.com`, audience = client id) →
  access token stored **only** in an encrypted, httpOnly cookie
  (`ztt_etoro`, 1 hour, carrying the chosen account) → cookie
  persistence verified (below) → **302 redirect
  to `/portfolio?connected=1&account=real`** (or `account=demo` when
  Demo was explicitly chosen). Failures redirect to
  `/login?error=<code>` with a human-readable
  banner. The browser never lands on raw JSON. When eToro itself
  refuses, its error code and description show under the banner
  (for example "eToro reported: invalid_scope. …"), so a scope or
  grant problem can be told apart from a cancel. Only
  `access_denied` is shown as a cancel. Provider text is untrusted:
  `src/lib/provider-error.ts` sanitises it before the redirect and
  the login page sanitises it again before rendering. Codes must
  look like OAuth codes and descriptions must be short plain
  sentences. Anything with a URL, address, phone number, long
  token-like string or secret in it is dropped whole. `error_uri`
  is never forwarded, and the banner strips the provider detail
  from the URL once it has read it.
- Multi-tab safe: each pending sign-in gets its own signed state
  cookie (`ztt_oauth_<issued-at>_<hash of state>`, 10 min, sign-in
  path only; at most 5 pending, oldest/expired pruned at start), so
  starting sign-in in a second tab cannot overwrite the first tab's
  state/PKCE verifier/nonce. The callback consumes and expires only
  the flow whose state matches; an unmatched callback expires
  nothing. The legacy single `ztt_oauth` cookie is still accepted
  for flows started before this change.
- Cookie persistence is verified before the dashboard redirect:
  the exact session-cookie value must fit the ~4096-byte browser
  cookie limit and decrypt round-trip for the chosen account, the
  `Set-Cookie` header must be present on the response, and the
  browser must return the cookie on the `action=session-check` hop.
  A cookie the browser silently dropped lands on
  `/login?error=session_cookie_failed` instead of a signed-out
  dashboard with no explanation.
- Stage diagnostics: every sign-in stage (`authorize_start`,
  `callback_received`, `state_check`, `token_exchange`,
  `id_token_check`, `session_create`,
  `cookie_persistence_precheck`, `cookie_persistence_check`) logs
  one structured, redacted JSON line (`etoro_auth_stage`) with an
  allowlisted `failure_category` (for example `state_mismatch`,
  `flow_cookie_missing`, `invalid_grant`, `provider_http_5xx`,
  `expired`, `audience_mismatch`, `claim_mismatch`,
  `value_too_large`, `value_not_returned`). Codes, state, nonces,
  tokens, subjects, cookie values and raw provider messages are
  never logged; mapping lives in `src/lib/auth-diagnostics.ts`.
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

## Scopes: read this

**Requested at sign-in today: `openid` only**
(`ETORO_OAUTH_SCOPES` in `src/lib/etoro.ts`, also shown by
`GET /api/etoro/health` as `scopes_requested`). That is the request
that worked before PR #37 against the original broad app
registration.

PR #37 changed the authorize request to also name the exact
prefixed read scopes from eToro's primary API docs
(api-portal.etoro.com, OpenAPI v1.461.0, checked 2026-12-14).
Owner sign-in then failed silently at eToro, with no callback and
no error code. The owner confirmed the app registration holds
unprefixed scope names, so it likely lacks the exact prefixed
names, and eToro refuses an authorize request that names a scope
the registration does not contain. The prefixed scopes are
therefore **not requested** until the registration is proven to
contain them. Nothing in the UI, health output or docs should
claim otherwise.

Exact names for a future re-enable
(`ETORO_FUTURE_READ_SCOPES`, shown by health as
`scopes_future_read_not_requested`). Each operation lists
alternative scopes in the primary docs, and a token needs only one
of them:

| Scope | Grants |
|---|---|
| `openid` | ID token and sign-in identity. Requested today. |
| `etoro-public:trade.real:read` | Real portfolio and Real aggregate. The aggregate accepts only this scope. The portfolio also accepts `real:read`, so requesting both pairs would be broader. |
| `etoro-public:trade.demo:read` | Demo portfolio and Demo aggregate. |
| `etoro-public:market-data:read` | Instrument names and rates enrichment. |

- **Not requested, now or later:**
  `etoro-public:money.balance:read`. It gates only
  `GET /api/v1/balances`, which this app does not call. Balances
  come from the portfolio and aggregate reads.
- **Never used:** any write, trading, transfer or withdrawal
  scope. There is no order endpoint in this app, so a granted write
  scope cannot be exercised by this code. It should still be
  removed from the registration, in the order below.
- **Re-enable order, do not skip steps:**
  1. In the eToro Builders Portal (builders.etoro.com), add or
     confirm the exact prefixed names above, plus `openid`, in the
     app registration. Keep proof of what the portal shows. Do not
     remove the existing scopes yet, because today's `openid`-only
     sign-in and the portfolio reads depend on the current
     registration.
  2. Change `ETORO_OAUTH_SCOPES` in a PR to request `openid` plus
     the three prefixed read scopes. Verify a live sign-in and a
     Real and Demo portfolio read.
  3. Only after that passes, remove every other scope from the
     registration and rotate the client secret.
- A failed Real read is shown as a failure, with Demo offered as an
  explicit fallback. Demo data is never silently substituted or
  labelled Real.
- If sign-in fails at eToro without calling back, `/login` now
  detects the unfinished attempt and shows an error with a retry,
  instead of looking like nothing happened.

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
If the aggregate read fails, for example when the token lacks the
scope the aggregate needs, the breakdown is still served with a
warning.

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
Optional diagnostic: `ETORO_OAUTH_NONCE=off` drops the authorize
`nonce` parameter and the expected-nonce check, to A/B test
whether the nonce itself breaks sign-in. Unset (the default) keeps
the nonce on. Do not leave it off after the test. The
`authorize_start` log line records which side of the test a flow
started on (`claim_mode`), and `id_token_check` records
`claim_expected`, so the two runs can be compared in the logs.

Preview retry: local `npm run build`, lint and tsc pass on this commit; if Vercel still fails, read the deployment build log in the dashboard (the log text is not exposed via the API/email).
