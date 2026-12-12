import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getLedgerStore, isLedgerAuthorized, markOutcomes } from "@/lib/ledger";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Outcome marking run (1/5/21/63 bar-days vs benchmark; one stated
// price basis: adjclose-to-adjclose from the entry day, not a fill;
// ACWI benchmark leg always converted USD->EUR; idempotent, honest
// nulls/skips). Write operation:
// requires a connected session or CRON_SECRET bearer. Bounded to 40
// symbols per run. No new cron is assumed; call this from the existing
// daily job or manually from the Evidence panel when signed in.
export async function POST(req: Request) {
  const rl = rateLimit(req, "ledger-mark", 10);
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
        message: "Sign in (eToro session) or present the cron secret to mark outcomes.",
      },
      { status: 401, headers: NO_STORE },
    );
  }
  const store = getLedgerStore();
  const result = await markOutcomes({ store });
  return NextResponse.json(
    {
      ...result,
      store: store.health(),
      note: "Outcomes are paper measurements vs benchmark (adjusted-close to adjusted-close, benchmark in EUR), net of estimated costs. Not-yet-due horizons are skipped, never invented.",
      as_of: new Date().toISOString(),
    },
    { headers: NO_STORE },
  );
}
