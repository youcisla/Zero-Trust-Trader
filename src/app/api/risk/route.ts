import { NextResponse } from "next/server";
import { state, logActivity } from "@/lib/state";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    risk: state.risk,
    note: "Kill-switch disables paper trading too. Daily loss limit and max position apply to paper trades; live orders are not implemented.",
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    kill_switch?: boolean;
    reason?: string;
    daily_loss_limit_pct?: number;
    max_position_eur?: number;
  };
  if ("kill_switch" in body) {
    state.risk.killSwitch = Boolean(body.kill_switch);
    state.risk.killSwitchReason = state.risk.killSwitch ? String(body.reason ?? "").slice(0, 200) : "";
    logActivity(
      "risk",
      `Kill-switch ${state.risk.killSwitch ? "ON — trading disabled" : "OFF — trading re-enabled"}`,
      { reason: state.risk.killSwitchReason },
    );
  }
  if (typeof body.daily_loss_limit_pct === "number" && body.daily_loss_limit_pct >= 0.5 && body.daily_loss_limit_pct <= 20) {
    state.risk.dailyLossLimitPct = body.daily_loss_limit_pct;
  }
  if (typeof body.max_position_eur === "number" && body.max_position_eur >= 1 && body.max_position_eur <= 500) {
    state.risk.maxPositionEur = body.max_position_eur;
  }
  return NextResponse.json({ risk: state.risk });
}
