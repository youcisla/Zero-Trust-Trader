import { NextResponse } from "next/server";
import { handleCspReport } from "@/lib/csp-report";

// SEC-11: sink for CSP Report-Only violations (report-uri/report-to in
// next.config.ts). All guards/sanitisation live in src/lib/csp-report.ts;
// this wrapper only maps the outcome onto a response. Unauthenticated
// by necessity (browsers send reports without credentials), so the
// handler rate-limits, size-caps and allowlist-sanitises before logging.
export const dynamic = "force-dynamic";

async function respond(req: Request) {
  const outcome = await handleCspReport(req);
  if (outcome.status === 204)
    return new NextResponse(null, { status: 204, headers: outcome.headers });
  return NextResponse.json(
    { error: outcome.error ?? "invalid_report" },
    { status: outcome.status, headers: outcome.headers },
  );
}

export const POST = respond;
// Explicit non-POST handlers so the method guard (405 + Allow) is the
// handler's, tested in scripts/security-sprint4.test.ts, not implicit.
export const GET = respond;
export const PUT = respond;
export const PATCH = respond;
export const DELETE = respond;
