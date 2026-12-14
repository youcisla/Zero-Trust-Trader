// Structured logging + readiness helpers (OBS-01 / OBS-03, Sprint 2 D).
//
// Pure and dependency-free so tests can assert the exact line shape.
// Rules: one JSON object per line, a correlation id on every line,
// secret-like keys and secret-shaped values redacted, no PII fields
// passed in by callers (tickers / status codes / counts are fine;
// account ids, emails, cookies and raw provider payloads are not).
// Nothing here ever logs an env value — booleans only.

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

// Segment-aware secret/PII key matching. Splitting on separators and
// camelCase boundaries catches auth_code / codeVerifier /
// OWNER_ETORO_SUB / ownerSub without redacting benign lookalikes
// (status_code, error_code, pinned_model, shipping, subscription).
const SECRET_SEGMENTS = new Set([
  "secret", "token", "password", "passwd", "authorization", "cookie",
  "session", "credential", "credentials", "bearer", "verifier",
  "nonce", "sub", "subject", "pin", "otp", "totp", "csrf",
  "signature", "sig", "jwt", "email", "phone",
]);
// `code` is a credential only bare or auth-flavoured; status/error/
// provider/http codes are exactly what logs exist to record.
const CODE_QUALIFIERS = new Set([
  "auth", "oauth", "oidc", "authorization", "verification", "otp",
  "totp", "mfa", "2fa", "login", "pin", "one", "time",
]);
const ID_OWNERS = new Set([
  "account", "user", "customer", "owner", "client", "subject", "etoro",
]);

function isSecretKey(key: string): boolean {
  const segments = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (segments.some((s) => SECRET_SEGMENTS.has(s))) return true;
  if (
    segments.includes("code") &&
    (segments.length === 1 || segments.some((s) => CODE_QUALIFIERS.has(s)))
  )
    return true;
  // oauth_state / auth_state are CSRF credentials; bare `state`
  // (e.g. risk durability) is not.
  if (
    segments.includes("state") &&
    segments.some((s) => s === "oauth" || s === "auth" || s === "csrf")
  )
    return true;
  // account_id / user_id / … are identifiers; bare `account`
  // ("real" / "demo") is a label and stays.
  if (segments[segments.length - 1] === "id" && segments.some((s) => ID_OWNERS.has(s)))
    return true;
  if (
    segments.includes("key") &&
    (segments.length === 1 ||
      segments.some((s) =>
        ["api", "private", "signing", "encryption", "access", "client", "master"].includes(s),
      ))
  )
    return true;
  // Concatenated lowercase forms (accesstoken, clientsecret, apikey,
  // codeverifier): substring check on the joined key. Deliberately
  // excludes code/sub/pin/otp — those need segment boundaries above.
  const joined = segments.join("");
  // Concatenated auth-code forms have no segment boundary to match
  // on, so match them anchored/exact: authcode & friends redact,
  // benign concatenations (statuscode, errorcode) stay.
  if (/^(authcode|oauthcode|verificationcode|otpcode|logincode|oidccode|pincode|totpcode|onetimecode)$/.test(joined)) return true;
  return /(secret|token|password|passwd|authorization|cookie|session|credential|bearer|verifier|nonce|apikey|privatekey|signingkey|encryptionkey)/.test(
    joined,
  );
}
// Secret-shaped substrings inside otherwise-safe string values.
const SECRET_VALUE =
  /(Bearer\s+\S+|sk-[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})/g;
const EMAIL_VALUE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const MAX_STRING = 300;
const MAX_DEPTH = 4;

function redactString(s: string): string {
  const cleaned = s.replace(SECRET_VALUE, "[redacted]").replace(EMAIL_VALUE, "[redacted-email]");
  return cleaned.length > MAX_STRING ? `${cleaned.slice(0, MAX_STRING)}…` : cleaned;
}

/** Deep-redact a value for logging. Secret-like keys become
 *  "[redacted]" at any depth; strings are scrubbed for bearer/API-key/
 *  JWT/email shapes and truncated; cycles and deep nesting are cut. */
export function redactForLog(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error)
    return { error_name: value.name, error_message: redactString(value.message) };
  if (typeof value !== "object") return String(value);
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (seen.has(value)) return "[cycle]";
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactForLog(v, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>))
    out[k] = isSecretKey(k) ? "[redacted]" : redactForLog(v, depth + 1, seen);
  return out;
}

let counter = 0;
/** Correlation id for one request/operation leg. Uses Web Crypto when
 *  available; the fallback is still unique per instance + call. */
export function newCorrelationId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  counter += 1;
  return `cid-${Date.now().toString(36)}-${counter.toString(36)}`;
}

export type LogOptions = {
  correlationId?: string;
  now?: () => Date;
  sink?: (line: string) => void;
};

/** Format one structured log line (pure; exported for tests). */
export function formatLogLine(
  level: LogLevel,
  event: string,
  fields: LogFields = {},
  opts: LogOptions = {},
): string {
  const safe = redactForLog(fields) as Record<string, unknown>;
  // Envelope keys win over caller fields so a stray `level`/`ts` in
  // fields can never spoof the line's own metadata. The event name
  // itself is scrubbed too (a caller interpolating a bearer/key/email
  // or CRLF into it must not leak or forge a second line), and an
  // untrusted correlation id is replaced, never echoed as-is.
  return JSON.stringify({
    ...safe,
    ts: (opts.now ? opts.now() : new Date()).toISOString(),
    level,
    event: redactString(String(event)).replace(/[\u0000-\u001f\u007f]/g, " "),
    correlation_id: sanitizeCorrelationId(opts.correlationId) ?? newCorrelationId(),
  });
}

export type Logger = {
  correlationId: string;
  child: (fields: LogFields) => Logger;
  debug: (event: string, fields?: LogFields) => void;
  info: (event: string, fields?: LogFields) => void;
  warn: (event: string, fields?: LogFields) => void;
  error: (event: string, fields?: LogFields) => void;
};

/** Logger bound to one correlation id. Default sink is the console
 *  method matching the level (Vercel captures stdout/stderr lines). */
export function createLogger(opts: LogOptions & { base?: LogFields } = {}): Logger {
  // Sanitise once here so every line from this logger (and children)
  // carries the same id the caller can read back — formatLogLine
  // would otherwise mint a fresh replacement per line.
  const correlationId = sanitizeCorrelationId(opts.correlationId) ?? newCorrelationId();
  const base = opts.base ?? {};
  const emit = (level: LogLevel) => (event: string, fields: LogFields = {}) => {
    const line = formatLogLine(level, event, { ...base, ...fields }, { ...opts, correlationId });
    if (opts.sink) opts.sink(line);
    else if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  };
  return {
    correlationId,
    child: (fields) => createLogger({ ...opts, correlationId, base: { ...base, ...fields } }),
    debug: emit("debug"),
    info: emit("info"),
    warn: emit("warn"),
    error: emit("error"),
  };
}

/** Stable, client-safe error code for a thrown provider failure.
 *  Never returns the raw message (SEC-12): messages can embed URLs,
 *  headers or upstream detail that anonymous callers must not see. */
export function providerErrorCode(e: unknown): "provider_timeout" | "provider_unavailable" {
  const name = e instanceof Error ? e.name : "";
  return name === "TimeoutError" || name === "AbortError"
    ? "provider_timeout"
    : "provider_unavailable";
}

// ------------------------------------------------------------- OBS-03
// Health ("the process answers") is not readiness ("durable paper /
// evidence operation can be trusted"). Readiness is computed from
// configuration booleans only — never secret values — and this check
// deliberately does NOT probe Yahoo: /api/status is polled, and price
// freshness is per-symbol `price_as_of`, not a status-endpoint claim.

export type ReadinessInput = {
  durableStoreConfigured: boolean;
  cronSecretConfigured: boolean;
  appSecretConfigured: boolean;
  riskDurability: string;
  deepseekConfigured: boolean;
  jevConfigured: boolean;
  etoroConfigured: boolean;
};

export type Readiness = {
  /** Ready for durable paper/evidence operation. Never live trading. */
  ready: boolean;
  /** Every reason readiness is blocked or degraded, stable codes. */
  reasons: string[];
  blockers: string[];
  degraded: string[];
  checks: {
    durable_store_configured: boolean;
    cron_secret_configured: boolean;
    app_secret_configured: boolean;
    risk_durability: string;
    providers: {
      yahoo: { configured: true; requires_key: false };
      deepseek: boolean;
      jev_openrouter: boolean;
      etoro: boolean;
    };
    price_freshness_probed: false;
  };
  note: string;
};

export function buildReadiness(input: ReadinessInput): Readiness {
  const blockers: string[] = [];
  if (!input.durableStoreConfigured) blockers.push("durable_store_not_configured");
  if (!input.cronSecretConfigured) blockers.push("cron_secret_not_configured");
  if (!input.appSecretConfigured) blockers.push("app_secret_not_configured");
  if (input.riskDurability !== "durable") blockers.push("risk_state_not_durable");
  const degraded: string[] = [];
  if (!input.deepseekConfigured) degraded.push("deepseek_not_configured");
  if (!input.jevConfigured) degraded.push("jev_not_configured");
  if (!input.etoroConfigured) degraded.push("etoro_not_configured");
  return {
    ready: blockers.length === 0,
    reasons: [...blockers, ...degraded],
    blockers,
    degraded,
    checks: {
      durable_store_configured: input.durableStoreConfigured,
      cron_secret_configured: input.cronSecretConfigured,
      app_secret_configured: input.appSecretConfigured,
      risk_durability: input.riskDurability,
      providers: {
        yahoo: { configured: true, requires_key: false },
        deepseek: input.deepseekConfigured,
        jev_openrouter: input.jevConfigured,
        etoro: input.etoroConfigured,
      },
      price_freshness_probed: false,
    },
    note: "Readiness covers durable paper/evidence operation only; live trading stays disabled. Price freshness is per-symbol price_as_of and is not probed here, so a ready status never claims fresh prices.",
  };
}

// ------------------------------------------- OBS-01 correlation headers
// Adoption is status-only so far: /api/status is the one route using
// these helpers, so one id traces that request across its log line
// and back to the caller (response header). Other routes do not adopt
// them yet — do not claim request-wide tracing until they do. Inbound
// ids are untrusted: an id is echoed only if it is short and drawn
// from a safe charset — anything else (CRLF/log injection, spaces,
// emails, bearer, key or JWT shapes, oversized values) is discarded
// and a fresh id minted, never truncated (truncation could collide
// distinct callers).

export const CORRELATION_ID_HEADER = "x-correlation-id";
export const REQUEST_ID_HEADER = "x-request-id";
const MAX_CORRELATION_ID = 128;
const CORRELATION_ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
// Three dot-separated base64url segments is JWT-shaped (header.payload.
// signature); a credential must never be echoed as a correlation id.
// Rejecting a benign triple-dotted id only mints a fresh one.
const JWT_SHAPE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){2,}$/;

/** Sanitise an untrusted correlation id; null when unusable. */
export function sanitizeCorrelationId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_CORRELATION_ID) return null;
  if (!CORRELATION_ID_SHAPE.test(trimmed)) return null;
  // Charset alone would pass "sk-…" key shapes and JWTs; never echo those.
  if (/^(sk-|bearer)/i.test(trimmed)) return null;
  if (JWT_SHAPE.test(trimmed)) return null;
  return trimmed;
}

export type HeaderSource =
  | { get: (name: string) => string | null | undefined }
  | Record<string, string | string[] | undefined>;

function headerValue(headers: HeaderSource, name: string): string | null {
  if (typeof (headers as { get?: unknown }).get === "function")
    return (headers as { get: (n: string) => string | null | undefined }).get(name) ?? null;
  const record = headers as Record<string, string | string[] | undefined>;
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() !== name) continue;
    const v = record[key];
    return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
  }
  return null;
}

/** Correlation id for a request: a valid inbound x-correlation-id,
 *  else a valid x-request-id, else a freshly generated id. */
export function correlationIdFromHeaders(
  headers: HeaderSource,
  opts: { generate?: () => string } = {},
): string {
  return (
    sanitizeCorrelationId(headerValue(headers, CORRELATION_ID_HEADER)) ??
    sanitizeCorrelationId(headerValue(headers, REQUEST_ID_HEADER)) ??
    (opts.generate ? opts.generate() : newCorrelationId())
  );
}

/** Response headers carrying the correlation id, mergeable into a
 *  route's existing header record. An invalid id is replaced, never
 *  echoed, so callers can pass the extracted id straight through. */
export function correlationResponseHeaders(
  correlationId: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return { ...extra, [CORRELATION_ID_HEADER]: sanitizeCorrelationId(correlationId) ?? newCorrelationId() };
}

// ------------------------------------------------- OBS-03/AUTO-12 alerts
// Pure alert evaluation over readiness-shaped inputs: configuration
// booleans, durability labels, counters and ages only — never secret
// values, raw provider messages or account data (SEC-12). This decides
// WHAT is alert-worthy; delivering alerts (paging/webhook/cron digest)
// is a separate, not-yet-wired step, so nothing here sends anything.

export type AlertSeverity = "critical" | "high" | "medium" | "low";

export type AlertEvent = {
  severity: AlertSeverity;
  /** Stable machine code; safe to expose (mirrors readiness codes). */
  code: string;
  component: string;
  message: string;
  details: Record<string, string | number | boolean>;
};

export type AlertInput = {
  durableStoreConfigured: boolean;
  riskDurability: string;
  cronSecretConfigured: boolean;
  appSecretConfigured?: boolean;
  /** Providers expected but not configured (names only). */
  providersNotConfigured?: string[];
  aiCap?: { exhausted?: boolean; used?: number; limit?: number };
  providerErrors?: { provider: string; code?: string; count?: number }[];
  providerStale?: {
    provider: string;
    stale?: boolean;
    ageSeconds?: number;
    staleAfterSeconds?: number;
  }[];
};

const SEVERITY_RANK: Record<AlertSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
// Provider/component names are echoed, so keep them to a plain label.
function safeLabel(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const cleaned = value.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 40);
  return cleaned || "unknown";
}
function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), 1_000_000)
    : 0;
}
// Allowlisted provider error codes only (SEC-12): a raw upstream
// message or URL passed as `code` collapses to provider_error.
function safeProviderErrorCode(code: unknown): string {
  const c = typeof code === "string" ? code.trim().toLowerCase() : "";
  if (c === "provider_timeout" || c === "timeout" || c === "aborterror") return "provider_timeout";
  if (c === "provider_rate_limited" || c === "rate_limited" || c === "429") return "provider_rate_limited";
  if (c === "provider_unavailable" || c === "unavailable") return "provider_unavailable";
  return "provider_error";
}

export function evaluateAlerts(input: AlertInput): AlertEvent[] {
  const alerts: AlertEvent[] = [];
  const add = (severity: AlertSeverity, code: string, component: string,
    message: string, details: AlertEvent["details"] = {}) =>
    alerts.push({ severity, code, component, message, details });

  if (!input.durableStoreConfigured)
    add("high", "ledger_ephemeral", "ledger",
      "Measurement ledger is ephemeral: decision evidence will not survive a restart.",
      { durable_store_configured: false });
  if (input.riskDurability !== "durable")
    add("high", "risk_state_not_durable", "risk",
      "Risk state (kill switch, limits) is not durable and may reset on restart.",
      { risk_durability: safeLabel(input.riskDurability) });
  if (!input.cronSecretConfigured)
    add("medium", "cron_secret_missing", "cron",
      "CRON_SECRET is not configured: scheduled scan/evidence jobs cannot authenticate.",
      { cron_secret_configured: false });
  if (input.appSecretConfigured === false)
    add("high", "app_secret_missing", "auth",
      "APP_SECRET is missing or too short: sessions cannot be trusted.",
      { app_secret_configured: false });

  for (const provider of input.providersNotConfigured ?? [])
    add("low", "provider_not_configured", safeLabel(provider),
      "An expected provider is not configured; its votes/data are unavailable.");

  const cap = input.aiCap;
  if (cap) {
    const used = safeCount(cap.used);
    const limit = typeof cap.limit === "number" && Number.isFinite(cap.limit) && cap.limit >= 0
      ? Math.floor(cap.limit) : undefined;
    const exhausted = cap.exhausted === true || (limit !== undefined && used >= limit);
    if (exhausted)
      add("medium", "ai_daily_cap_exhausted", "ai",
        "Daily AI call cap is exhausted: AI votes are off until it resets.",
        limit !== undefined ? { used, limit } : {});
    else if (limit !== undefined && limit > 0 && used / limit >= 0.9)
      add("low", "ai_daily_cap_near_limit", "ai",
        "Daily AI call cap is at least 90% used.", { used, limit });
  }

  for (const err of input.providerErrors ?? []) {
    const count = safeCount(err.count) || 1;
    const code = safeProviderErrorCode(err.code);
    add(count >= 5 ? "high" : "medium", code, safeLabel(err.provider),
      code === "provider_rate_limited"
        ? "Provider is rate-limiting requests."
        : "Provider requests are failing.",
      { error_count: count });
  }

  for (const stale of input.providerStale ?? []) {
    const age = safeCount(stale.ageSeconds);
    const threshold = safeCount(stale.staleAfterSeconds);
    const isStale = stale.stale === true || (threshold > 0 && age > threshold);
    if (isStale)
      add("medium", "provider_data_stale", safeLabel(stale.provider),
        "Provider data is older than its freshness threshold.",
        threshold > 0 ? { age_seconds: age, stale_after_seconds: threshold } : {});
  }

  return alerts.sort((a, b) =>
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    a.code.localeCompare(b.code) || a.component.localeCompare(b.component));
}

export type AlertsSummary = {
  total: number;
  highest_severity: AlertSeverity | null;
  by_severity: Record<AlertSeverity, number>;
  codes: string[];
};

/** Counts + codes only — the shape safe for a public status body
 *  under the SEC-08 accepted exposure (no new data beyond the
 *  readiness codes already exposed there). */
export function summarizeAlerts(alerts: AlertEvent[]): AlertsSummary {
  const by: Record<AlertSeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const a of alerts) by[a.severity] += 1;
  const highest = (Object.keys(by) as AlertSeverity[])
    .sort((x, y) => SEVERITY_RANK[x] - SEVERITY_RANK[y])
    .find((s) => by[s] > 0) ?? null;
  return { total: alerts.length, highest_severity: highest, by_severity: by,
    codes: alerts.map((a) => a.code) };
}
