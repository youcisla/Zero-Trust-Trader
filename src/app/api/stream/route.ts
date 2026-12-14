// SSE removed (Round 2): holding a serverless instance ~50s per tab,
// reconnecting forever, burned Hobby GB-hours for data the UI already
// polls, and per-instance memory could disagree with the mutating
// instance. Poll /api/status + /api/activity instead; the "Live" badge
// reflects poll freshness. Returns 410 with a one-shot snapshot so any
// stale client fails visibly instead of reconnect-looping.
// SEC-08 (P1-2): the snapshot's activity/kill-switch fields are
// operator data, gated owner-aware via requireOperator (when
// OWNER_ETORO_SUB is set, a non-owner session is treated like an
// anonymous caller) — everyone else gets a timestamp only.

import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { state } from "@/lib/state";
import { gatedStreamSnapshot, requireOperator } from "@/lib/guards";
import { NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET() {
  const jar = await cookies();
  const isOperator = requireOperator(assembleSessionCookie(jar.getAll())).ok;
  return NextResponse.json(
    {
      error: "stream_removed",
      message:
        "The SSE stream was removed to stop serverless quota burn. Poll /api/status and /api/activity instead.",
      snapshot: gatedStreamSnapshot(isOperator, {
        ts: new Date().toISOString(),
        killSwitch: state.risk.killSwitch,
        paperTrades: state.paperTrades.length,
        activity: state.activity.slice(-5).reverse(),
      }),
    },
    { status: 410, headers: NO_STORE },
  );
}
