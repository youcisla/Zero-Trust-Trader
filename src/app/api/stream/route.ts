// SSE removed (Round 2): holding a serverless instance ~50s per tab,
// reconnecting forever, burned Hobby GB-hours for data the UI already
// polls, and per-instance memory could disagree with the mutating
// instance. Poll /api/status + /api/activity instead; the "Live" badge
// reflects poll freshness. Returns 410 with a one-shot snapshot so any
// stale client fails visibly instead of reconnect-looping.
// SEC-08 (P1-2): the snapshot's activity/kill-switch fields are
// operator data, gated exactly like /api/activity — anonymous callers
// get a timestamp and an explanation only.

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { state } from "@/lib/state";
import { readSession } from "@/lib/crypto";
import { gatedStreamSnapshot } from "@/lib/guards";
import { NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET() {
  const jar = await cookies();
  const session = readSession(jar.get("ztt_etoro")?.value);
  return NextResponse.json(
    {
      error: "stream_removed",
      message:
        "The SSE stream was removed to stop serverless quota burn. Poll /api/status and /api/activity instead.",
      snapshot: gatedStreamSnapshot(Boolean(session), {
        ts: new Date().toISOString(),
        killSwitch: state.risk.killSwitch,
        paperTrades: state.paperTrades.length,
        activity: state.activity.slice(-5).reverse(),
      }),
    },
    { status: 410, headers: NO_STORE },
  );
}
