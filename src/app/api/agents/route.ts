import { NextResponse } from "next/server";
import { AGENT_LIST } from "@/lib/agents";
import { RESEARCH } from "@/lib/research";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    agents: AGENT_LIST.map((a) => ({ id: a.id, job: a.job, may_not: a.mayNot })),
    orchestrator:
      "Agents run in order (news, fundamentals, scout, skeptic, chief, risk, jury); one veto = NO_TRADE. Every step is logged to /api/activity.",
    evolution_rule:
      "A challenger replaces the champion only after a new pre-registered out-of-sample paper trial of >=50 signals. Re-tuning on the same data is forbidden.",
    numerical_computation:
      "All numerical computation is done by TypeScript tools (src/lib/), never by the LLM — the FinAgent pattern. The LLM only reads evidence and votes.",
    research: RESEARCH.wang,
  });
}
