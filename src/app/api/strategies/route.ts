import { NextResponse } from "next/server";
import { rankedStrategies, defaultStrategy } from "@/lib/strategies";
import { RESEARCH } from "@/lib/research";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    strategies: rankedStrategies(),
    default_id: defaultStrategy().id,
    research: RESEARCH.wang,
    note: "Scores are judgements of the published evidence as of 2026-12-11, not a measurement of this repo and not a promise of future profit. See docs/strategies.md.",
  });
}
