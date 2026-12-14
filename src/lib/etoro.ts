// eToro OAuth SSO (OpenID Connect + PKCE) and portfolio reads.
// Same flow as the FastAPI app: discovery → authorize (code + PKCE S256)
// → token exchange (Basic auth) → userinfo subject (or JWKS-validated
// ID token if returned, RS256, issuer
// https://www.etoro.com, audience = client id) → access token kept ONLY
// in an encrypted httpOnly cookie. No token in a database, log, or repo.
// The ID-token nonce claim is checked against the signed state cookie
// (see callback.ts), and portfolio data reaches the browser only
// through the allowlist sanitiser below (SEC-09).
// Portfolio reads only: Real by default, Demo optional — read-only both. There is
// NO order endpoint in this app, and it cannot create eToro accounts.

import { createRemoteJWKSet, jwtVerify } from "jose";
import { isValidOidcNonce, oidcNonceMatches } from "./callback";
import { portfolioInstrumentIds, summarizePortfolio, type PortfolioSummary } from "./portfolio";
import { sanitizeProviderErrorDescription } from "./provider-error";

export const DISCOVERY_URL = "https://www.etoro.com/.well-known/openid-configuration";
export const DEMO_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/demo/portfolio";
export const REAL_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/portfolio";
export const DEMO_AGGREGATE = "https://public-api.etoro.com/api/v1/trading/info/demo/aggregate-portfolio";
export const REAL_AGGREGATE = "https://public-api.etoro.com/api/v1/trading/info/aggregate-portfolio";

/**
 * OAuth scopes requested at sign-in: ONLY scopes registered on the
 * eToro app (owner decision 2026-12-14 — do not add an `openid`
 * registration). Builders Portal inspection that day: app Active,
 * redirect URI exact, 47 scopes registered. Every scope below was
 * verified in that list: `email`, `profile`,
 * `etoro-public:trade.real:read`, `etoro-public:trade.demo:read`,
 * `etoro-public:market-data:read`,
 * `etoro-public:money.balance:read`. `openid` is NOT registered,
 * and requesting it (alone, or with read scopes) never returned
 * from eToro, so it is not requested.
 *
 * Without `openid` there is no ID token. Identity comes from the
 * userinfo endpoint in eToro's discovery document
 * (https://www.etoro.com/api/sso/v1/userinfo), called with the
 * access token; a session is created only when it returns a
 * subject (`sub`). If eToro returns an ID token anyway, it is
 * still validated. No identity, no session — fail closed.
 * No write, trading, transfer or withdrawal scope is requested.
 * After a live sign-in passes, remove every other registered
 * scope and rotate the client secret. See docs/etoro-integration.md.
 */
export const ETORO_READ_SCOPES = [
  "etoro-public:trade.real:read",
  "etoro-public:trade.demo:read",
  "etoro-public:market-data:read",
  "etoro-public:money.balance:read",
] as const;
export const ETORO_OAUTH_SCOPES = [
  "email",
  "profile",
  ...ETORO_READ_SCOPES,
] as const;
export const ETORO_SCOPE_PARAM = ETORO_OAUTH_SCOPES.join(" ");
/** Back-compat alias for health/tests. */
export const ETORO_FUTURE_READ_SCOPES = ETORO_READ_SCOPES;
export const ETORO_SCOPE_GUIDANCE =
  "Sign-in requests only scopes registered on the eToro app: " +
  ETORO_OAUTH_SCOPES.join(", ") +
  ". openid is not registered and is not requested, so identity is " +
  "read from eToro's userinfo endpoint with the access token. After " +
  "a live sign-in passes, remove every other registered scope " +
  "(write, trading, transfer, withdrawal and the rest) and rotate " +
  "the client secret. This app never uses those scopes.";

/** Portfolio polling is 30 s in the UI; three missed polls = stale. */
export const ETORO_STALE_AFTER_SECONDS = 90;

/** Freshness of a fetched-at / snapshot timestamp. Unknown or
 *  future-dated (>60 s clock skew) timestamps are stale, never fresh. */
export function etoroFreshness(
  iso: string | null | undefined,
  nowMs = Date.now(),
): { ageSeconds: number | null; stale: boolean; staleAfterSeconds: number } {
  const t = typeof iso === "string" ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return { ageSeconds: null, stale: true, staleAfterSeconds: ETORO_STALE_AFTER_SECONDS };
  const ageSeconds = Math.round((nowMs - t) / 1000);
  if (ageSeconds < -60) return { ageSeconds: null, stale: true, staleAfterSeconds: ETORO_STALE_AFTER_SECONDS };
  const age = Math.max(0, ageSeconds);
  return { ageSeconds: age, stale: age > ETORO_STALE_AFTER_SECONDS, staleAfterSeconds: ETORO_STALE_AFTER_SECONDS };
}

/** Error taxonomy: category drives UI recovery, retryable drives
 *  whether an automatic/manual retry can plausibly succeed. */
export type EtoroErrorCategory =
  | "auth_expired" | "forbidden_scope" | "rate_limited"
  | "provider_unavailable" | "network" | "bad_response"
  | "bad_request" | "not_found" | "request_failed";

/** Typed eToro error: status + a human message the UI can show as-is. */
export class EtoroError extends Error {
  status: number; code: string;
  category: EtoroErrorCategory; retryable: boolean;
  retryAfterSeconds: number | null;
  constructor(
    status: number, code: string, message: string,
    opts: { category?: EtoroErrorCategory; retryable?: boolean; retryAfterSeconds?: number | null } = {},
  ) {
    super(message); this.status = status; this.code = code;
    this.category = opts.category ?? "request_failed";
    this.retryable = opts.retryable ?? false;
    this.retryAfterSeconds = opts.retryAfterSeconds ?? null;
  }
}
export function etoroHumanError(status: number, what: string): EtoroError {
  // `what` is interpolated into a user-visible message: keep it to a
  // short plain label even if a future caller passes untrusted text.
  what = String(what ?? "data").replace(/[^A-Za-z0-9 ,.'-]/g, "").trim().slice(0, 80) || "data";
  if (!Number.isInteger(status)) status = 0;
  if (status === 401)
    return new EtoroError(status, "etoro_token_expired",
      "Your eToro sign-in expired or was revoked. Please sign in again — nothing was traded.",
      { category: "auth_expired" });
  if (status === 403)
    return new EtoroError(status, "etoro_forbidden",
      "eToro refused this read (HTTP 403). This is usually app scopes, not expiry: the app may not be allowed this data. Nothing was traded.",
      { category: "forbidden_scope" });
  if (status === 429)
    return new EtoroError(status, "etoro_rate_limited",
      "eToro rate limit hit. Wait a minute and try again; your portfolio is unchanged.",
      { category: "rate_limited", retryable: true });
  if (status === 400 || status === 422)
    return new EtoroError(status, "etoro_bad_request",
      `eToro rejected the request (HTTP ${status}) while loading ${what}. Nothing was traded.`,
      { category: "bad_request" });
  if (status === 404)
    return new EtoroError(status, "etoro_not_found",
      `eToro could not find the account data (HTTP 404) while loading ${what}. Nothing was traded.`,
      { category: "not_found" });
  if (status >= 500)
    return new EtoroError(status, "etoro_unavailable",
      `eToro is unavailable right now (HTTP ${status}) while loading ${what}. Try again shortly.`,
      { category: "provider_unavailable", retryable: true });
  return new EtoroError(status, "etoro_request_failed",
    `eToro request failed (HTTP ${status}) while loading ${what}.`);
}
function requestId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("hex");
}

const hasControlOrSpace = (v: string): boolean => /[\u0000-\u0020\u007f]/.test(v);

export type Discovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
};

let discoveryCache: Discovery | null = null;

export async function discovery(): Promise<Discovery> {
  if (discoveryCache) return discoveryCache;
  const res = await fetch(DISCOVERY_URL, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`eToro discovery HTTP ${res.status}`);
  const disc = (await res.json().catch(() => null)) as Discovery | null;
  // Pin discovery endpoints before any secret is sent to them: https on
  // etoro.com (or a subdomain) only, issuer exactly as expected.
  const pinned = (u: unknown) => {
    if (typeof u !== "string" || u.length > 512) return false;
    try {
      const url = new URL(u);
      return url.protocol === "https:" && (url.hostname === "etoro.com" || url.hostname.endsWith(".etoro.com"));
    } catch {
      return false;
    }
  };
  if (
    !disc ||
    typeof disc !== "object" ||
    disc.issuer !== "https://www.etoro.com" ||
    ![disc.authorization_endpoint, disc.token_endpoint, disc.revocation_endpoint, disc.jwks_uri].every(pinned) ||
    // userinfo carries identity (no openid scope); pin it so a
    // poisoned document cannot steer the access token off-domain.
    (disc.userinfo_endpoint != null && !pinned(disc.userinfo_endpoint))
  ) {
    throw new Error("eToro discovery document failed endpoint pinning — refusing to use it");
  }
  discoveryCache = disc;
  return discoveryCache;
}

/**
 * Validate an ID token (signature, issuer, audience, expiry via jose)
 * and return its subject. When expectedNonce is given (the nonce from
 * the signed OAuth state cookie), a present `nonce` claim must match
 * it exactly or this throws — fail closed. An absent claim is
 * accepted explicitly until a live sign-in verifies eToro echoes the
 * nonce; see the header of src/lib/callback.ts. expectedNonce=null is
 * the legacy pre-nonce cookie case, or a flow started with
 * ETORO_OAUTH_NONCE=off. The connect route forwards the
 * stored nonce here (validateIdToken(t, clientId, nonce)).
 */
export async function validateIdToken(
  idToken: string,
  clientId: string,
  expectedNonce?: string | null,
): Promise<string> {
  if (typeof idToken !== "string" || !idToken || idToken.length > 16384 || hasControlOrSpace(idToken))
    throw new Error("ID token is malformed");
  if (typeof clientId !== "string" || !clientId || clientId.length > 256 || hasControlOrSpace(clientId))
    throw new Error("eToro client id is not configured");
  if (expectedNonce != null && !isValidOidcNonce(expectedNonce))
    throw new Error("Expected OIDC nonce is malformed");
  const disc = await discovery();
  const jwks = createRemoteJWKSet(new URL(disc.jwks_uri));
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: "https://www.etoro.com",
    audience: clientId,
    algorithms: ["RS256"],
  });
  if (!oidcNonceMatches(payload.nonce, expectedNonce))
    throw new Error("ID token nonce mismatch");
  if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 256)
    throw new Error("ID token has no sub");
  return payload.sub;
}

/** Identity without openid: call userinfo with the access token and
 *  return its subject. Fail closed on any non-2xx, malformed body,
 *  or missing/oversized sub. Only `sub` is read; email/profile
 *  claims are never stored or logged. */
export async function fetchUserinfoSubject(accessToken: string): Promise<string> {
  if (typeof accessToken !== "string" || !accessToken || accessToken.length > 8192 || hasControlOrSpace(accessToken))
    throw new Error("access token is malformed");
  const disc = await discovery();
  if (!disc.userinfo_endpoint) throw new Error("eToro discovery has no userinfo endpoint");
  const res = await fetch(disc.userinfo_endpoint, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`eToro userinfo HTTP ${res.status}`);
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const sub = body?.sub;
  if (typeof sub !== "string" || !sub || sub.length > 256 || hasControlOrSpace(sub))
    throw new Error("eToro userinfo returned no subject");
  return sub;
}

export async function exchangeCode(
  code: string,
  redirectUri: string,
  codeVerifier: string,
): Promise<{ access_token?: string; id_token?: string; error?: string; error_description?: string }> {
  // Fail closed before any network call: malformed inputs or missing
  // client credentials must never reach the token endpoint (an empty
  // Basic credential would also leak that the app is unconfigured).
  if (
    typeof code !== "string" || !code || code.length > 2048 || hasControlOrSpace(code) ||
    typeof codeVerifier !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(codeVerifier) ||
    typeof redirectUri !== "string" || !redirectUri || redirectUri.length > 512 || hasControlOrSpace(redirectUri)
  ) {
    return { error: "invalid_token_request" };
  }
  if (!process.env.ETORO_CLIENT_ID || !process.env.ETORO_CLIENT_SECRET)
    return { error: "etoro_not_configured" };
  const disc = await discovery();
  const basic = Buffer.from(
    `${process.env.ETORO_CLIENT_ID}:${process.env.ETORO_CLIENT_SECRET}`,
  ).toString("base64");
  const res = await fetch(disc.token_endpoint, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  // A non-2xx token response is a failure even if it carries a token
  // field — never accept credentials from an error response.
  if (!res.ok) {
    const err = typeof body.error === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.error)
      ? body.error
      : `token_http_${res.status}`;
    // The description helps tell an expired code from a scope problem,
    // but it is provider text: it only travels on after sanitising,
    // and only when it survives (no empty field to render).
    const description = sanitizeProviderErrorDescription(body.error_description);
    return description ? { error: err, error_description: description } : { error: err };
  }
  // Allowlist the response: only the two tokens this app uses may
  // propagate. A refresh_token or anything else eToro returns is
  // dropped here, not stored, logged, or handed to the callback.
  const token = (v: unknown): string | undefined =>
    typeof v === "string" && v.length > 0 && v.length <= 16384 && !hasControlOrSpace(v) ? v : undefined;
  return { access_token: token(body.access_token), id_token: token(body.id_token) };
}

export async function revokeToken(token: string): Promise<void> {
  try {
    if (
      typeof token !== "string" || !token || token.length > 8192 || hasControlOrSpace(token) ||
      !process.env.ETORO_CLIENT_ID || !process.env.ETORO_CLIENT_SECRET
    ) {
      return;
    }
    const disc = await discovery();
    const basic = Buffer.from(
      `${process.env.ETORO_CLIENT_ID}:${process.env.ETORO_CLIENT_SECRET}`,
    ).toString("base64");
    await fetch(disc.revocation_endpoint, {
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    // Revocation is best-effort; the cookie is deleted regardless.
  }
}

async function etoroGet(accessToken: string, url: string, what = "data"): Promise<unknown> {
  // The token becomes a Bearer header: reject anything that could
  // smuggle header lines, and only ever call the pinned public API.
  if (typeof accessToken !== "string" || !accessToken || accessToken.length > 8192 || hasControlOrSpace(accessToken))
    throw new EtoroError(401, "etoro_token_expired", "Your eToro sign-in expired or was revoked. Please sign in again — nothing was traded.", { category: "auth_expired" });
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    throw new EtoroError(0, "etoro_bad_request", "Could not load eToro data. Please try again.", { category: "bad_request" });
  }
  if (target.protocol !== "https:" || target.hostname !== "public-api.etoro.com")
    throw new EtoroError(0, "etoro_bad_request", "Could not load eToro data. Please try again.", { category: "bad_request" });
  let res: Response;
  try {
    res = await fetch(target, {
      headers: { Authorization: `Bearer ${accessToken}`, "x-request-id": requestId(), Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new EtoroError(0, "etoro_network", `Could not reach eToro while loading ${what}. Check your connection and try again.`,
      { category: "network", retryable: true });
  }
  if (!res.ok) {
    const err = etoroHumanError(res.status, what);
    // eToro documents Retry-After (seconds) on 429; surface a bounded
    // value so the UI can wait honestly instead of guessing a minute.
    const retryAfter = Number(res.headers?.get?.("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter > 0)
      err.retryAfterSeconds = Math.min(3600, Math.ceil(retryAfter));
    throw err;
  }
  try {
    return await res.json();
  } catch {
    throw new EtoroError(502, "etoro_bad_response", `eToro returned an unreadable response while loading ${what}. Try again shortly.`,
      { category: "bad_response", retryable: true });
  }
}

// --- Portfolio sanitiser (SEC-09) ---------------------------------------
// The raw eToro portfolio must never reach the browser: it can carry
// account identifiers, mirror/copy-trader details and any field eToro
// adds tomorrow. This is an ALLOWLIST, not a denylist — only the
// fields summarizePortfolio actually consumes survive, each type-
// checked (finite numbers, bounded control-free strings, real
// booleans), with bucket sizes capped. Unknown/raw fields are
// stripped at every level. The summary itself is still computed
// server-side from the full response, so money totals never depend
// on these caps; only the browser-bound copy is sanitised. When a
// cap drops rows, `truncated` is true and `counts` says how many
// rows each bucket held vs. returned, so the capped copy can never
// pass itself off as the complete portfolio.

/** Rows in one sanitised bucket: `omitted` is total − returned
 *  (cap-dropped plus invalid rows the sanitiser rejected). */
export type SanitizedPortfolioBucketCount = {
  total: number;
  returned: number;
  omitted: number;
};

export type SanitizedEtoroPortfolio = {
  clientPortfolio: Record<string, unknown> & {
    positions: Record<string, unknown>[];
    mirrors: { positions: Record<string, unknown>[] }[];
    orders: Record<string, unknown>[];
    ordersForOpen: Record<string, unknown>[];
    history: Record<string, unknown>[];
    closedPositions: Record<string, unknown>[];
    trades: Record<string, unknown>[];
  };
  /** True when any bucket cap dropped rows from this copy. */
  truncated: boolean;
  counts: {
    positions: SanitizedPortfolioBucketCount;
    mirrors: SanitizedPortfolioBucketCount;
    /** Positions inside the retained mirrors only; mirrors dropped
     *  by the mirror cap are counted under `mirrors`. */
    mirrorPositions: SanitizedPortfolioBucketCount;
    orders: SanitizedPortfolioBucketCount;
    ordersForOpen: SanitizedPortfolioBucketCount;
    history: SanitizedPortfolioBucketCount;
    closedPositions: SanitizedPortfolioBucketCount;
    trades: SanitizedPortfolioBucketCount;
  };
};

const MAX_PORTFOLIO_ROWS = 2000;
const MAX_MIRRORS = 500;

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
const asArr = (v: unknown, cap: number): unknown[] =>
  Array.isArray(v) ? v.slice(0, cap) : [];

function pickNums(src: Obj, keys: string[], out: Obj): void {
  for (const k of keys) {
    const v = src[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
}
function pickIds(src: Obj, keys: string[], out: Obj): void {
  for (const k of keys) {
    const v = src[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v)) out[k] = v;
  }
}
function pickStrs(src: Obj, keys: string[], out: Obj, cap = 128): void {
  for (const k of keys) {
    const v = src[k];
    if (typeof v !== "string") continue;
    const clean = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, cap);
    if (clean) out[k] = clean;
  }
}
function pickBools(src: Obj, keys: string[], out: Obj): void {
  for (const k of keys) if (typeof src[k] === "boolean") out[k] = src[k];
}
function pickPnl(src: Obj, keys: string[], out: Obj): void {
  for (const k of keys) {
    const inner: Obj = {};
    pickNums(asObj(src[k]), ["pnL", "pnl"], inner);
    if (Object.keys(inner).length) out[k] = inner;
  }
}

function sanitizePosition(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const p = v as Obj;
  const out: Obj = {};
  pickIds(p, ["positionID", "positionId", "id", "instrumentID", "instrumentId"], out);
  pickStrs(p, ["symbol"], out, 64);
  pickStrs(p, ["instrumentName"], out);
  pickStrs(p, ["openDateTime"], out, 64);
  pickBools(p, ["isBuy", "IsBuy"], out);
  pickNums(p, [
    "units", "Units", "openRate", "openPrice", "entryPrice",
    "currentRate", "currentPrice", "closeRate", "amount",
    "investmentAmount", "exposure", "initialAmountInDollars",
    "netProfit", "pnl", "profit",
  ], out);
  pickPnl(p, ["unrealizedPnL", "unrealisedPnL"], out);
  return out;
}
function sanitizeOrder(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Obj;
  const out: Obj = {};
  pickIds(o, ["orderID", "orderId", "id", "instrumentID", "instrumentId"], out);
  pickStrs(o, ["symbol"], out, 64);
  pickStrs(o, ["instrumentName"], out);
  pickBools(o, ["isBuy"], out);
  pickNums(o, ["amount", "amountInDollars", "rate", "openRate", "triggerRate"], out);
  return out;
}
function sanitizeClosed(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const t = v as Obj;
  const out: Obj = {};
  pickIds(t, ["positionID", "tradeID", "id", "instrumentID", "instrumentId"], out);
  pickStrs(t, ["symbol"], out, 64);
  pickStrs(t, ["instrumentName"], out);
  pickStrs(t, ["closeDateTime", "closeDate"], out, 64);
  pickNums(t, ["netProfit", "pnl", "profit", "realizedPnl"], out);
  pickPnl(t, ["realizedPnL", "unrealizedPnL"], out);
  return out;
}
const sanitizeRows = (
  v: unknown,
  fn: (row: unknown) => Record<string, unknown> | null,
): Record<string, unknown>[] =>
  asArr(v, MAX_PORTFOLIO_ROWS)
    .map(fn)
    .filter((r): r is Record<string, unknown> => r !== null);

const bucketCount = (v: unknown, returned: number): SanitizedPortfolioBucketCount => {
  const total = Array.isArray(v) ? v.length : 0;
  return { total, returned, omitted: Math.max(0, total - returned) };
};
const capHit = (v: unknown, cap: number): boolean => Array.isArray(v) && v.length > cap;

/** Strip an eToro portfolio response down to the allowlisted fields
 *  the UI/summary use. Safe to return to the browser; the raw
 *  response is not. Always returns the { clientPortfolio } shape,
 *  plus `truncated`/`counts` describing any cap-dropped rows. */
export function sanitizeEtoroPortfolio(raw: unknown): SanitizedEtoroPortfolio {
  const root = asObj(raw);
  const cp = asObj(root.clientPortfolio ?? root);
  const out: Obj = {};
  pickNums(cp, ["credit", "availableCash", "cash", "balance"], out);
  const currency = typeof cp.currency === "string" ? cp.currency
    : typeof root.currency === "string" ? root.currency : null;
  if (currency && /^[A-Za-z]{3}$/.test(currency.trim()))
    out.currency = currency.trim().toUpperCase();

  const positions = sanitizeRows(cp.positions, sanitizePosition);
  // Mirror rows keep only their positions: who is being copied
  // (ids, usernames) is personal data the UI never shows.
  let mirrorPositionsTotal = 0;
  let mirrorPositionsReturned = 0;
  let mirrorPositionsCapHit = false;
  const mirrors = asArr(cp.mirrors, MAX_MIRRORS).map((m) => {
    const rawPositions = asObj(m).positions;
    const rows = sanitizeRows(rawPositions, sanitizePosition);
    mirrorPositionsTotal += Array.isArray(rawPositions) ? rawPositions.length : 0;
    mirrorPositionsReturned += rows.length;
    if (capHit(rawPositions, MAX_PORTFOLIO_ROWS)) mirrorPositionsCapHit = true;
    return { positions: rows };
  });
  const orders = sanitizeRows(cp.orders, sanitizeOrder);
  const ordersForOpen = sanitizeRows(cp.ordersForOpen, sanitizeOrder);
  const history = sanitizeRows(cp.history, sanitizeClosed);
  const closedPositions = sanitizeRows(cp.closedPositions, sanitizeClosed);
  const trades = sanitizeRows(cp.trades, sanitizeClosed);

  const truncated =
    mirrorPositionsCapHit ||
    capHit(cp.positions, MAX_PORTFOLIO_ROWS) ||
    capHit(cp.mirrors, MAX_MIRRORS) ||
    capHit(cp.orders, MAX_PORTFOLIO_ROWS) ||
    capHit(cp.ordersForOpen, MAX_PORTFOLIO_ROWS) ||
    capHit(cp.history, MAX_PORTFOLIO_ROWS) ||
    capHit(cp.closedPositions, MAX_PORTFOLIO_ROWS) ||
    capHit(cp.trades, MAX_PORTFOLIO_ROWS);

  return {
    clientPortfolio: {
      ...out,
      positions,
      mirrors,
      orders,
      ordersForOpen,
      history,
      closedPositions,
      trades,
    },
    truncated,
    counts: {
      positions: bucketCount(cp.positions, positions.length),
      mirrors: bucketCount(cp.mirrors, mirrors.length),
      mirrorPositions: {
        total: mirrorPositionsTotal,
        returned: mirrorPositionsReturned,
        omitted: Math.max(0, mirrorPositionsTotal - mirrorPositionsReturned),
      },
      orders: bucketCount(cp.orders, orders.length),
      ordersForOpen: bucketCount(cp.ordersForOpen, ordersForOpen.length),
      history: bucketCount(cp.history, history.length),
      closedPositions: bucketCount(cp.closedPositions, closedPositions.length),
      trades: bucketCount(cp.trades, trades.length),
    },
  };
}

// --- Aggregate-portfolio sanitiser --------------------------------------
// GET /api/v1/trading/info/{demo/,}aggregate-portfolio (primary docs
// verified 2026-12-14, OpenAPI v1.461.0): account totals with defined
// semantics (availableCash = balance − frozenCash reserved for pending
// orders; totalValue = availableCash + totalUsedMargin + currentPnl),
// per-instrument aggregates, mirror aggregates, and `timestamp` = when
// eToro calculated the snapshot. Same SEC-09 rule as the portfolio:
// allowlist only — `cid` and `mirrorId` (account/copy-trader identity)
// never reach the browser. Missing fields stay absent, never invented.

export type EtoroAggregate = {
  /** eToro snapshot-calculation time (ISO), null if not returned/valid. */
  snapshotAt: string | null;
  accountCurrency: string | null;
  accountTotals: Record<string, number>;
  instrumentAggregates: Record<string, unknown>[];
  mirrors: { totals: Record<string, number>; instrumentAggregates: Record<string, unknown>[] }[];
  truncated: boolean;
};

const AGGREGATE_TOTAL_KEYS = [
  "accountAvailableCash", "accountFrozenCash", "accountCurrentPnl",
  "accountTotalValue", "accountTotalUsedMargin", "accountBalance",
];
const AGGREGATE_INSTRUMENT_KEYS = [
  "totalMarginAccountCurrency", "totalFeesAcctCcy", "totalTaxesAcctCcy",
  "accountCurrencyRoePercent", "netUnits", "netCurrentExposureAccountCurrency",
  "netInitialExposureAccountCurrency", "accountCurrencyReturn",
  "liquidationValueAccountCurrency", "avgLeverage", "avgOpenRate",
];

function sanitizeAggregateInstrument(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const row = v as Obj;
  const out: Obj = {};
  if (Number.isInteger(row.instrumentId) && (row.instrumentId as number) > 0)
    out.instrumentId = row.instrumentId;
  if (typeof row.assetCurrency === "string" && /^[A-Za-z]{3}$/.test(row.assetCurrency.trim()))
    out.assetCurrency = row.assetCurrency.trim().toUpperCase();
  pickNums(row, AGGREGATE_INSTRUMENT_KEYS, out);
  return out;
}

export function sanitizeEtoroAggregate(raw: unknown): EtoroAggregate {
  const root = asObj(raw);
  const totals: Record<string, number> = {};
  pickNums(asObj(root.accountTotals), AGGREGATE_TOTAL_KEYS, totals);
  const ts = typeof root.timestamp === "string" && Number.isFinite(Date.parse(root.timestamp))
    ? new Date(root.timestamp).toISOString() : null;
  const currency = typeof root.accountCurrency === "string" &&
    /^[A-Za-z]{3}$/.test(root.accountCurrency.trim())
    ? root.accountCurrency.trim().toUpperCase() : null;
  const instruments = asArr(root.instrumentAggregates, MAX_PORTFOLIO_ROWS)
    .map(sanitizeAggregateInstrument)
    .filter((r): r is Record<string, unknown> => r !== null);
  let truncated = capHit(root.instrumentAggregates, MAX_PORTFOLIO_ROWS) ||
    capHit(root.mirrors, MAX_MIRRORS);
  const mirrors = asArr(root.mirrors, MAX_MIRRORS).map((m) => {
    const mirror = asObj(m);
    const mirrorTotals: Record<string, number> = {};
    pickNums(mirror, ["mirrorAvailableCash", "mirrorClosedPositionsPnl"], mirrorTotals);
    pickNums(asObj(mirror.mirrorTotals),
      ["mirrorNetFunding", "mirrorPositionsPnl", "mirrorLiquidationValue",
       "mirrorPositionsPnlPercent", "mirrorActiveMargin"], mirrorTotals);
    if (capHit(mirror.instrumentAggregates, MAX_PORTFOLIO_ROWS)) truncated = true;
    return {
      totals: mirrorTotals,
      instrumentAggregates: asArr(mirror.instrumentAggregates, MAX_PORTFOLIO_ROWS)
        .map(sanitizeAggregateInstrument)
        .filter((r): r is Record<string, unknown> => r !== null),
    };
  });
  return {
    snapshotAt: ts, accountCurrency: currency, accountTotals: totals,
    instrumentAggregates: instruments, mirrors, truncated,
  };
}

function aggregateUrl(account: "demo" | "real"): string {
  if (account !== "demo" && account !== "real")
    throw new EtoroError(400, "bad_account", "account must be real or demo", { category: "bad_request" });
  return account === "demo" ? DEMO_AGGREGATE : REAL_AGGREGATE;
}

/** Aggregate totals read, sanitised for the browser. Read-only; needs
 *  etoro-public:trade.{real,demo}:read (see ETORO_OAUTH_SCOPES). */
export async function fetchAggregate(
  accessToken: string,
  account: "demo" | "real",
): Promise<EtoroAggregate> {
  return sanitizeEtoroAggregate(
    await etoroGet(accessToken, aggregateUrl(account), "your aggregate portfolio"),
  );
}

function portfolioUrl(account: "demo" | "real"): string {
  if (account !== "demo" && account !== "real")
    throw new EtoroError(400, "bad_account", "account must be real or demo");
  return account === "demo" ? DEMO_PORTFOLIO : REAL_PORTFOLIO;
}

/** Server-side only: the full eToro response, for summary totals.
 *  Never return this to the browser — use sanitizeEtoroPortfolio. */
async function fetchPortfolioRaw(accessToken: string, account: "demo" | "real"): Promise<unknown> {
  return etoroGet(accessToken, portfolioUrl(account), "your portfolio");
}

/** Portfolio read, sanitised for the browser (SEC-09). Real is the
 *  caller's default; Demo only when explicitly requested. Read-only. */
export async function fetchPortfolio(
  accessToken: string,
  account: "demo" | "real",
): Promise<SanitizedEtoroPortfolio> {
  return sanitizeEtoroPortfolio(await fetchPortfolioRaw(accessToken, account));
}

export async function fetchRates(accessToken: string, instrumentIds: number[]): Promise<Map<number, number>> {
  const rates = new Map<number, number>();
  // Only positive-integer ids may reach the URL; dedupe so a corrupt
  // or duplicated id list cannot inflate the request.
  const ids = [...new Set(
    (Array.isArray(instrumentIds) ? instrumentIds : []).filter(
      (id) => Number.isInteger(id) && id > 0,
    ),
  )];
  if (!ids.length) return rates;
  const d = (await etoroGet(accessToken,
    `https://public-api.etoro.com/api/v1/market-data/instruments/rates?instrumentIds=${ids.join(",")}`,
    "live rates")) as { rates?: unknown };
  for (const row of Array.isArray(d?.rates) ? d.rates : []) {
    const r = asObj(row);
    const id = r.instrumentID;
    if (!Number.isInteger(id) || (id as number) <= 0) continue;
    const v = [r.lastExecution, r.bid, r.ask].find(
      (x): x is number => typeof x === "number" && Number.isFinite(x) && x > 0,
    );
    if (v !== undefined) rates.set(id as number, v);
  }
  return rates;
}

/**
 * Portfolio + best-effort instrument names and live rates, normalised.
 * `summary` is computed server-side from the full eToro response;
 * `portfolio` (and its back-compat alias `raw`, which the connect
 * route still destructures) is the SANITISED allowlist copy — the
 * only portfolio shape that may reach the browser (SEC-09), and
 * the panel labels it "eToro response (sanitised, for checking)".
 * Its `truncated`/`counts` flag any cap-dropped rows in that copy;
 * the summary above is unaffected (full response).
 */
export async function fetchPortfolioSummary(
  accessToken: string,
  account: "demo" | "real",
): Promise<{
  raw: SanitizedEtoroPortfolio;
  portfolio: SanitizedEtoroPortfolio;
  summary: PortfolioSummary;
  /** When the portfolio read completed (not after enrichment). */
  fetchedAt: string;
  /** Best-effort aggregate totals; null + warning when unavailable
   *  (e.g. token lacks trade.*:read) — breakdown still served. */
  aggregate: EtoroAggregate | null;
  warnings: string[];
}> {
  const warnings: string[] = [];
  const raw = await fetchPortfolioRaw(accessToken, account);
  const fetchedAt = new Date().toISOString();
  let aggregate: EtoroAggregate | null = null;
  try {
    aggregate = await fetchAggregate(accessToken, account);
  } catch (e) {
    const code = e instanceof EtoroError ? e.code : "etoro_failed";
    warnings.push(
      `Aggregate account totals unavailable from eToro (${code}); showing the portfolio breakdown only.`,
    );
  }
  // Enrich open + mirror + pending + closed instruments, not just open
  // positions, so pending/closed rows get symbol/name too.
  const ids = portfolioInstrumentIds(raw);
  const instruments = new Map<number, { symbol: string | null; name: string | null }>();
  const rates = new Map<number, number>();
  if (ids.length) {
    const q = ids.join(",");
    try {
      const d = (await etoroGet(accessToken, `https://public-api.etoro.com/api/v1/market-data/instruments?instrumentIds=${q}`)) as {
        instrumentDisplayDatas?: unknown;
      };
      const cleanLabel = (v: unknown): string | null => {
        if (typeof v !== "string") return null;
        const clean = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 128);
        return clean || null;
      };
      for (const row of Array.isArray(d?.instrumentDisplayDatas) ? d.instrumentDisplayDatas : []) {
        const it = asObj(row);
        if (!Number.isInteger(it.instrumentID) || (it.instrumentID as number) <= 0) continue;
        instruments.set(it.instrumentID as number, {
          symbol: cleanLabel(it.symbolFull),
          name: cleanLabel(it.instrumentDisplayName),
        });
      }
    } catch { warnings.push("Instrument names unavailable from eToro market-data; showing instrument IDs."); }
    try { for (const [k, v] of await fetchRates(accessToken, ids)) rates.set(k, v); }
    catch { warnings.push("Live rates unavailable from eToro; current price shows — where missing."); }
  }
  const portfolio = sanitizeEtoroPortfolio(raw);
  return {
    raw: portfolio,
    portfolio,
    summary: summarizePortfolio(raw, instruments, rates),
    fetchedAt,
    aggregate,
    warnings,
  };
}
