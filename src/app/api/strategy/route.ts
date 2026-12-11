import { NextResponse } from "next/server";
import { rankedStrategies, getStrategy } from "@/lib/strategies";
import { state, selectedStrategyId, logActivity } from "@/lib/state";

export const dynamic = "force-dynamic";

export async function GET() {
  const sid = selectedStrategyId();
  return NextResponse.json({
    selected_id: sid,
    strategy: getStrategy(sid),
    all: rankedStrategies(),
    note: "Auto runs Demo/paper only. Choosing a strategy never enables live trading.",
  });
}

export async function POST(req: Request) {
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
    logActivity("strategy", `Strategy selected: ${s.name} (score ${s.total}/100) — Demo/paper only`);
    return NextResponse.json({ selected_id: sid, strategy: s });
  } catch (e) {
    return NextResponse.json({ error: "strategy_unavailable", message: String(e) }, { status: 502 });
  }
}
