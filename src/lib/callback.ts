// eToro OAuth callback processing, isolated from Next.js so it can be
// unit-tested with a mocked token exchange (scripts/test-callback.ts).
// The browser must NEVER land on raw JSON after connecting: success and
// failure both redirect to a human page (/portfolio on success,
// /login on failure), which shows a human message.
//
// OIDC nonce (SEC-10 / REG-02): the signed OAuth state payload is
//   state.verifier.account.returnToBase64url.nonce
// The nonce is generated at sign-in start (generateOidcNonce), carried
// ONLY inside that signed, httpOnly cookie, sent to eToro as the
// authorize `nonce` parameter, and checked against the ID token's
// `nonce` claim here and in validateIdToken (src/lib/etoro.ts).
// Backwards compatibility is explicit, not accidental:
//  - Legacy payloads without a nonce segment (2–4 segments, issued
//    before this change, 10-minute cookie) carry nonce=null and are
//    accepted without a nonce check — there is nothing to check
//    against. They age out within the cookie lifetime.
//  - If a nonce was stored but the ID token has NO nonce claim, the
//    sign-in is accepted: whether eToro echoes the nonce is not yet
//    verified live, and breaking every login on an absent claim would
//    be worse than the residual replay risk (state + PKCE still bind
//    the flow). A PRESENT claim that does not match — including a
//    non-string claim — fails closed. Once a live sign-in confirms
//    eToro echoes the nonce, flip the absent-claim case to fail.
// Wired in src/app/api/connect/route.ts: nonce generated at
// action=start, sent in authorize params, stored via
// buildOAuthStatePayload, forwarded to validateIdToken.
//
// Diagnostic flag ETORO_OAUTH_NONCE (server-side only): default
// OFF (no openid scope) — unset, "on", or any value other than "off" keeps the nonce
// exactly as above, so a typo cannot silently disable it. Only
// ETORO_OAUTH_NONCE=off (trimmed, case-insensitive) drops the nonce:
// no authorize `nonce` parameter is sent and the signed state
// payload omits the nonce segment, so it parses back with
// nonce=null and validateIdToken receives expectedNonce=null (the
// same explicit no-check path as a legacy cookie; state + PKCE
// still bind the flow). This exists to A/B whether the nonce
// parameter itself breaks eToro sign-in; unset it to restore the
// default. It is read at action=start only — a callback for a flow
// started with the nonce on still enforces that stored nonce even
// if the flag is flipped mid-flow.
import { createHash } from "node:crypto";
import { parseAccount, type Account } from "./account";
import { connectedLanding, validateReturnTo } from "./auth-journey";
import {
  categorizeProviderError,
  categorizeThrown,
  categorizeTokenError,
  type AuthDiagnosticEvent,
  type SessionCookieCheck,
} from "./auth-diagnostics";
import { safeProviderError, type SafeProviderError } from "./provider-error";

export type CallbackDeps = {
  exchangeCode: (
    code: string,
    verifier: string,
  ) => Promise<{
    access_token?: string;
    id_token?: string;
    error?: string;
    error_description?: string;
  }>;
  /** expectedNonce is null only for a legacy pre-nonce state cookie
   *  or a flow started with ETORO_OAUTH_NONCE=off. */
  validateIdToken: (idToken: string, expectedNonce: string | null) => Promise<string>;
  /** Identity when no ID token is returned (no openid scope):
   *  userinfo subject for the access token. Fail closed if absent. */
  fetchUserinfoSubject?: (accessToken: string) => Promise<string>;
  encryptSession: (plain: string) => string;
  verifySigned: (payload: string, sig: string) => boolean;
  hashSubject: (sub: string) => string;
  /** Structured, redacted stage diagnostics (auth-diagnostics.ts).
   *  Optional so unit tests can collect events; the route wires it
   *  to the redacting logger. Events never carry credential values. */
  log?: (event: AuthDiagnosticEvent) => void;
  /** Verify the exact session-cookie value before redirecting:
   *  size within the browser limit, decryptable, unexpired, chosen
   *  account. Optional for legacy tests; the route always wires it. */
  verifySessionCookie?: (value: string, account: Account) => SessionCookieCheck;
};

export type CallbackResult = {
  location: string;
  sessionCookie: string | null;
  account: Account;
  returnTo: string;
  /** OAuth flow cookies the route must expire: ONLY the flow this
   *  callback consumed. Other tabs' pending flows stay untouched. */
  clearCookieNames: string[];
  /** Terminal stage outcome, for the route's own log line. */
  diagnostic: AuthDiagnosticEvent;
};

type FailOpts = {
  clearCookieNames?: string[];
  diagnostic: AuthDiagnosticEvent;
  /** Sanitised eToro error detail for the login banner (B). */
  provider?: SafeProviderError | null;
};
// Provider detail rides along only after sanitising (provider-error.ts):
// the login page shows eToro's own code/description so a scope or grant
// problem is diagnosable, but a crafted or credential-echoing value is
// dropped here and again in the UI before it can render.
const fail = (code: string, returnTo: string, account: Account, opts: FailOpts): CallbackResult => {
  const q = new URLSearchParams({
    error: code,
    returnTo: validateReturnTo(returnTo),
    account,
  });
  const safe = opts.provider ? safeProviderError(opts.provider.code, opts.provider.description) : null;
  if (safe?.code) q.set("provider_error", safe.code);
  if (safe?.description) q.set("provider_detail", safe.description);
  return {
  location: `/login?${q.toString()}`,
  sessionCookie: null,
  account,
  returnTo: validateReturnTo(returnTo),
  clearCookieNames: opts.clearCookieNames ?? [],
  diagnostic: opts.diagnostic,
  };
};

// --- OIDC nonce helpers -------------------------------------------------

const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const SEGMENT_RE = /^[A-Za-z0-9_-]{1,256}$/;

export function isValidOidcNonce(value: unknown): value is string {
  return typeof value === "string" && NONCE_RE.test(value);
}

/** 32 random bytes, base64url — same shape as the state/PKCE tokens. */
export function generateOidcNonce(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64url");
}

/** ETORO_OAUTH_NONCE flag: default OFF (no openid scope, so no
 *  OIDC nonce). Only an exact "on" enables it for diagnosis. */
export function oauthNonceEnabled(value: string | null | undefined): boolean {
  return value?.trim().toLowerCase() === "on";
}

/** The nonce for a new sign-in flow: a fresh nonce by default, or
 *  null when ETORO_OAUTH_NONCE=off (expectedNonce=null downstream). */
export function oauthNonceForStart(value: string | null | undefined): string | null {
  return oauthNonceEnabled(value) ? generateOidcNonce() : null;
}

/** Authorize query params for action=start. The `nonce` parameter
 *  is present only when nonce is non-null — with
 *  ETORO_OAUTH_NONCE=off it is omitted entirely, not sent empty.
 *  A present-but-malformed nonce throws (fail closed at start). */
export function buildOAuthAuthorizeParams(input: {
  clientId: string;
  scope: string;
  redirectUri: string;
  state: string;
  nonce: string | null;
  codeChallenge: string;
}): URLSearchParams {
  if (input.nonce !== null && !isValidOidcNonce(input.nonce))
    throw new Error("OIDC nonce is malformed");
  const params = new URLSearchParams({
    client_id: input.clientId,
    response_type: "code",
    scope: input.scope,
    redirect_uri: input.redirectUri,
    state: input.state,
  });
  if (input.nonce !== null) params.set("nonce", input.nonce);
  params.set("code_challenge", input.codeChallenge);
  params.set("code_challenge_method", "S256");
  return params;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Does an ID-token `nonce` claim satisfy the stored nonce?
 * No stored nonce (legacy cookie) or no claim (provider did not echo
 * it — see header) is accepted explicitly; a present claim must match
 * exactly, and a non-string claim never matches.
 */
export function oidcNonceMatches(claim: unknown, expected: string | null | undefined): boolean {
  if (!expected) return true;
  if (claim === undefined) return true;
  return typeof claim === "string" && timingSafeEqual(claim, expected);
}

// --- Signed OAuth state payload ------------------------------------------

export type OAuthStatePayload = {
  state: string;
  verifier: string;
  account: Account;
  returnTo: string;
  /** Null only for legacy payloads issued before nonce support, or
   *  flows started with ETORO_OAUTH_NONCE=off. */
  nonce: string | null;
};

/** Build the payload the route signs into a flow cookie.
 *  Throws on malformed segments — a sign-in that cannot carry a valid
 *  nonce must not start (fail closed at start, not at callback).
 *  nonce=null (ETORO_OAUTH_NONCE=off) omits the nonce segment, so
 *  the payload parses back with nonce=null / expectedNonce=null. */
export function buildOAuthStatePayload(input: {
  state: string;
  verifier: string;
  account: Account;
  returnTo: string;
  nonce: string | null;
}): string {
  if (!SEGMENT_RE.test(input.state) || !SEGMENT_RE.test(input.verifier))
    throw new Error("OAuth state/verifier segment is malformed");
  if (input.nonce !== null && !isValidOidcNonce(input.nonce))
    throw new Error("OIDC nonce is malformed");
  const account = parseAccount(input.account);
  const returnTo = Buffer.from(validateReturnTo(input.returnTo), "utf8").toString("base64url");
  const base = `${input.state}.${input.verifier}.${account}.${returnTo}`;
  return input.nonce === null ? base : `${base}.${input.nonce}`;
}

/** Parse a (signature-verified by the caller) state payload. Null on
 *  any structural problem: wrong segment count, malformed
 *  state/verifier, or a present-but-malformed nonce. Account and
 *  returnTo stay lenient (unknown account = Real default, bad
 *  returnTo = /portfolio) to preserve the established redirect
 *  behaviour; they are only trusted after the signature check. */
export function parseOAuthStatePayload(payload: string): OAuthStatePayload | null {
  if (typeof payload !== "string" || payload.length > 2048) return null;
  const parts = payload.split(".");
  // 2–4 segments = legacy pre-nonce payload; 5 = current. Anything
  // else is malformed — never silently truncate extra segments.
  if (parts.length < 2 || parts.length > 5) return null;
  const [state, verifier, savedAccount, savedReturnTo, nonce] = parts;
  if (!SEGMENT_RE.test(state) || !SEGMENT_RE.test(verifier)) return null;
  if (nonce !== undefined && !isValidOidcNonce(nonce)) return null;
  let returnTo = "/portfolio";
  if (savedReturnTo) {
    try {
      returnTo = validateReturnTo(Buffer.from(savedReturnTo, "base64url").toString("utf8"));
    } catch {
      returnTo = "/portfolio";
    }
  }
  return {
    state,
    verifier,
    // Chosen account travels in the signed OAuth payload so it survives
    // the redirect. Missing/invalid = Real, the default on connection.
    account: parseAccount(savedAccount),
    returnTo,
    nonce: nonce ?? null,
  };
}

/** Extract the nonce claim from a JWT whose signature the validator
 *  has already verified. Undecodable tokens report decodable=false so
 *  the caller can fail closed when a nonce was expected. */
function idTokenNonceClaim(idToken: string): { decodable: boolean; claim: unknown } {
  const parts = idToken.split(".");
  if (parts.length !== 3) return { decodable: false, claim: undefined };
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as unknown;
    if (!payload || typeof payload !== "object") return { decodable: false, claim: undefined };
    return { decodable: true, claim: (payload as Record<string, unknown>).nonce };
  } catch {
    return { decodable: false, claim: undefined };
  }
}


// --- Multi-tab-safe pending flows --------------------------------------
//
// One shared ztt_oauth cookie made concurrent sign-ins clobber each
// other: tab B's start overwrote tab A's state/verifier/nonce, so
// tab A's callback failed invalid_state (and the old route then
// expired the shared cookie, killing tab B too). A single-cookie
// map would still race on read-modify-write between concurrent
// starts. Instead each pending flow gets its OWN cookie:
//
//   ztt_oauth_<issued-at base36>_<sha256(state) first 16 hex>
//
// Start only adds a cookie (no read-modify-write, no clobber);
// callback selects the flow whose signed payload state matches the
// returned state, and expires only that cookie. The state itself
// never appears in the name (hash only). Issued-at in the name lets
// start prune expired/excess flows without trusting cookie values.
// Legacy single ztt_oauth cookies (pre-deploy flows, 10-minute life)
// are still accepted at callback and cleared only when consumed;
// start never expires a legacy cookie another tab may be using.
export const LEGACY_OAUTH_COOKIE = "ztt_oauth";
export const OAUTH_FLOW_COOKIE_PREFIX = "ztt_oauth_";
export const OAUTH_FLOW_TTL_MS = 600_000;
export const MAX_PENDING_OAUTH_FLOWS = 5;
const FLOW_COOKIE_RE = /^ztt_oauth_([0-9a-z]{1,12})_([0-9a-f]{16})$/;

export function oauthFlowCookieName(state: string, nowMs = Date.now()): string {
  const hash = createHash("sha256").update(state).digest("hex").slice(0, 16);
  return `${OAUTH_FLOW_COOKIE_PREFIX}${Math.floor(nowMs).toString(36)}_${hash}`;
}

export function parseOAuthFlowCookieName(
  name: string,
): { issuedAtMs: number; stateHash: string } | null {
  const m = FLOW_COOKIE_RE.exec(typeof name === "string" ? name : "");
  if (!m) return null;
  const issuedAtMs = parseInt(m[1], 36);
  if (!Number.isFinite(issuedAtMs) || issuedAtMs <= 0) return null;
  return { issuedAtMs, stateHash: m[2] };
}

export const isOAuthFlowCookieName = (name: string): boolean =>
  parseOAuthFlowCookieName(name) !== null;

/** Which existing flow cookies start should expire before adding a
 *  new one: malformed flow-prefixed names, flows past their TTL (or
 *  future-dated beyond clock skew), and the oldest excess so at most
 *  MAX_PENDING_OAUTH_FLOWS remain including the new flow. The legacy
 *  cookie and unrelated cookies are never pruned here. */
export function planOAuthFlowCookiePrune(
  existingNames: string[],
  nowMs = Date.now(),
  maxPending = MAX_PENDING_OAUTH_FLOWS,
): string[] {
  const expire: string[] = [];
  const live: { name: string; issuedAtMs: number }[] = [];
  for (const name of existingNames) {
    if (name === LEGACY_OAUTH_COOKIE || !name.startsWith(OAUTH_FLOW_COOKIE_PREFIX)) continue;
    const parsed = parseOAuthFlowCookieName(name);
    if (!parsed || parsed.issuedAtMs > nowMs + 60_000 || nowMs - parsed.issuedAtMs > OAUTH_FLOW_TTL_MS) {
      expire.push(name);
    } else {
      live.push({ name, issuedAtMs: parsed.issuedAtMs });
    }
  }
  live.sort((a, b) => a.issuedAtMs - b.issuedAtMs);
  const keepExisting = Math.max(0, maxPending - 1);
  for (const flow of live.slice(0, Math.max(0, live.length - keepExisting))) expire.push(flow.name);
  return expire;
}

const hasControlOrSpace = (v: string): boolean => /[\u0000-\u0020\u007f]/.test(v);

export type OAuthCookieInput = { name: string; value: string };

type FlowCandidate = {
  name: string;
  payload: string;
  sig: string;
  parsed: OAuthStatePayload | null;
};

function parseFlowCandidate(name: string, rawValue: unknown): FlowCandidate {
  const raw = typeof rawValue === "string" ? rawValue : "";
  let payload = "";
  let sig = "";
  let parsed: OAuthStatePayload | null = null;
  // Split the signed cookie on its LAST dot: payload.sig. Bounded
  // size and explicit malformed-cookie handling (SEC-13).
  if (raw.length > 0 && raw.length <= 4096) {
    const dot = raw.lastIndexOf(".");
    if (dot > 0 && dot < raw.length - 1) {
      sig = raw.slice(dot + 1);
      try {
        payload = decodeURIComponent(raw.slice(0, dot));
        parsed = parseOAuthStatePayload(payload);
      } catch {
        parsed = null;
      }
    }
  }
  return { name, payload, sig, parsed };
}

export async function processCallback(
  input: {
    code: string;
    state: string;
    /** Legacy single-cookie value (pre-multi-tab flows / tests). */
    rawCookie?: string;
    /** All pending-flow cookies from the request (multi-tab). */
    oauthCookies?: OAuthCookieInput[];
    providerError?: string;
    providerErrorDescription?: string;
  },
  deps: CallbackDeps,
): Promise<CallbackResult> {
  const emit = (event: AuthDiagnosticEvent): AuthDiagnosticEvent => {
    try {
      deps.log?.(event);
    } catch {
      // Diagnostics must never break sign-in.
    }
    return event;
  };
  const startedAt = Date.now();
  try {
    // Collect candidates: per-flow cookies plus the legacy cookie.
    // Bounded count/size; names outside the flow namespace ignored.
    const byName = new Map<string, FlowCandidate>();
    for (const c of (input.oauthCookies ?? []).slice(0, 16)) {
      if (!c || typeof c.name !== "string") continue;
      if (c.name !== LEGACY_OAUTH_COOKIE && !isOAuthFlowCookieName(c.name)) continue;
      if (!byName.has(c.name)) byName.set(c.name, parseFlowCandidate(c.name, c.value));
    }
    if (input.rawCookie && !byName.has(LEGACY_OAUTH_COOKIE))
      byName.set(LEGACY_OAUTH_COOKIE, parseFlowCandidate(LEGACY_OAUTH_COOKIE, input.rawCookie));
    const candidates = [...byName.values()];

    const code = typeof input.code === "string" ? input.code : "";
    const state = typeof input.state === "string" ? input.state : "";
    // Select THIS tab's flow by returned state. Other tabs' flows
    // are never read beyond their state segment, never cleared here.
    let matched =
      state.length > 0
        ? candidates.find((c) => c.parsed !== null && timingSafeEqual(c.parsed.state, state))
        : undefined;
    // A provider error redirect may carry no state. With exactly one
    // signature-valid pending flow there is no ambiguity about which
    // sign-in it belongs to, so its chosen account/returnTo survive
    // for the retry instead of silently resetting to Real. With
    // several flows, or a state that matches none, nothing is
    // guessed and no other tab's flow is consumed.
    if (!matched && input.providerError && state.length === 0) {
      const signed = candidates.filter(
        (c) => c.parsed !== null && deps.verifySigned(c.payload, c.sig),
      );
      if (signed.length === 1) matched = signed[0];
    }
    const signatureOk = matched ? deps.verifySigned(matched.payload, matched.sig) : false;
    // Account/returnTo are trusted only after the signature check.
    const trusted = matched && signatureOk ? matched.parsed : null;
    const returnTo = trusted?.returnTo ?? "/portfolio";
    const account: Account = trusted?.account ?? "real";
    const clearMatched = matched ? [matched.name] : [];

    emit({
      stage: "callback_received",
      outcome: "ok",
      failure_category: null,
      account,
      has_code: code.length > 0,
      has_provider_error: Boolean(input.providerError),
      pending_flows: candidates.length,
      flow_matched: Boolean(matched),
    });

    if (input.providerError) {
      const diagnostic = emit({
        stage: "callback_received",
        outcome: "failed",
        failure_category: categorizeProviderError(input.providerError),
        account,
        pending_flows: candidates.length,
        flow_matched: Boolean(matched),
      });
      const provider = safeProviderError(input.providerError, input.providerErrorDescription);
      // Only access_denied means the person cancelled. Anything else
      // (invalid_scope, server_error, …) is eToro refusing the
      // request, and the page should say so instead of blaming them.
      return fail(
        provider?.code === "access_denied" ? "etoro_denied" : "etoro_provider_error",
        returnTo,
        account,
        { clearCookieNames: clearMatched, diagnostic, provider },
      );
    }

    // State check, with the sub-category that distinguishes the
    // real-world causes: no cookie (blocked/expired/cleared),
    // malformed cookie, another tab's flow only (overwritten or
    // stale tab), forged signature, missing/malformed code.
    const stateFailure = !matched
      ? candidates.length === 0
        ? "flow_cookie_missing"
        : candidates.every((c) => c.parsed === null)
          ? "flow_cookie_malformed"
          : state.length === 0
            ? "state_param_missing"
            : "state_mismatch"
      : !signatureOk
        ? "signature_invalid"
        : !code
          ? "code_missing"
          : code.length > 2048 || hasControlOrSpace(code)
            ? "code_malformed"
            : null;
    if (stateFailure || !trusted) {
      const diagnostic = emit({
        stage: "state_check",
        outcome: "failed",
        failure_category: stateFailure ?? "state_mismatch",
        account,
        pending_flows: candidates.length,
        flow_matched: Boolean(matched),
      });
      // Clear only a matched flow (it is consumed/forged); an
      // unmatched callback must not kill another tab's sign-in.
      return fail("invalid_state", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
    }
    emit({
      stage: "state_check",
      outcome: "ok",
      failure_category: null,
      account,
      pending_flows: candidates.length,
      legacy_flow: matched!.name === LEGACY_OAUTH_COOKIE,
    });

    // Token exchange: thrown (discovery/network/timeout) and
    // provider-error responses are categorised separately; neither
    // collapses into generic callback_failed any more.
    let tok: Awaited<ReturnType<CallbackDeps["exchangeCode"]>>;
    try {
      tok = await deps.exchangeCode(code, trusted.verifier);
    } catch (e) {
      const diagnostic = emit({
        stage: "token_exchange",
        outcome: "failed",
        failure_category: categorizeThrown("token_exchange", e),
        account,
        duration_ms: Date.now() - startedAt,
      });
      return fail("token_exchange_failed", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
    }
    if (tok && typeof tok.error === "string" && tok.error) {
      const { failure_category, http_status } = categorizeTokenError(tok.error);
      const diagnostic = emit({
        stage: "token_exchange",
        outcome: "failed",
        failure_category,
        account,
        http_status,
        duration_ms: Date.now() - startedAt,
      });
      return fail("token_exchange_failed", returnTo, account, {
        clearCookieNames: clearMatched,
        diagnostic,
        provider: safeProviderError(tok.error, tok.error_description),
      });
    }
    // Tokens become a Bearer header and an encrypted cookie: require
    // bounded strings with no whitespace/control characters.
    if (typeof tok?.access_token !== "string" || !tok.access_token) {
      const diagnostic = emit({
        stage: "token_exchange",
        outcome: "failed",
        failure_category: "access_value_missing",
        account,
        duration_ms: Date.now() - startedAt,
      });
      return fail("token_exchange_failed", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
    }
    if (tok.access_token.length > 8192 || hasControlOrSpace(tok.access_token)) {
      const diagnostic = emit({
        stage: "token_exchange",
        outcome: "failed",
        failure_category: "access_value_malformed",
        account,
        duration_ms: Date.now() - startedAt,
      });
      return fail("token_exchange_failed", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
    }
    emit({
      stage: "token_exchange",
      outcome: "ok",
      failure_category: null,
      account,
      duration_ms: Date.now() - startedAt,
    });

    const finishWithSubject = async (sub: string): Promise<CallbackResult> => {
      let sessionCookie: string;
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const encrypted = deps.encryptSession(
          JSON.stringify({
            t: tok.access_token,
            u: deps.hashSubject(sub),
            iat: nowSec,
            exp: nowSec + 3600,
            a: account,
          }),
        );
        if (typeof encrypted !== "string" || !encrypted) throw new Error("empty session value");
        sessionCookie = encodeURIComponent(encrypted);
      } catch {
        const diagnostic = emit({
          stage: "session_create",
          outcome: "failed",
          failure_category: "encrypt_failed",
          account,
        });
        return fail("callback_failed", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
      }
      emit({ stage: "session_create", outcome: "ok", failure_category: null, account });
      if (deps.verifySessionCookie) {
        const check = deps.verifySessionCookie(sessionCookie, account);
        const diagnostic = emit({
          stage: "cookie_persistence_precheck",
          outcome: check.ok ? "ok" : "failed",
          failure_category: check.failure_category,
          account,
          value_bytes: check.value_bytes,
        });
        if (!check.ok)
          return fail("session_cookie_failed", returnTo, account, {
            clearCookieNames: clearMatched,
            diagnostic,
          });
      }
      return {
        location: connectedLanding(account, returnTo),
        sessionCookie,
        account,
        returnTo,
        clearCookieNames: clearMatched,
        diagnostic: {
          stage: "cookie_persistence_precheck",
          outcome: "ok",
          failure_category: null,
          account,
          duration_ms: Date.now() - startedAt,
        },
      };
    };
    // Identity is REQUIRED: a validated ID token when eToro returns
    // one, otherwise the userinfo subject for the access token
    // (sign-in requests only registered scopes, no openid). No
    // verified identity, no session — fail closed either way.
    if (typeof tok.id_token !== "string" || !tok.id_token) {
      if (!deps.fetchUserinfoSubject) {
        const diagnostic = emit({
          stage: "id_token_check",
          outcome: "failed",
          failure_category: "id_value_missing",
          account,
        });
        return fail("id_token_missing", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
      }
      let userinfoSub: string;
      try {
        userinfoSub = await deps.fetchUserinfoSubject(tok.access_token);
      } catch {
        const diagnostic = emit({
          stage: "id_token_check",
          outcome: "failed",
          failure_category: "userinfo_failed",
          account,
        });
        return fail("id_token_missing", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
      }
      if (typeof userinfoSub !== "string" || !userinfoSub || userinfoSub.length > 256 || hasControlOrSpace(userinfoSub)) {
        const diagnostic = emit({
          stage: "id_token_check",
          outcome: "failed",
          failure_category: "subject_malformed",
          account,
        });
        return fail("id_token_invalid", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
      }
      emit({
        stage: "id_token_check",
        outcome: "ok",
        failure_category: null,
        account,
        claim_absent: true,
        legacy_flow: matched!.name === LEGACY_OAUTH_COOKIE,
        claim_expected: false,
      });
      // Skip ID-token validation; session creation below uses sub.
      return finishWithSubject(userinfoSub);
    }
    if (tok.id_token.length > 16384 || hasControlOrSpace(tok.id_token)) {
      const diagnostic = emit({
        stage: "id_token_check",
        outcome: "failed",
        failure_category: "malformed",
        account,
      });
      return fail("id_token_invalid", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
    }
    let sub: string;
    try {
      sub = await deps.validateIdToken(tok.id_token, trusted.nonce);
    } catch (e) {
      const diagnostic = emit({
        stage: "id_token_check",
        outcome: "failed",
        failure_category: categorizeThrown("id_token_check", e),
        account,
      });
      return fail("id_token_invalid", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
    }
    if (typeof sub !== "string" || !sub || sub.length > 256 || hasControlOrSpace(sub)) {
      const diagnostic = emit({
        stage: "id_token_check",
        outcome: "failed",
        failure_category: "subject_malformed",
        account,
      });
      return fail("id_token_invalid", returnTo, account, { clearCookieNames: clearMatched, diagnostic });
    }
    // Nonce enforcement independent of the validator wiring (see
    // header). Absent claim is accepted explicitly and now logged,
    // so a live sign-in can prove whether eToro echoes the nonce.
    let claimAbsent = false;
    if (trusted.nonce !== null) {
      const { decodable, claim } = idTokenNonceClaim(tok.id_token);
      claimAbsent = decodable && claim === undefined;
      if (!decodable || !oidcNonceMatches(claim, trusted.nonce)) {
        const diagnostic = emit({
          stage: "id_token_check",
          outcome: "failed",
          failure_category: decodable ? "claim_mismatch" : "malformed",
          account,
        });
        return fail("id_token_nonce_mismatch", returnTo, account, {
          clearCookieNames: clearMatched,
          diagnostic,
        });
      }
    }
    emit({
      stage: "id_token_check",
      outcome: "ok",
      failure_category: null,
      account,
      claim_absent: claimAbsent,
      // legacy_flow is about the cookie shape; claim_expected=false
      // with legacy_flow=false means ETORO_OAUTH_NONCE=off was used.
      legacy_flow: matched!.name === LEGACY_OAUTH_COOKIE,
      claim_expected: trusted.nonce !== null,
    });

    return finishWithSubject(sub);
  } catch {
    const diagnostic = emit({
      stage: "callback_received",
      outcome: "failed",
      failure_category: "callback_threw_other",
    });
    return fail("callback_failed", "/portfolio", "real", { diagnostic });
  }
}
