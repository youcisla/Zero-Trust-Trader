import { NextResponse } from "next/server";
import { AGENT_LIST } from "@/lib/agents";
import { RESEARCH } from "@/lib/research";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    agents: AGENT_LIST.map((a) => ({ id: a.id, job: a.job, may_not: a.mayNot })),
    orchestrator:
      "Agents run in order (news, fundamentals, scout, skeptic, chief, risk, jury) inside /api/decision; the Risk veto is a real gate — kill-switch ON or amount over max position means NO_TRADE. The trace is returned with the decision; the verdict is logged to /api/activity. AI votes only run when the deterministic gates pass.",
    evolution_rule:
      "A challenger replaces the champion only after a new pre-registered out-of-sample paper trial of >=50 signals. Re-tuning on the same data is forbidden.",
    numerical_computation:
      "All numerical computation is done by TypeScript tools (src/lib/), never by the LLM — the FinAgent pattern. The LLM only reads evidence and votes.",
    research: RESEARCH.wang,
  });
}
