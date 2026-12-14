import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { state, logActivity } from "@/lib/state";
import { loadRiskState, riskRecheckVeto } from "@/lib/risk-store";
import { originAllowed } from "@/lib/guards";
import { readSession } from "@/lib/crypto";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";
import { validTicker } from "@/lib/utils";
import { findInstrument } from "@/lib/universe";
import { estimateCosts } from "@/lib/costs";
import { fetchCloses } from "@/lib/yahoo";
import type { PaperTrade } from "@/lib/types";
import { randomBytes } from "node:crypto";

export const dynamic = "force-dynamic";

const MAX_PAPER_TRADES = 500;
const MAX_NOTE_CHARS = 200;
/** Aggregate paper exposure caps (EXE-02): anonymous practice is
 *  allowed but bounded; a connected session gets a higher cap. */
const PAPER_AGGREGATE_CAP_ANON_EUR = 200;
const PAPER_AGGREGATE_CAP_SESSION_EUR = 500;

export async function GET() {
  const jar = await cookies();
  const session = readSession(assembleSessionCookie(jar.getAll()));
  if (!session) {
    return NextResponse.json(
      {
        mode: "paper-only",
        anonymous: true,
        count: state.paperTrades.length,
        trades: [],
        note: "Paper records are practice only, in-memory per instance (reset on cold start). Details require a connected session; anonymous recording is capped.",
      },
      { headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      mode: "paper-only",
      anonymous: false,
      count: state.paperTrades.length,
      note: "No real money. On Vercel the in-memory list resets between deployments/cold starts; it is not a durable ledger. A paper sell is a record only — it does not close a tracked position (no position ledger exists).",
      trades: state.paperTrades,
    },
    { headers: NO_STORE },
  );
}

const optNum = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;

export async function POST(req: Request) {
  const rl = rateLimit(req, "paper-trades", 30);
  if (!rl.ok)
    return NextResponse.json(
      { error: "rate_limited", message: `Too many paper-trade requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } },
    );
  if (!originAllowed(req))
    return NextResponse.json({ error: "bad_origin", message: "Cross-origin mutations are rejected." }, { status: 403, headers: NO_STORE });
  let body: {
    ticker?: string; side?: string; amount_eur?: number; price?: number;
    stop_pct?: number; target_pct?: number; note?: string;
    confirm_understand?: boolean; idempotency_key?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: NO_STORE });
  }
  const jar = await cookies();
  const session = readSession(assembleSessionCookie(jar.getAll()));
  const idemKey = (req.headers.get("idempotency-key") ?? body.idempotency_key ?? "").trim().slice(0, 128);
  if (idemKey) {
    const existing = state.paperTrades.find((t) => t.idempotencyKey === idemKey);
    if (existing)
      return NextResponse.json(
        { status: "duplicate", duplicate: true, trade: existing, message: "Duplicate paper record ignored (idempotency key already recorded). No real money moved." },
        { headers: NO_STORE },
      );
  }
  const riskLoad = await loadRiskState();
  if (riskLoad.durability === "unavailable" || riskLoad.risk.killSwitch)
    return NextResponse.json(
      {
        error: "kill_switch_on",
        message: `Trading is disabled by the kill-switch: ${riskLoad.risk.killSwitchReason || "manual stop"}. Turn it off in Risk before trading.`,
      },
      { status: 403, headers: NO_STORE },
    );
  if (state.paperTrades.length >= MAX_PAPER_TRADES)
    return NextResponse.json(
      { error: "paper_ledger_full", message: `In-memory paper ledger is capped at ${MAX_PAPER_TRADES} trades per instance. It resets on redeploy/cold start.` },
      { status: 429, headers: NO_STORE },
    );
  const ticker = String(body.ticker ?? "").trim().toUpperCase();
  const side = String(body.side ?? "buy").toLowerCase();
  const amount = body.amount_eur;
  if (!validTicker(ticker)) return NextResponse.json({ error: "bad_ticker" }, { status: 400, headers: NO_STORE });
  if (side !== "buy" && side !== "sell")
    return NextResponse.json({ error: "bad_side", message: "side must be buy or sell" }, { status: 400, headers: NO_STORE });
  // Money is cents: sub-cent or non-finite amounts are rejected, and
  // the stored amount is exactly the validated cent amount (FIN-04).
  if (
    typeof amount !== "number" || !Number.isFinite(amount) || amount < 1 ||
    amount > riskLoad.risk.maxPositionEur ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-9
  )
    return NextResponse.json(
      { error: "bad_amount", message: `Paper amount must be a whole-cent amount between €1 and €${riskLoad.risk.maxPositionEur.toFixed(0)} (max position size).` },
      { status: 400, headers: NO_STORE },
    );
  if (body.confirm_understand !== true)
    return NextResponse.json(
      { error: "confirm_required", message: "Tick 'I understand I can lose money' first (confirm_understand must be exactly true)." },
      { status: 400, headers: NO_STORE },
    );
  const aggregateCap = session ? PAPER_AGGREGATE_CAP_SESSION_EUR : PAPER_AGGREGATE_CAP_ANON_EUR;
  const grossBuys = state.paperTrades.filter((t) => t.side === "buy").reduce((s, t) => s + t.amountEur, 0);
  if (side === "buy" && grossBuys + amount > aggregateCap)
    return NextResponse.json(
      {
        error: "paper_aggregate_cap",
        message: `Aggregate paper buy cap reached (€${aggregateCap} ${session ? "with a session" : "anonymous — sign in for a higher cap"}; €${grossBuys.toFixed(2)} already recorded on this instance).`,
      },
      { status: 429, headers: NO_STORE },
    );
  // Cost from the labelled cost model, with the instrument currency
  // from the price source — never a flat 1% guess (EXE-02). Unknown
  // currency/category => cost null and labelled incomplete.
  // Explicit price must be a real price (P2): price:0 / negative /
  // non-finite is a 400, never silently replaced with the last close.
  if (body.price !== undefined && (typeof body.price !== "number" || !Number.isFinite(body.price) || body.price <= 0))
    return NextResponse.json(
      { error: "bad_price", message: "price, when given, must be a positive number." },
      { status: 400, headers: NO_STORE },
    );
  const instrument = findInstrument(ticker);
  const { closes, currency } = await fetchCloses(ticker).catch(() => ({ closes: [], currency: null }));
  const cost = estimateCosts({
    category: instrument?.category ?? "companies",
    kind: instrument?.kind ?? null,
    symbol: ticker, currency, amountEur: amount,
  });
  const trade: PaperTrade = {
    id: `paper-${String(state.paperTrades.length + 1).padStart(4, "0")}-${randomBytes(3).toString("hex")}`,
    ts: new Date().toISOString(),
    mode: "paper",
    ticker,
    side: side as "buy" | "sell",
    amountEur: Math.round(amount * 100) / 100,
    price: optNum(body.price, Number.MIN_VALUE, 1e9) ?? (closes.length ? closes[closes.length - 1] : null),
    stopPct: optNum(body.stop_pct, 0, 100),
    targetPct: optNum(body.target_pct, 0, 1000),
    estimatedRoundTripCostEur: cost.round_trip_eur,
    costLabel: cost.complete ? cost.label : "Cost estimate incomplete (unknown currency or category) — no cost figure is claimed.",
    anonymous: !session,
    idempotencyKey: idemKey || undefined,
    note: String(body.note ?? "").slice(0, MAX_NOTE_CHARS),
  };
  // P2 TOCTOU: kill-switch flipped during price fetch must veto.
  if (side === "buy") {
    const fresh = await loadRiskState();
    // Paper buys do not require durable risk state (existing policy);
    // veto only on kill-switch / lowered limit, via buyAllowed=true shim.
    const recheck = riskRecheckVeto(amount, { ...fresh, buyAllowed: true });
    if (recheck.vetoed)
      return NextResponse.json({ error: "kill_switch_on", message: recheck.detail }, { status: 403, headers: NO_STORE });
  }
  state.paperTrades.push(trade);
  logActivity("paper_trade", `PAPER ${side.toUpperCase()} ${ticker} €${amount.toFixed(2)}`, {
    id: trade.id, ticker, side, amount_eur: trade.amountEur, anonymous: !session,
  });
  return NextResponse.json(
    {
      status: "recorded",
      trade,
      message:
        side === "sell"
          ? "Paper sell recorded. This is a practice record only — it does not close a tracked position, and no order was sent to any broker."
          : "Paper trade recorded. No real money moved, no order was sent to any broker.",
    },
    { headers: NO_STORE },
  );
}
