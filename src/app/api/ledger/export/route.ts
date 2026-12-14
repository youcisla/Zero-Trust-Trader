import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { decisionsToCsv, getLedgerStore, isLedgerAuthorized, readWindowMeta } from "@/lib/ledger";
import { createBackup } from "@/lib/ledger-backup";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Full raw export (the ephemeral safety net + future Postgres backfill
// path). Requires a connected session or CRON_SECRET bearer — raw rows
// contain no account data, but there is no need for a public scrape
// surface. GET /api/ledger/export?format=json|csv|backup
// format=backup emits the versioned, checksummed backup envelope
// (src/lib/ledger-backup.ts, REL-06); a truncated/corrupt source read
// is labelled in its completeness flags and validateBackup() will
// reject it as restorable. An invalid (e.g. legacy) row makes
// createBackup refuse with a clear 422 for format=backup only —
// format=json and format=csv are separate branches below and still
// return the raw rows, so no export is lost. Restore is the
// separate owner-gated POST /api/ledger/restore (dry-run default).
export async function GET(req: Request) {
  const rl = rateLimit(req, "ledger-export", 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: `Too many requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const jar = await cookies();
  if (!isLedgerAuthorized(req, assembleSessionCookie(jar.getAll()))) {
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
    if (format === "backup") {
      const health = store.health();
      let envelope;
      try {
        envelope = createBackup({
          decisions,
          outcomes,
          completeness: {
            truncated: readWindow.decisions.truncated || readWindow.outcomes.truncated,
            corrupt_rows: readWindow.decisions.corrupt + readWindow.outcomes.corrupt,
            duplicate_rows: readWindow.decisions.duplicates + readWindow.outcomes.duplicates,
            dropped_rows: health.dropped_decisions + health.dropped_outcomes,
          },
        });
      } catch (e) {
        // createBackup refuses rather than minting a silently
        // unrestorable envelope (invalid legacy row, over-cap).
        // Only this format fails: the raw rows remain available via
        // format=json / format=csv. The detail is our own validation
        // message (field names / row ids), never a provider error.
        return NextResponse.json(
          {
            error: "backup_export_refused",
            message:
              "Backup envelope refused: a ledger row does not pass backup validation, so no checksummed backup was minted. Raw rows are still available via ?format=json or ?format=csv.",
            detail: e instanceof Error ? e.message : "createBackup refused",
          },
          { status: 422, headers: NO_STORE },
        );
      }
      return NextResponse.json(envelope, {
        headers: {
          ...NO_STORE,
          "Content-Disposition": 'attachment; filename="ztt-ledger-backup.json"',
          "X-Ledger-Backup-Schema-Version": String(envelope.schema_version),
          "X-Ledger-Backup-Sha256": envelope.checksum.value,
          "X-Ledger-Truncated": String(envelope.completeness.truncated),
        },
      });
    }
    if (format !== "json") {
      return NextResponse.json(
        { error: "bad_format", message: "format must be json, csv or backup" },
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
