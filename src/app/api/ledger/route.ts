import { NextResponse } from "next/server";
import { evidenceSummary, getLedgerStore, ledgerConfigBooleans, readWindowMeta } from "@/lib/ledger";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Public summary read: counts + evidence only, no account data, no raw
// rows (raw export requires a session or CRON_SECRET — see ./export).
export async function GET(req: Request) {
  const rl = rateLimit(req, "ledger", 60);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: `Too many requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const store = getLedgerStore();
  try {
    const [decRead, outRead] = await Promise.all([
      store.listDecisionsDetailed ? store.listDecisionsDetailed(5001) : store.listDecisions(5001).then((rows) => ({ rows, scanned: rows.length, corrupt: 0, duplicates: 0 })),
      store.listOutcomesDetailed ? store.listOutcomesDetailed(20001) : store.listOutcomes(20001).then((rows) => ({ rows, scanned: rows.length, corrupt: 0, duplicates: 0 })),
    ]);
    const decisions = decRead.rows.slice(0, 5000);
    const outcomes = outRead.rows.slice(-20000); // oldest-first: keep newest
    const readWindow = { decisions: readWindowMeta(decRead, 5000), outcomes: readWindowMeta(outRead, 20000) };
    return NextResponse.json(
      {
        store: store.health(),
        // Booleans only — never a URL, token, or secret value. Lets the
        // owner verify Vercel provisioning landed (durable true, and
        // which env pair matched) without exposing anything.
        configured: ledgerConfigBooleans(),
        evidence: evidenceSummary(decisions, outcomes),
        read_window: readWindow,
        note: "paper trading measurement ledger. Every decision incl. NO_TRADE is recorded; no order is placed from it. Fees in cost estimates are unverified.",
        as_of: new Date().toISOString(),
      },
      { headers: NO_STORE },
    );
  } catch {
    return NextResponse.json(
      { error: "ledger_read_failed", message: "Ledger could not be read. Raw provider errors are not exposed; check server logs.", store: store.health(), configured: ledgerConfigBooleans() },
      { status: 502, headers: NO_STORE },
    );
  }
}
