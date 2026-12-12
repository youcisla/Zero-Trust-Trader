import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { state, logActivity } from "@/lib/state";
import { readSession } from "@/lib/crypto";
import { NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      risk: state.risk,
      note: "Kill-switch disables paper trading and vetoes BUY decisions. Max position applies to paper trades and decisions; live orders are not implemented. Changing risk settings requires a connected eToro session.",
    },
    { headers: NO_STORE },
  );
}

export async function POST(req: Request) {
  // Mutations require a connected (valid, unexpired) eToro session —
  // anonymous visitors must not flip the kill-switch or raise limits.
  const jar = await cookies();
  if (!readSession(jar.get("ztt_etoro")?.value)) {
    return NextResponse.json(
      {
        error: "not_connected",
        message: "Sign in with eToro at /login to change risk settings.",
      },
      { status: 401, headers: NO_STORE },
    );
  }
  let body: {
    kill_switch?: boolean;
    reason?: string;
    daily_loss_limit_pct?: number;
    max_position_eur?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: NO_STORE });
  }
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
  return NextResponse.json({ risk: state.risk }, { headers: NO_STORE });
}
