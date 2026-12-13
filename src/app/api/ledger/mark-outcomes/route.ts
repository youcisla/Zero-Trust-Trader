import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getLedgerStore, hasCronAuth, markOutcomes } from "@/lib/ledger";
import { originAllowed, requireOperator } from "@/lib/guards";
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
async function runMarking(req: Request, viaCron: boolean) {
  const rl = rateLimit(req, "ledger-mark", 10);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: `Too many requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  if (!viaCron) {
    if (!originAllowed(req))
      return NextResponse.json({ error: "bad_origin" }, { status: 403, headers: NO_STORE });
    const jar = await cookies();
    const op = requireOperator(jar.get("ztt_etoro")?.value);
    if (!op.ok)
      return NextResponse.json({ error: op.error, message: op.message }, { status: op.status, headers: NO_STORE });
  }
  const store = getLedgerStore();
  // Deadline budget inside maxDuration=60: partial progress is
  // reported, never a platform kill mid-write (AUTO-03).
  const result = await markOutcomes({ store, deadlineMs: 45_000 });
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

/** Vercel Cron invokes GET with Authorization: Bearer CRON_SECRET. */
export async function GET(req: Request) {
  if (!hasCronAuth(req))
    return NextResponse.json(
      { error: "unauthorized_cron", message: "Cron marking requires CRON_SECRET." },
      { status: 401, headers: NO_STORE },
    );
  return runMarking(req, true);
}

export async function POST(req: Request) {
  if (hasCronAuth(req)) return runMarking(req, true);
  return runMarking(req, false);
}
