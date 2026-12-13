import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { rankedStrategies, getStrategy } from "@/lib/strategies";
import { state, selectedStrategyId, logActivity } from "@/lib/state";
import { readSession } from "@/lib/crypto";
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
  // Mutations require a connected (valid, unexpired) eToro session.
  const jar = await cookies();
  if (!readSession(jar.get("ztt_etoro")?.value)) {
    return NextResponse.json(
      {
        error: "not_connected",
        message: "Sign in with eToro at /login to change the selected strategy.",
      },
      { status: 401, headers: NO_STORE },
    );
  }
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
  } catch (e) {
    return NextResponse.json({ error: "strategy_unavailable", message: String(e) }, { status: 502 });
  }
}
