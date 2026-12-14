// Redacted, structured diagnostics for the eToro sign-in callback.
//
// Why: sign-in failures were silent or collapsed into one generic
// code ("didn't return anything, just didn't loggin"). Every stage of
// the callback now emits one structured event through the existing
// redacting logger (src/lib/log.ts), carrying ONLY allowlisted
// categories — never a code, state, nonce, token, subject, cookie
// value, provider message, or URL. Provider/JOSE error detail is
// mapped to a fixed category here; the raw error never reaches a log
// line, so a future provider message containing a credential-shaped
// string cannot leak through diagnostics.
//
// Field names deliberately avoid the logger's secret segments
// (token/cookie/session/nonce/sub/…): values here are categories and
// counts, and they must survive redaction to be useful.

export type AuthStage =
  | "authorize_start"
  | "callback_received"
  | "state_check"
  | "token_exchange"
  | "id_token_check"
  | "session_create"
  | "cookie_persistence_precheck"
  | "cookie_persistence_check";

export type AuthDiagnosticEvent = {
  stage: AuthStage;
  outcome: "ok" | "failed";
  /** Allowlisted failure category; null on success. */
  failure_category: string | null;
  account?: "real" | "demo";
  [field: string]: string | number | boolean | null | undefined;
};

// --- Provider authorize error (callback ?error=…) ---------------------

const PROVIDER_ERROR_CATEGORIES: Record<string, string> = {
  access_denied: "provider_access_denied",
  invalid_scope: "provider_invalid_scope",
  invalid_request: "provider_invalid_request",
  unauthorized_client: "provider_unauthorized_client",
  unsupported_response_type: "provider_unsupported_response_type",
  server_error: "provider_server_error",
  temporarily_unavailable: "provider_temporarily_unavailable",
  interaction_required: "provider_interaction_required",
  login_required: "provider_login_required",
  consent_required: "provider_consent_required",
};

/** Map a raw provider `error` param to a fixed category. Unknown
 *  values collapse to provider_error_other — the raw string is
 *  attacker/provider-controlled and is never echoed to logs or UI. */
export function categorizeProviderError(raw: unknown): string {
  if (typeof raw !== "string") return "provider_error_other";
  return PROVIDER_ERROR_CATEGORIES[raw.trim().toLowerCase()] ?? "provider_error_other";
}

// --- Token exchange -----------------------------------------------------

const TOKEN_ERROR_CATEGORIES: Record<string, string> = {
  invalid_grant: "invalid_grant",
  invalid_client: "invalid_client",
  invalid_request: "invalid_token_request",
  unauthorized_client: "unauthorized_client",
  unsupported_grant_type: "unsupported_grant_type",
  invalid_scope: "invalid_scope",
  etoro_not_configured: "not_configured",
  invalid_token_request: "invalid_token_request",
};

export type TokenExchangeFailure = {
  failure_category: string;
  /** HTTP status when the provider answered non-2xx, else null. */
  http_status: number | null;
};

/** Categorise a token-endpoint `error` value returned by exchangeCode
 *  (src/lib/etoro.ts already allowlists it to a short code or
 *  token_http_<status>; this maps it again so nothing unlisted can
 *  reach a log line even if that contract changes). */
export function categorizeTokenError(raw: unknown): TokenExchangeFailure {
  if (typeof raw === "string") {
    const http = /^token_http_(\d{3})$/.exec(raw);
    if (http) {
      const status = Number(http[1]);
      return {
        failure_category: status >= 500 ? "provider_http_5xx" : "provider_http_4xx",
        http_status: status,
      };
    }
    const known = TOKEN_ERROR_CATEGORIES[raw.trim().toLowerCase()];
    if (known) return { failure_category: known, http_status: null };
  }
  return { failure_category: "provider_error_other", http_status: null };
}

/** Categorise a thrown token-exchange failure (discovery, network,
 *  timeout). Matches on error name / fixed message shapes only and
 *  returns fixed strings — the message itself is never logged. */
export function categorizeThrown(stage: "token_exchange" | "id_token_check", e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  const message = e instanceof Error ? e.message : "";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  if (/discovery document failed endpoint pinning/i.test(message)) return "discovery_pinning_failed";
  if (/eToro discovery HTTP/i.test(message)) return "discovery_unavailable";
  if (stage === "id_token_check") return categorizeIdTokenError(e);
  // fetch() network failures surface as TypeError in Node/undici.
  if (name === "TypeError") return "network";
  return "exchange_threw_other";
}

// --- ID token validation --------------------------------------------------

const JOSE_CODE_CATEGORIES: Record<string, string> = {
  ERR_JWT_EXPIRED: "expired",
  ERR_JWS_SIGNATURE_VERIFICATION_FAILED: "signature_invalid",
  ERR_JWKS_NO_MATCHING_KEY: "jwks_no_matching_key",
  ERR_JWKS_MULTIPLE_MATCHING_KEYS: "jwks_multiple_matching_keys",
  ERR_JWKS_INVALID: "jwks_invalid",
  ERR_JWK_INVALID: "jwks_invalid",
  ERR_JWT_INVALID: "malformed",
  ERR_JWS_INVALID: "malformed",
  ERR_JOSE_NOT_SUPPORTED: "unsupported_alg_or_format",
  ERR_JOSE_ALG_NOT_ALLOWED: "unsupported_alg_or_format",
};

const CLAIM_CATEGORIES: Record<string, string> = {
  iss: "issuer_mismatch",
  aud: "audience_mismatch",
  exp: "expired",
  nbf: "not_yet_valid",
  iat: "issued_at_invalid",
  sub: "subject_invalid",
};

/** Categorise an ID-token validation failure from validateIdToken
 *  (jose errors carry a stable `code`, and claim failures a `claim`
 *  name — both allowlisted here) or from its fixed local messages. */
export function categorizeIdTokenError(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string") {
    if (code === "ERR_JWT_CLAIM_VALIDATION_FAILED") {
      const claim = (e as { claim?: unknown }).claim;
      return (typeof claim === "string" && CLAIM_CATEGORIES[claim]) || "claim_validation_failed";
    }
    const known = JOSE_CODE_CATEGORIES[code];
    if (known) return known;
    if (code.startsWith("ERR_JWK")) return "jwks_unavailable";
    if (code.startsWith("ERR_JWT") || code.startsWith("ERR_JWS") || code.startsWith("ERR_JOSE"))
      return "validation_failed_other";
  }
  const name = e instanceof Error ? e.name : "";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  const message = e instanceof Error ? e.message : "";
  if (/nonce mismatch/i.test(message)) return "claim_mismatch";
  if (/no sub/i.test(message)) return "subject_missing";
  if (/client id is not configured/i.test(message)) return "not_configured";
  if (/expected oidc nonce is malformed/i.test(message)) return "expected_claim_malformed";
  if (/id token is malformed/i.test(message)) return "malformed";
  if (/discovery document failed endpoint pinning/i.test(message)) return "discovery_pinning_failed";
  if (/eToro discovery HTTP/i.test(message)) return "discovery_unavailable";
  if (name === "TypeError") return "network";
  return "validation_failed_other";
}

// --- Session-cookie persistence pre-check ---------------------------------

/** Browsers silently drop a cookie whose name=value exceeds ~4096
 *  bytes (RFC 6265bis). A long access token encrypted into the
 *  session cookie can cross that line and sign-in then "succeeds"
 *  with no session stored — so size is verified BEFORE redirecting,
 *  and the failure is named instead of silent. */
export const MAX_SESSION_COOKIE_BYTES = 4096;
/** Total encrypted value cap across chunks (8 x 3000 chars). */
export const MAX_SESSION_VALUE_BYTES = 24000;

export type SessionCookieCheck = {
  ok: boolean;
  failure_category:
    | null
    | "value_missing"
    | "value_too_large"
    | "value_unreadable"
    | "account_mismatch";
  /** Byte length of `name=value` as the browser measures it. */
  value_bytes: number;
};

export function verifySessionCookieValue(
  cookieName: string,
  value: string | null | undefined,
  readSession: (value: string) => { a: "real" | "demo"; exp: number } | null,
  expectedAccount: "real" | "demo",
): SessionCookieCheck {
  if (typeof value !== "string" || !value)
    return { ok: false, failure_category: "value_missing", value_bytes: 0 };
  const valueBytes = Buffer.byteLength(`${cookieName}=${value}`, "utf8");
  if (valueBytes > MAX_SESSION_VALUE_BYTES)
    return { ok: false, failure_category: "value_too_large", value_bytes: valueBytes };
  let session: { a: "real" | "demo"; exp: number } | null = null;
  try {
    session = readSession(value);
  } catch {
    session = null;
  }
  // Round-trip: the exact value we are about to Set-Cookie must
  // decrypt, be unexpired, and carry the chosen account — otherwise
  // the dashboard would land connected=1 with no usable session.
  if (!session || session.exp <= Math.floor(Date.now() / 1000))
    return { ok: false, failure_category: "value_unreadable", value_bytes: valueBytes };
  if (session.a !== expectedAccount)
    return { ok: false, failure_category: "account_mismatch", value_bytes: valueBytes };
  return { ok: true, failure_category: null, value_bytes: valueBytes };
}
