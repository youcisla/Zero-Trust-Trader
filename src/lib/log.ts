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

const SECRET_KEY =
  /(secret|token|password|passwd|api[_-]?key|authorization|cookie|session|credential|private[_-]?key|bearer)/i;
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
    out[k] = SECRET_KEY.test(k) ? "[redacted]" : redactForLog(v, depth + 1, seen);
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
  // fields can never spoof the line's own metadata.
  return JSON.stringify({
    ...safe,
    ts: (opts.now ? opts.now() : new Date()).toISOString(),
    level,
    event,
    correlation_id: opts.correlationId ?? newCorrelationId(),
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
  const correlationId = opts.correlationId ?? newCorrelationId();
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
