import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { decisionsToCsv, getLedgerStore, isLedgerAuthorized } from "@/lib/ledger";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Full raw export (the ephemeral safety net + future Postgres backfill
// path). Requires a connected session or CRON_SECRET bearer — raw rows
// contain no account data, but there is no need for a public scrape
// surface. GET /api/ledger/export?format=json|csv
export async function GET(req: Request) {
  const rl = rateLimit(req, "ledger-export", 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: `Too many requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const jar = await cookies();
  if (!isLedgerAuthorized(req, jar.get("ztt_etoro")?.value)) {
    return NextResponse.json(
      {
        error: "unauthorized",
        message: "Sign in (eToro session) or present the cron secret to export the ledger.",
      },
      { status: 401, headers: NO_STORE },
    );
  }
  const format = new URL(req.url).searchParams.get("format") ?? "json";
  const store = getLedgerStore();
  try {
    const [decisions, outcomes] = await Promise.all([
      store.listDecisions(),
      store.listOutcomes(),
    ]);
    if (format === "csv") {
      return new NextResponse(decisionsToCsv(decisions), {
        headers: {
          ...NO_STORE,
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="ztt-ledger-decisions.csv"',
        },
      });
    }
    if (format !== "json") {
      return NextResponse.json(
        { error: "bad_format", message: "format must be json or csv" },
        { status: 400, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      {
        exported_at: new Date().toISOString(),
        store: store.health(),
        decisions,
        outcomes,
      },
      {
        headers: {
          ...NO_STORE,
          "Content-Disposition": 'attachment; filename="ztt-ledger.json"',
        },
      },
    );
  } catch (e) {
    return NextResponse.json(
      { error: "ledger_read_failed", message: `Ledger could not be read: ${e instanceof Error ? e.message : String(e)}` },
      { status: 502, headers: NO_STORE },
    );
  }
}
