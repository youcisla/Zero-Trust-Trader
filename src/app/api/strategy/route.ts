import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { rankedStrategies, getStrategy } from "@/lib/strategies";
import { state, selectedStrategyId, logActivity } from "@/lib/state";
import { originAllowed, requireOperator } from "@/lib/guards";
import { NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET() {
  const sid = selectedStrategyId();
  return NextResponse.json({
    selected_id: sid,
    strategy: getStrategy(sid),
    all: rankedStrategies(),
    note: "Auto runs Paper trading, no real orders. Choosing a strategy never enables live trading.",
  });
}

export async function POST(req: Request) {
  if (!originAllowed(req))
    return NextResponse.json({ error: "bad_origin" }, { status: 403, headers: NO_STORE });
  const jar = await cookies();
  const op = requireOperator(assembleSessionCookie(jar.getAll()));
  if (!op.ok)
    return NextResponse.json({ error: op.error, message: op.message }, { status: op.status, headers: NO_STORE });
  try {
    const body = (await req.json()) as { id?: string };
    const sid = String(body.id ?? "").trim();
    const s = getStrategy(sid);
    if (!s) {
      return NextResponse.json(
        { error: "unknown_strategy", message: "Unknown strategy id. See GET /api/strategies." },
        { status: 400 },
      );
    }
    state.selectedStrategyId = sid;
    logActivity("strategy", `Strategy selected: ${s.name} (score ${s.total}/100) — Paper trading, no real orders`);
    return NextResponse.json({ selected_id: sid, strategy: s }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "strategy_unavailable", message: "strategy change failed" }, { status: 502 });
  }
}
