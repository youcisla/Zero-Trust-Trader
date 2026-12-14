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
import { parseAccount, type Account } from "./account";
import { connectedLanding, validateReturnTo } from "./auth-journey";

export type CallbackDeps = {
  exchangeCode: (code: string, verifier: string) => Promise<{ access_token?: string; id_token?: string }>;
  /** expectedNonce is null only for a legacy pre-nonce state cookie. */
  validateIdToken: (idToken: string, expectedNonce: string | null) => Promise<string>;
  encryptSession: (plain: string) => string;
  verifySigned: (payload: string, sig: string) => boolean;
  hashSubject: (sub: string) => string;
};

export type CallbackResult = {
  location: string;
  sessionCookie: string | null;
};

const fail = (code: string, returnTo = "/portfolio", account = "real"): CallbackResult => ({
  location: `/login?error=${encodeURIComponent(code)}&returnTo=${encodeURIComponent(validateReturnTo(returnTo))}&account=${account === "demo" ? "demo" : "real"}`,
  sessionCookie: null,
});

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
  /** Null only for legacy payloads issued before nonce support. */
  nonce: string | null;
};

/** Build the payload the route signs into the ztt_oauth cookie.
 *  Throws on malformed segments — a sign-in that cannot carry a valid
 *  nonce must not start (fail closed at start, not at callback). */
export function buildOAuthStatePayload(input: {
  state: string;
  verifier: string;
  account: Account;
  returnTo: string;
  nonce: string;
}): string {
  if (!SEGMENT_RE.test(input.state) || !SEGMENT_RE.test(input.verifier))
    throw new Error("OAuth state/verifier segment is malformed");
  if (!isValidOidcNonce(input.nonce)) throw new Error("OIDC nonce is malformed");
  const account = parseAccount(input.account);
  const returnTo = Buffer.from(validateReturnTo(input.returnTo), "utf8").toString("base64url");
  return `${input.state}.${input.verifier}.${account}.${returnTo}.${input.nonce}`;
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

const hasControlOrSpace = (v: string): boolean => /[\u0000-\u0020\u007f]/.test(v);

export async function processCallback(
  input: { code: string; state: string; rawCookie: string; providerError?: string },
  deps: CallbackDeps,
): Promise<CallbackResult> {
  try {
    // Split the signed cookie on its LAST dot: payload.sig. Bounded
    // size and explicit malformed-cookie handling (SEC-13) instead of
    // slicing arithmetic that could misparse short/garbled values.
    const raw = typeof input.rawCookie === "string" ? input.rawCookie : "";
    let payload = "";
    let sig = "";
    let parsed: OAuthStatePayload | null = null;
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
    const returnTo = parsed?.returnTo ?? "/portfolio";
    const account = parsed?.account ?? "real";
    if (input.providerError) return fail("etoro_denied", returnTo, account);
    const code = typeof input.code === "string" ? input.code : "";
    const state = typeof input.state === "string" ? input.state : "";
    if (
      !parsed ||
      !deps.verifySigned(payload, sig) ||
      !timingSafeEqual(parsed.state, state) ||
      !code ||
      code.length > 2048 ||
      hasControlOrSpace(code)
    ) {
      return fail("invalid_state", returnTo, account);
    }
    const tok = await deps.exchangeCode(code, parsed.verifier);
    // Tokens become a Bearer header and an encrypted cookie: require
    // bounded strings with no whitespace/control characters, never
    // whatever JSON type the provider (or a mock) handed back.
    if (
      typeof tok.access_token !== "string" ||
      !tok.access_token ||
      tok.access_token.length > 8192 ||
      hasControlOrSpace(tok.access_token)
    ) {
      return fail("token_exchange_failed", returnTo, account);
    }
    // ID token is REQUIRED (scope=openid): no validated identity, no session.
    if (typeof tok.id_token !== "string" || !tok.id_token || tok.id_token.length > 16384 || hasControlOrSpace(tok.id_token)) {
      return fail("id_token_missing", returnTo, account);
    }
    let subHash: string;
    try {
      const sub = await deps.validateIdToken(tok.id_token, parsed.nonce);
      if (typeof sub !== "string" || !sub || sub.length > 256 || hasControlOrSpace(sub))
        throw new Error("ID token sub is malformed");
      subHash = deps.hashSubject(sub);
    } catch {
      return fail("id_token_invalid", returnTo, account);
    }
    // Nonce enforcement independent of the validator wiring: the token
    // above has been signature-validated, so its claims can be read.
    // Legacy cookie (nonce=null) skips this explicitly; a stored nonce
    // with a mismatched/non-string claim, or an undecodable token,
    // fails closed. Absent claim is accepted (see header).
    if (parsed.nonce !== null) {
      const { decodable, claim } = idTokenNonceClaim(tok.id_token);
      if (!decodable || !oidcNonceMatches(claim, parsed.nonce))
        return fail("id_token_nonce_mismatch", returnTo, account);
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const sessionCookie = deps.encryptSession(
      JSON.stringify({ t: tok.access_token, u: subHash, iat: nowSec, exp: nowSec + 3600, a: account }),
    );
    if (typeof sessionCookie !== "string" || !sessionCookie)
      return fail("callback_failed", returnTo, account);
    return {
      location: connectedLanding(account, returnTo),
      sessionCookie: encodeURIComponent(sessionCookie),
    };
  } catch {
    return fail("callback_failed");
  }
}
