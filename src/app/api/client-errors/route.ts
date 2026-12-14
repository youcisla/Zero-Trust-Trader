import { NextResponse } from "next/server";
import {
  isAcceptedClientErrorContentType,
  parseClientErrorReport,
  readClientErrorBodyCapped,
} from "@/lib/client-errors";
import {
  correlationIdFromHeaders,
  correlationResponseHeaders,
  createLogger,
} from "@/lib/log";
import { NO_STORE, rateLimit } from "@/lib/ratelimit";

// OBS-05: receive bounded, sanitised client-error reports from the
// error boundaries and emit one structured log line each. This is an
// unauthenticated, write-only sink by necessity (errors happen signed
// out too), so it is defensive: JSON content-type only, strict size
// cap enforced on the actual byte stream before parsing, per-IP
// rate cap, allowlisted fields re-sanitised server-side, nothing
// stored, nothing echoed back beyond a correlation id. The rate limit
// is per-instance memory (see lib/ratelimit) — an abuse brake, not a
// security boundary. No account data is accepted or logged.
export const dynamic = "force-dynamic";

const MAX_REPORTS_PER_MINUTE = 10;

export async function POST(req: Request) {
  const correlationId = correlationIdFromHeaders(req.headers);
  const headers = correlationResponseHeaders(correlationId, { ...NO_STORE });
  const reject = (status: number, code: string, extra: Record<string, string> = {}) =>
    NextResponse.json({ ok: false, code }, { status, headers: { ...headers, ...extra } });

  const limit = rateLimit(req, "client-errors", MAX_REPORTS_PER_MINUTE, 60_000);
  if (!limit.ok)
    return reject(429, "rate_limited", { "Retry-After": String(limit.retryAfterSec) });

  if (!isAcceptedClientErrorContentType(req.headers.get("content-type")))
    return reject(415, "unsupported_media_type");

  // Actual streamed bytes, capped before parsing: a chunked upload or
  // a lying content-length cannot buffer an unbounded body first.
  let text: string | null;
  try {
    text = await readClientErrorBodyCapped(req);
  } catch {
    return reject(400, "invalid_report");
  }
  if (text === null) return reject(413, "report_too_large");

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return reject(400, "invalid_report");
  }
  const report = parseClientErrorReport(body);
  if (!report) return reject(400, "invalid_report");

  // Structured log (lib/log redacts again as a second line of defence).
  createLogger({ correlationId }).error("client_error.reported", {
    kind: report.kind,
    boundary: report.boundary,
    error_name: report.name,
    error_message: report.message,
    digest: report.digest,
    path: report.path,
  });
  return NextResponse.json({ ok: true }, { status: 202, headers });
}
