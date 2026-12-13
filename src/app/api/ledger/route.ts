import { NextResponse } from "next/server";
import { evidenceSummary, getLedgerStore, ledgerConfigBooleans } from "@/lib/ledger";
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
    const [decisions, outcomes] = await Promise.all([
      store.listDecisions(),
      store.listOutcomes(),
    ]);
    return NextResponse.json(
      {
        store: store.health(),
        // Booleans only — never a URL, token, or secret value. Lets the
        // owner verify Vercel provisioning landed (durable true, and
        // which env pair matched) without exposing anything.
        configured: ledgerConfigBooleans(),
        evidence: evidenceSummary(decisions, outcomes),
        note: "paper trading measurement ledger. Every decision incl. NO_TRADE is recorded; no order is placed from it. Fees in cost estimates are unverified.",
        as_of: new Date().toISOString(),
      },
      { headers: NO_STORE },
    );
  } catch (e) {
    return NextResponse.json(
      { error: "ledger_read_failed", message: `Ledger could not be read: ${e instanceof Error ? e.message : String(e)}`, store: store.health(), configured: ledgerConfigBooleans() },
      { status: 502, headers: NO_STORE },
    );
  }
}
