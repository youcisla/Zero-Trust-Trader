import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { decisionsToCsv, getLedgerStore, isLedgerAuthorized, readWindowMeta } from "@/lib/ledger";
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
    const [decRead, outRead] = await Promise.all([
      store.listDecisionsDetailed ? store.listDecisionsDetailed(5001) : store.listDecisions(5001).then((rows) => ({ rows, scanned: rows.length, corrupt: 0, duplicates: 0 })),
      store.listOutcomesDetailed ? store.listOutcomesDetailed(20001) : store.listOutcomes(20001).then((rows) => ({ rows, scanned: rows.length, corrupt: 0, duplicates: 0 })),
    ]);
    const decisions = decRead.rows.slice(0, 5000);
    const outcomes = outRead.rows.slice(-20000); // oldest-first: keep newest
    const readWindow = { decisions: readWindowMeta(decRead, 5000), outcomes: readWindowMeta(outRead, 20000) };
    if (format === "csv") {
      return new NextResponse(decisionsToCsv(decisions), {
        headers: {
          ...NO_STORE,
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="ztt-ledger-decisions.csv"',
          "X-Ledger-Truncated": String(readWindow.decisions.truncated || store.health().dropped_decisions > 0),
          "X-Ledger-Corrupt-Rows": String(readWindow.decisions.corrupt),
          "X-Ledger-Duplicate-Rows": String(readWindow.decisions.duplicates),
          "X-Ledger-Scanned-Rows": String(readWindow.decisions.scanned),
          "X-Ledger-Dropped-Rows": String(store.health().dropped_decisions),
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
        read_window: readWindow,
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
  } catch {
    return NextResponse.json(
      { error: "ledger_read_failed", message: "Ledger could not be read. Raw provider errors are not exposed; check server logs." },
      { status: 502, headers: NO_STORE },
    );
  }
}
