import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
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
// requires a connected session or CRON_SECRET bearer. Oldest pending
// first, bounded to 40 productive symbols per run — productive means
// a symbol actually resolved a horizon, so dead/no-data/not-due/
// transiently-blocked symbols do not consume the slice (attempts
// hard-capped). Transient benchmark/FX/adjclose gaps defer without
// appending, so a later run can still mark them; corrupt decision
// rows are contained per decision. The response always reports
// pending/deferred/remaining counts, per-reason unmarkable counts,
// dead-letter candidates and read-window truncation — nothing is
// silently skipped (AUTO-06/EXE-04). No new cron is assumed; call
// this from the existing daily job or manually from the Evidence
// panel when signed in.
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
    const op = requireOperator(assembleSessionCookie(jar.getAll()));
    if (!op.ok)
      return NextResponse.json({ error: op.error, message: op.message }, { status: op.status, headers: NO_STORE });
  }
  const store = getLedgerStore();
  // Deadline budget inside maxDuration=60: partial progress is
  // reported, never a platform kill mid-write (AUTO-03).
  let result;
  try {
    result = await markOutcomes({ store, deadlineMs: 45_000 });
  } catch {
    // Unexpected failure (e.g. store read). Partial progress is
    // possible if the failure landed after some appends, so the
    // message must not claim nothing was marked (P1-3): appended
    // outcomes stay marked, marking is idempotent, and a retry
    // reports exactly what remains. No error detail is echoed (it
    // may carry provider internals).
    return NextResponse.json(
      {
        error: "marking_failed",
        message: "Outcome marking failed before completion; any outcomes already appended in this run stay marked. Re-running is idempotent and will report the remaining pending work. Retry the run.",
        store: store.health(),
        as_of: new Date().toISOString(),
      },
      { status: 502, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      ...result,
      store: store.health(),
      note: "Outcomes are paper measurements vs benchmark (adjusted-close to adjusted-close, benchmark in EUR), net of estimated costs. Not-yet-due horizons are skipped, never invented; transient benchmark/FX/adjclose gaps are deferred without appending so a later run can mark them. pending_*/symbols_deferred/remaining_pending/unmarkable/dead_letter_* report exactly what was not marked and why; read_window flags a ledger larger than the marking read hard cap, in which case pending counts are lower bounds.",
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
