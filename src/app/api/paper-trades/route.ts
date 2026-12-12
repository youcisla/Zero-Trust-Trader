import { NextResponse } from "next/server";
import { state, logActivity } from "@/lib/state";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";
import { validTicker } from "@/lib/utils";
import type { PaperTrade } from "@/lib/types";
import { randomBytes } from "node:crypto";

export const dynamic = "force-dynamic";

const MAX_PAPER_TRADES = 500;
const MAX_NOTE_CHARS = 200;

export async function GET() {
  return NextResponse.json(
    {
      mode: "paper-only",
      note: "No real money. On Vercel the in-memory list resets between deployments/cold starts; it is not a durable ledger.",
      trades: state.paperTrades,
    },
    { headers: NO_STORE },
  );
}

const optNum = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;

export async function POST(req: Request) {
  const rl = rateLimit(req, "paper-trades", 30);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: `Too many paper-trade requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  let body: {
    ticker?: string;
    side?: string;
    amount_eur?: number;
    price?: number;
    stop_pct?: number;
    target_pct?: number;
    note?: string;
    confirm_understand?: boolean;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: NO_STORE });
  }
  if (state.risk.killSwitch) {
    return NextResponse.json(
      {
        error: "kill_switch_on",
        message: `Trading is disabled by the kill-switch: ${state.risk.killSwitchReason || "manual stop"}. Turn it off in Risk before trading.`,
      },
      { status: 403, headers: NO_STORE },
    );
  }
  if (state.paperTrades.length >= MAX_PAPER_TRADES) {
    return NextResponse.json(
      {
        error: "paper_ledger_full",
        message: `In-memory paper ledger is capped at ${MAX_PAPER_TRADES} trades per instance. It resets on redeploy/cold start.`,
      },
      { status: 429, headers: NO_STORE },
    );
  }
  const ticker = String(body.ticker ?? "").trim().toUpperCase();
  const side = String(body.side ?? "buy").toLowerCase();
  const amount = Number(body.amount_eur ?? 0);
  if (!validTicker(ticker)) return NextResponse.json({ error: "bad_ticker" }, { status: 400, headers: NO_STORE });
  if (side !== "buy" && side !== "sell")
    return NextResponse.json({ error: "bad_side", message: "side must be buy or sell" }, { status: 400, headers: NO_STORE });
  if (!Number.isFinite(amount) || !(amount > 0) || amount > state.risk.maxPositionEur)
    return NextResponse.json(
      { error: "bad_amount", message: `Paper amount must be between €0 and €${state.risk.maxPositionEur.toFixed(0)} (max position size).` },
      { status: 400, headers: NO_STORE },
    );
  if (!body.confirm_understand)
    return NextResponse.json(
      { error: "confirm_required", message: "Tick 'I understand I can lose money' first." },
      { status: 400, headers: NO_STORE },
    );
  const estCost = Math.round(amount * 0.01 * 100) / 100;
  const trade: PaperTrade = {
    id: `paper-${String(state.paperTrades.length + 1).padStart(4, "0")}-${randomBytes(3).toString("hex")}`,
    ts: new Date().toISOString(),
    mode: "paper",
    ticker,
    side: side as "buy" | "sell",
    amountEur: Math.round(amount * 100) / 100,
    price: optNum(body.price, 0, 1e9),
    stopPct: optNum(body.stop_pct, 0, 100),
    targetPct: optNum(body.target_pct, 0, 1000),
    estimatedRoundTripCostEur: estCost,
    note: String(body.note ?? "").slice(0, MAX_NOTE_CHARS),
  };
  state.paperTrades.push(trade);
  logActivity("paper_trade", `PAPER ${side.toUpperCase()} ${ticker} €${amount.toFixed(2)} (est. cost €${estCost.toFixed(2)})`, trade);
  return NextResponse.json(
    {
      status: "recorded",
      trade,
      message: "Paper trade recorded. No real money moved, no order was sent to any broker.",
    },
    { headers: NO_STORE },
  );
}
