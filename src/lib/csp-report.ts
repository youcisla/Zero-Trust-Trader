// CSP violation reporting (SEC-11, Sprint 4 slice B).
//
// The Report-Only policy in next.config.ts points report-uri/report-to
// at POST /api/csp-report. Reports are unauthenticated, attacker-
// controlled input, so this module is deliberately paranoid:
//
// - method + content-type guards, a hard body-size cap enforced while
//   streaming (not after buffering), and the shared per-IP rate limiter;
// - an allowlist sanitiser: only directive / disposition / status /
//   position and query-stripped URLs survive. `script-sample`,
//   `original-policy`, `referrer`, user-agent and IP are never logged
//   (samples and referrers can carry page content and PII; the policy
//   is already known server-side);
// - bounded output: at most MAX_CSP_REPORTS_PER_REQUEST log lines.
//
// Nothing here stores reports durably — they go to the structured log
// (src/lib/log.ts, which redacts again) so violations are visible in
// platform logs before the Report-Only policy is promoted to enforced.

import { redactSensitivePathSegments } from "./client-errors";
import { createLogger } from "./log";
import { rateLimit } from "./ratelimit";

export const CSP_REPORT_PATH = "/api/csp-report";
export const CSP_REPORT_ENDPOINT_NAME = "csp-endpoint";
export const MAX_CSP_REPORT_BYTES = 16_384;
export const MAX_CSP_REPORTS_PER_REQUEST = 5;
export const CSP_REPORT_RATE_LIMIT = 60; // per IP per minute

// Legacy report-uri posts application/csp-report; the Reporting API
// (report-to / Reporting-Endpoints) posts application/reports+json.
// Some browsers fall back to application/json.
const ACCEPTED_CONTENT_TYPES = new Set([
  "application/csp-report",
  "application/reports+json",
  "application/json",
]);

export function isAcceptedCspContentType(value: string | null): boolean {
  if (!value) return false;
  const mediaType = value.split(";")[0].trim().toLowerCase();
  return ACCEPTED_CONTENT_TYPES.has(mediaType);
}

export type SanitisedCspReport = {
  effective_directive: string;
  disposition: "enforce" | "report" | null;
  blocked_uri: string | null;
  document_uri: string | null;
  source_file: string | null;
  status_code: number | null;
  line_number: number | null;
  column_number: number | null;
};

const MAX_URL_LENGTH = 300;
// Non-URL blocked-uri tokens browsers send verbatim.
const SAFE_URI_TOKENS = new Set([
  "inline",
  "eval",
  "self",
  "data",
  "blob",
  "about",
  "filesystem",
  "wasm-eval",
  "trusted-types-policy",
  "trusted-types-sink",
]);

/** Keep origin + path only: query/fragment/userinfo are dropped (they
 *  can carry tokens and PII), token/id-shaped path segments are
 *  redacted ("/reset/<code>" survives query-stripping otherwise),
 *  data:/blob: payloads collapse to the scheme, and anything
 *  unparseable is dropped rather than echoed. */
export function sanitiseReportUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (SAFE_URI_TOKENS.has(trimmed.toLowerCase())) return trimmed.toLowerCase();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol === "data:" || url.protocol === "blob:") return url.protocol;
  if (url.protocol !== "http:" && url.protocol !== "https:") return url.protocol;
  const clean = `${url.origin}${redactSensitivePathSegments(url.pathname)}`;
  return clean.length > MAX_URL_LENGTH ? `${clean.slice(0, MAX_URL_LENGTH)}…` : clean;
}

function sanitiseDirective(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  // Directives are lowercase hyphenated tokens; anything else (spaces,
  // punctuation, oversized) is not a directive and is not echoed.
  const first = value.trim().toLowerCase().split(/\s+/)[0] ?? "";
  return /^[a-z][a-z0-9-]{0,63}$/.test(first) ? first : "unknown";
}

function sanitiseBoundedInt(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;
}

function sanitiseOne(body: Record<string, unknown>): SanitisedCspReport {
  // Legacy report-uri uses kebab-case; Reporting API uses camelCase.
  const pick = (camel: string, kebab: string) => body[camel] ?? body[kebab];
  const disposition = pick("disposition", "disposition");
  return {
    effective_directive: sanitiseDirective(
      pick("effectiveDirective", "effective-directive") ??
        pick("violatedDirective", "violated-directive"),
    ),
    disposition:
      disposition === "enforce" || disposition === "report" ? disposition : null,
    blocked_uri: sanitiseReportUrl(pick("blockedURL", "blocked-uri")),
    document_uri: sanitiseReportUrl(pick("documentURL", "document-uri")),
    source_file: sanitiseReportUrl(pick("sourceFile", "source-file")),
    status_code: sanitiseBoundedInt(pick("statusCode", "status-code"), 100, 599),
    line_number: sanitiseBoundedInt(pick("lineNumber", "line-number"), 0, 1_000_000),
    column_number: sanitiseBoundedInt(pick("columnNumber", "column-number"), 0, 1_000_000),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Extract + sanitise reports from either wire format. Unknown shapes
 *  yield no reports (caller answers 400); extra reports beyond the cap
 *  are counted in `dropped`, never logged. */
export function sanitiseCspReports(payload: unknown): {
  reports: SanitisedCspReport[];
  dropped: number;
} {
  const bodies: Record<string, unknown>[] = [];
  if (Array.isArray(payload)) {
    // Reporting API: [{ type: "csp-violation", body: { … } }, …]
    for (const entry of payload) {
      if (isRecord(entry) && entry.type === "csp-violation" && isRecord(entry.body))
        bodies.push(entry.body);
    }
  } else if (isRecord(payload) && isRecord(payload["csp-report"])) {
    bodies.push(payload["csp-report"]);
  } else if (isRecord(payload) && isRecord(payload.body) && payload.type === "csp-violation") {
    bodies.push(payload.body);
  }
  return {
    reports: bodies.slice(0, MAX_CSP_REPORTS_PER_REQUEST).map(sanitiseOne),
    dropped: Math.max(0, bodies.length - MAX_CSP_REPORTS_PER_REQUEST),
  };
}

export type CspReportOutcome = {
  status: number;
  headers: Record<string, string>;
  /** Stable machine code for non-204 outcomes; never echoes input. */
  error?: string;
};

export type CspReportDeps = {
  /** Log sink (tests); defaults to the structured logger's console sink. */
  sink?: (line: string) => void;
  /** Rate-limit override (tests); defaults to the shared limiter. */
  checkRateLimit?: (req: Request) => { ok: boolean; retryAfterSec: number };
};

/** Read the body with a hard cap: stops and cancels as soon as the
 *  limit is exceeded instead of buffering an unbounded upload. */
async function readBodyCapped(req: Request): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_CSP_REPORT_BYTES) return null;
  if (!req.body) {
    const text = await req.text();
    return new TextEncoder().encode(text).length > MAX_CSP_REPORT_BYTES ? null : text;
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_CSP_REPORT_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/** Full request handling for POST /api/csp-report, kept in lib/ so it
 *  is unit-testable without Next.js. The route is a thin wrapper. */
export async function handleCspReport(
  req: Request,
  deps: CspReportDeps = {},
): Promise<CspReportOutcome> {
  const noStore = { "Cache-Control": "private, no-store" };
  if (req.method !== "POST")
    return { status: 405, headers: { ...noStore, Allow: "POST" }, error: "method_not_allowed" };

  const check =
    deps.checkRateLimit ??
    ((r: Request) => rateLimit(r, "csp-report", CSP_REPORT_RATE_LIMIT));
  const rl = check(req);
  if (!rl.ok)
    return {
      status: 429,
      headers: { ...noStore, "Retry-After": String(rl.retryAfterSec) },
      error: "rate_limited",
    };

  if (!isAcceptedCspContentType(req.headers.get("content-type")))
    return { status: 415, headers: noStore, error: "unsupported_media_type" };

  const text = await readBodyCapped(req);
  if (text === null) return { status: 413, headers: noStore, error: "payload_too_large" };

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { status: 400, headers: noStore, error: "invalid_report" };
  }
  const { reports, dropped } = sanitiseCspReports(payload);
  if (reports.length === 0)
    return { status: 400, headers: noStore, error: "invalid_report" };

  const logger = createLogger(deps.sink ? { sink: deps.sink } : {});
  for (const report of reports)
    logger.warn("csp.violation", { ...report, reports_dropped: dropped });
  // 204: browsers ignore the body; echoing nothing leaks nothing.
  return { status: 204, headers: noStore };
}
