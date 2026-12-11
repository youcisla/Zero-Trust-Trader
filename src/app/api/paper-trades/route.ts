import { NextResponse } from "next/server";
import { state, logActivity } from "@/lib/state";
import { validTicker } from "@/lib/utils";
import type { PaperTrade } from "@/lib/types";
import { randomBytes } from "node:crypto";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    mode: "paper-only",
    note: "No real money. On Vercel the in-memory list resets between deployments — the activity log is the durable record.",
    trades: state.paperTrades,
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    ticker?: string;
    side?: string;
    amount_eur?: number;
    price?: number;
    stop_pct?: number;
    target_pct?: number;
    note?: string;
    confirm_understand?: boolean;
  };
  if (state.risk.killSwitch) {
    return NextResponse.json(
      {
        error: "kill_switch_on",
        message: `Trading is disabled by the kill-switch: ${state.risk.killSwitchReason || "manual stop"}. Turn it off in Risk before trading.`,
      },
      { status: 403 },
    );
  }
  const ticker = String(body.ticker ?? "").trim().toUpperCase();
  const side = String(body.side ?? "buy").toLowerCase();
  const amount = Number(body.amount_eur ?? 0);
  if (!validTicker(ticker)) return NextResponse.json({ error: "bad_ticker" }, { status: 400 });
  if (side !== "buy" && side !== "sell")
    return NextResponse.json({ error: "bad_side", message: "side must be buy or sell" }, { status: 400 });
  if (!(amount > 0) || amount > state.risk.maxPositionEur)
    return NextResponse.json(
      { error: "bad_amount", message: `Paper amount must be between €0 and €${state.risk.maxPositionEur.toFixed(0)} (max position size).` },
      { status: 400 },
    );
  if (!body.confirm_understand)
    return NextResponse.json(
      { error: "confirm_required", message: "Tick 'I understand I can lose money' first." },
      { status: 400 },
    );
  const estCost = Math.round(amount * 0.01 * 100) / 100;
  const trade: PaperTrade = {
    id: `paper-${String(state.paperTrades.length + 1).padStart(4, "0")}-${randomBytes(3).toString("hex")}`,
    ts: new Date().toISOString(),
    mode: "paper",
    ticker,
    side: side as "buy" | "sell",
    amountEur: Math.round(amount * 100) / 100,
    price: body.price ?? null,
    stopPct: body.stop_pct ?? null,
    targetPct: body.target_pct ?? null,
    estimatedRoundTripCostEur: estCost,
    note: body.note ?? "",
  };
  state.paperTrades.push(trade);
  logActivity("paper_trade", `PAPER ${side.toUpperCase()} ${ticker} €${amount.toFixed(2)} (est. cost €${estCost.toFixed(2)})`, trade);
  return NextResponse.json({
    status: "recorded",
    trade,
    message: "Paper trade recorded. No real money moved, no order was sent to any broker.",
  });
}
