import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { logActivity } from "@/lib/state";
import { loadRiskState, saveRiskState, validateRiskUpdate } from "@/lib/risk-store";
import { originAllowed, requireOperator, SINGLE_OPERATOR_NOTE } from "@/lib/guards";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET() {
  const load = await loadRiskState();
  return NextResponse.json(
    {
      risk: load.risk,
      revision: load.revision,
      durability: load.durability,
      buy_allowed_on_risk_state: load.buyAllowed && !load.risk.killSwitch,
      note: `Kill-switch disables paper trading and vetoes BUY decisions. Max position applies to paper trades and decisions; live orders are not implemented. Changing risk settings requires the operator session. ${load.note}`,
    },
    { headers: NO_STORE },
  );
}

export async function POST(req: Request) {
  const rl = rateLimit(req, "risk", 30);
  if (!rl.ok)
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } });
  if (!originAllowed(req))
    return NextResponse.json({ error: "bad_origin", message: "Cross-origin mutations are rejected." }, { status: 403, headers: NO_STORE });
  const jar = await cookies();
  const op = requireOperator(assembleSessionCookie(jar.getAll()));
  if (!op.ok)
    return NextResponse.json({ error: op.error, message: op.message }, { status: op.status, headers: NO_STORE });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: NO_STORE });
  }
  // Strict validation (RISK-04): NaN / out-of-range / unknown fields
  // are a 400, never a silent 200 that changed nothing.
  const checked = validateRiskUpdate(body);
  if (!checked.ok)
    return NextResponse.json({ error: "bad_risk_update", message: checked.error }, { status: 400, headers: NO_STORE });
  const load = await loadRiskState();
  if (load.durability === "unavailable")
    return NextResponse.json(
      { error: "risk_state_unavailable", message: "Durable risk store unreachable — refusing to change safety settings blind (fail closed)." },
      { status: 503, headers: NO_STORE },
    );
  if (load.revision) {
    if (!op.ownerConfigured)
      return NextResponse.json({ error: "owner_required" }, { status: 403, headers: NO_STORE });
    // Never let an old confirmation release a newly engaged stop.
    if (checked.patch.killSwitch !== true && req.headers.get("x-risk-revision") !== load.revision)
      return NextResponse.json({ error: "stale_risk", message: "Refresh risk settings and confirm again." },
        { status: 409, headers: NO_STORE });
  }
  const next = { ...load.risk, ...checked.patch };
  const saved = await saveRiskState(next, process.env, fetch, load.revision);
  if (!saved.ok)
    return NextResponse.json(
      { error: "risk_state_write_failed", message: "Risk settings could not be stored durably; refresh and verify the current settings." },
      { status: 503, headers: NO_STORE },
    );
  if ("killSwitch" in checked.patch)
    logActivity(
      "risk",
      `Kill-switch ${next.killSwitch ? "ON — trading disabled" : "OFF — trading re-enabled"}`,
      { reason: next.killSwitchReason, durability: saved.durability },
    );
  else logActivity("risk", "Risk limits updated", { durability: saved.durability });
  return NextResponse.json(
    {
      risk: next,
      durability: saved.durability,
      note: saved.durability === "durable"
        ? "Stored durably; survives cold starts."
        : `Stored in per-instance memory only — resets on cold start. ${op.ownerConfigured ? "" : SINGLE_OPERATOR_NOTE}`,
    },
    { headers: NO_STORE },
  );
}
