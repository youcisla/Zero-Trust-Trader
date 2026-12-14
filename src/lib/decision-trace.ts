// Decision-reconstruction metadata (OBS-02, Sprint 5 slice B).
//
// The ledger already records model/prompt versions, context/headline
// hashes and provider ai_usage per row; what it could not answer was
// "which build, which request, and how did each provider leg behave?"
// This pure helper builds that metadata block for a decision row /
// response. It is allowlist-only by construction: it reads named
// fields, validates each against a strict shape, and never passes
// through arbitrary caller objects — so secrets, account ids, emails
// or raw provider payloads handed in by mistake cannot leak into a
// stored trace. Invalid values become null / "unknown", never a
// truncated echo (truncation could collide distinct values or keep
// a secret prefix). Nothing here reads process.env itself; callers
// pass an env record and only the named build keys are consulted.

import { sanitizeCorrelationId } from "./log";

export const DECISION_TRACE_SCHEMA_VERSION = 1;
/** Hard bounds: a trace stays small enough to store on every row. */
export const MAX_TRACE_LEGS = 16;
export const MAX_LEG_LATENCY_MS = 600_000; // 10 minutes
export const MAX_LEG_ATTEMPTS = 10;

export type DecisionLegStatus =
  | "ok" | "pass" | "fail" | "error" | "timeout" | "rate_limited"
  | "not_run" | "not_applicable" | "skipped" | "unknown";

export type DecisionLegInput = {
  /** Leg label, e.g. "yahoo" | "news" | "fundamentals" | "deepseek" | "jev" | "risk" | "ledger". */
  leg?: unknown;
  name?: unknown;
  status?: unknown;
  latencyMs?: unknown;
  latency_ms?: unknown;
  httpStatus?: unknown;
  http_status?: unknown;
  attempts?: unknown;
  errorCode?: unknown;
  error_code?: unknown;
};

export type DecisionLegTrace = {
  leg: string;
  status: DecisionLegStatus;
  latency_ms: number | null;
  http_status: number | null;
  attempts: number | null;
  error_code: string | null;
};

export type DecisionTrace = {
  schema_version: typeof DECISION_TRACE_SCHEMA_VERSION;
  app_version: string | null;
  commit_sha: string | null;
  request_id: string | null;
  legs: DecisionLegTrace[];
  leg_count: number;
  legs_truncated: number;
  /** Sum of known leg latencies; legs may run in parallel, so this
   *  is total leg time, not wall-clock request time. */
  legs_total_latency_ms: number | null;
  slowest_leg: { leg: string; latency_ms: number } | null;
  status_counts: Partial<Record<DecisionLegStatus, number>>;
  replay: {
    mode: "hash_only";
    exact_replay_possible: false;
    limits: string[];
  };
};

/** Why a stored decision cannot be replayed bit-for-bit: the ledger
 *  keeps hashes, not raw context (by design — no raw AI text or
 *  headlines in rows). Stable codes, safe to store and display. */
export const REPLAY_LIMITS: readonly string[] = [
  "raw_context_not_stored_hash_only",
  "raw_provider_responses_not_stored",
  "market_and_news_data_may_have_changed_since_decision",
  "provider_model_output_not_deterministic",
];

// Semver-ish only (6.0.0, v6.0.0-beta.1+build.3). A free-form string
// could be a mis-set secret; anything off-shape becomes null.
const APP_VERSION_SHAPE =
  /^v?\d+(\.\d+){0,3}(-[A-Za-z0-9][A-Za-z0-9.-]*)?(\+[A-Za-z0-9][A-Za-z0-9.-]*)?$/;
export function sanitizeAppVersion(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 32) return null;
  return APP_VERSION_SHAPE.test(trimmed) ? trimmed : null;
}

/** Git SHA (short or full), hex only, normalised to lowercase. */
export function sanitizeCommitSha(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(trimmed) ? trimmed : null;
}

/** Request id, same rules as correlation ids (OBS-01): safe charset,
 *  bounded, secret/JWT/email shapes rejected, never truncated. */
export function sanitizeRequestId(value: unknown): string | null {
  return sanitizeCorrelationId(value);
}

/** Sanitised request id from inbound headers (Sprint 7, OBS-02):
 *  a valid x-correlation-id wins, else a valid x-request-id (same
 *  precedence as log.ts correlationIdFromHeaders), else null.
 *  Unlike that helper this never mints an id — the trace records
 *  the caller's id when they supplied a usable one and honestly
 *  records null otherwise; an invalid/secret-shaped value is
 *  discarded, never echoed or truncated. Never throws. */
export function requestIdFromHeaders(
  headers: { get: (name: string) => string | null | undefined } | null | undefined,
): string | null {
  try {
    if (!headers || typeof headers.get !== "function") return null;
    return (
      sanitizeRequestId(headers.get("x-correlation-id")) ??
      sanitizeRequestId(headers.get("x-request-id"))
    );
  } catch {
    return null;
  }
}

/** Measured leg latency in whole ms from two clock readings
 *  (Sprint 7, OBS-02), or null when the measurement is unusable:
 *  non-finite/non-number readings, a clock that went backwards, or
 *  a duration over MAX_LEG_LATENCY_MS are rejected, never clamped
 *  or invented. Fractional readings floor to whole ms — the leg
 *  took at least that long; nothing is rounded up. */
export function legLatencyMs(startedAt: unknown, endedAt: unknown): number | null {
  if (typeof startedAt !== "number" || typeof endedAt !== "number") return null;
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return null;
  const elapsed = Math.floor(endedAt - startedAt);
  return elapsed < 0 || elapsed > MAX_LEG_LATENCY_MS ? null : elapsed;
}

/** Run one decision leg and measure its wall-clock latency.
 *  The value (or thrown error) passes through untouched — timing
 *  never changes leg behaviour; a leg that throws aborts the
 *  decision as before, so no latency is recorded for it. Legs that
 *  never run are simply never measured and stay latency_ms: null
 *  in the trace, never 0. `now` is a test seam. */
export async function measureLeg<T>(
  run: () => Promise<T> | T,
  now: () => number = () => performance.now(),
): Promise<{ value: T; latency_ms: number | null }> {
  const startedAt = now();
  const value = await run();
  return { value, latency_ms: legLatencyMs(startedAt, now()) };
}

export type AppBuildInfo = { app_version: string | null; commit_sha: string | null };

/** Build identity from an env record. Only these keys are read —
 *  the rest of the environment (secrets included) is never touched
 *  or echoed. Missing/invalid values stay null, never invented. */
export function appBuildInfoFromEnv(
  env: Record<string, string | undefined> | null | undefined,
): AppBuildInfo {
  if (!env || typeof env !== "object") return { app_version: null, commit_sha: null };
  return {
    app_version:
      sanitizeAppVersion(env.APP_VERSION) ?? sanitizeAppVersion(env.npm_package_version),
    commit_sha:
      sanitizeCommitSha(env.VERCEL_GIT_COMMIT_SHA) ??
      sanitizeCommitSha(env.GIT_COMMIT_SHA) ??
      sanitizeCommitSha(env.COMMIT_SHA),
  };
}

// Leg labels are echoed into storage, so they must be plain labels;
// anything else (email, URL, secret shape, prose) collapses rather
// than being scrubbed into a near-copy of the original.
const LEG_LABEL_SHAPE = /^[a-z][a-z0-9_-]{0,31}$/;
function sanitizeLegLabel(value: unknown): string {
  if (typeof value !== "string") return "unknown_leg";
  const label = value.trim().toLowerCase();
  return LEG_LABEL_SHAPE.test(label) ? label : "unknown_leg";
}

// Map, not a plain record: a record lookup resolves prototype keys
// ("constructor", "__proto__", "toString", …) through Object.prototype,
// leaking a function/object past the allowlist as a bogus status.
const STATUS_ALIASES = new Map<string, DecisionLegStatus>([
  ["ok", "ok"], ["success", "ok"], ["succeeded", "ok"], ["completed", "ok"], ["complete", "ok"],
  ["pass", "pass"], ["passed", "pass"],
  ["fail", "fail"], ["failed", "fail"], ["failure", "fail"],
  ["error", "error"], ["errored", "error"], ["unavailable", "error"],
  ["timeout", "timeout"], ["timed_out", "timeout"], ["abort", "timeout"], ["aborted", "timeout"],
  ["rate_limited", "rate_limited"], ["rate_limit", "rate_limited"], ["429", "rate_limited"],
  ["not_run", "not_run"], ["notrun", "not_run"],
  ["not_applicable", "not_applicable"], ["n_a", "not_applicable"], ["na", "not_applicable"],
  ["skipped", "skipped"], ["skip", "skipped"],
  ["unknown", "unknown"],
]);

export function sanitizeLegStatus(value: unknown): DecisionLegStatus {
  if (typeof value !== "string" && typeof value !== "number") return "unknown";
  const key = String(value).trim().toLowerCase().replace(/[\s/-]+/g, "_");
  return STATUS_ALIASES.get(key) ?? "unknown";
}

// Allowlisted error codes only (SEC-12): a raw upstream message or
// URL passed as a code collapses to unknown_error, preserving that
// an error occurred without storing what the provider said.
const ERROR_CODES = new Set([
  "provider_timeout", "provider_unavailable", "provider_rate_limited",
  "provider_error", "not_configured", "cap_exhausted", "circuit_open",
  "invalid_response", "store_unavailable", "unknown_error",
]);
function sanitizeErrorCode(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return "unknown_error";
  const code = value.trim().toLowerCase();
  return ERROR_CODES.has(code) ? code : "unknown_error";
}

function boundedInt(value: unknown, min: number, max: number): number | null {
  // Non-integers are rejected outright, and the range check runs on
  // the value as supplied, never after rounding: 600000.4 ms and
  // 10.4 attempts must not round down into the bound, and a rounded
  // 120.4 -> 120 is a fabricated latency. Out-of-range is likewise
  // rejected, not clamped (same rule as HTTP statuses below).
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value < min || value > max ? null : value;
}

export function sanitizeDecisionLeg(input: unknown): DecisionLegTrace {
  const leg = (input && typeof input === "object" ? input : {}) as DecisionLegInput;
  return {
    leg: sanitizeLegLabel(leg.leg ?? leg.name),
    status: sanitizeLegStatus(leg.status),
    latency_ms: boundedInt(leg.latencyMs ?? leg.latency_ms, 0, MAX_LEG_LATENCY_MS),
    // Out-of-range HTTP statuses are rejected, not clamped into a
    // different status the provider never returned.
    http_status: (() => {
      const s = leg.httpStatus ?? leg.http_status;
      return typeof s === "number" && Number.isInteger(s) && s >= 100 && s <= 599
        ? s
        : null;
    })(),
    attempts: boundedInt(leg.attempts, 0, MAX_LEG_ATTEMPTS),
    error_code: sanitizeErrorCode(leg.errorCode ?? leg.error_code),
  };
}

export type DecisionTraceInput = {
  appVersion?: unknown;
  app_version?: unknown;
  commitSha?: unknown;
  commit_sha?: unknown;
  requestId?: unknown;
  request_id?: unknown;
  /** When given, build identity falls back to appBuildInfoFromEnv. */
  env?: Record<string, string | undefined> | null;
  legs?: readonly unknown[] | null;
};

/** Build the bounded, sanitised trace block. Pure: same input, same
 *  output; no clock, no env, no I/O of its own. */
export function buildDecisionTrace(input: DecisionTraceInput = {}): DecisionTrace {
  const fromEnv = appBuildInfoFromEnv(input.env);
  const rawLegs = Array.isArray(input.legs) ? input.legs : [];
  const legs = rawLegs.slice(0, MAX_TRACE_LEGS).map(sanitizeDecisionLeg);

  const statusCounts: Partial<Record<DecisionLegStatus, number>> = {};
  let totalLatency: number | null = null;
  let slowest: DecisionTrace["slowest_leg"] = null;
  for (const leg of legs) {
    statusCounts[leg.status] = (statusCounts[leg.status] ?? 0) + 1;
    if (leg.latency_ms !== null) {
      totalLatency = (totalLatency ?? 0) + leg.latency_ms;
      if (!slowest || leg.latency_ms > slowest.latency_ms)
        slowest = { leg: leg.leg, latency_ms: leg.latency_ms };
    }
  }

  return {
    schema_version: DECISION_TRACE_SCHEMA_VERSION,
    app_version:
      sanitizeAppVersion(input.appVersion ?? input.app_version) ?? fromEnv.app_version,
    commit_sha:
      sanitizeCommitSha(input.commitSha ?? input.commit_sha) ?? fromEnv.commit_sha,
    request_id: sanitizeRequestId(input.requestId ?? input.request_id),
    legs,
    leg_count: legs.length,
    legs_truncated: Math.max(0, rawLegs.length - legs.length),
    legs_total_latency_ms: totalLatency,
    slowest_leg: slowest,
    status_counts: statusCounts,
    replay: {
      mode: "hash_only",
      exact_replay_possible: false,
      limits: [...REPLAY_LIMITS],
    },
  };
}
