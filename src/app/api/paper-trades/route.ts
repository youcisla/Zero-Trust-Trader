import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { logActivity } from "@/lib/state";
import { loadRiskState, riskRecheckVeto, type RiskLoad } from "@/lib/risk-store";
import { originAllowed } from "@/lib/guards";
import { readSession, type SessionPayload } from "@/lib/crypto";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";
import { validTicker } from "@/lib/utils";
import { findInstrument } from "@/lib/universe";
import { estimateCosts } from "@/lib/costs";
import { fetchCloses } from "@/lib/yahoo";
import type { PaperTrade } from "@/lib/types";
import { practiceStorage, readPractice, savePractice } from "@/lib/practice-store";
import { sessionHistory } from "@/lib/paper-book";
import { createHash, randomBytes } from "node:crypto";

export const dynamic = "force-dynamic";

function unavailable() {
  return NextResponse.json({ error: "practice_unavailable", canWrite: false, message: "Practice journal unavailable. Retry with the same ticket key." },
    { status: 503, headers: NO_STORE });
}
const MAX_NOTE_CHARS = 200;
/** Aggregate paper exposure caps (EXE-02): anonymous practice is
 *  allowed but bounded; a connected session gets a higher cap. */
const PAPER_AGGREGATE_CAP_ANON_EUR = 200;
const PAPER_AGGREGATE_CAP_SESSION_EUR = 500;

function practiceOwner(session: SessionPayload | null) {
  if (!session) return null;
  if (practiceStorage === "postgres") {
    const operator = process.env.OWNER_ETORO_SUB?.trim();
    if (!operator || session.u !== operator) return null;
    return createHash("sha256").update("operator:" + operator).digest("hex");
  }
  return createHash("sha256").update(session.t).digest("hex");
}

const operatorRequired = "The persistent practice journal requires the configured operator account.";

// Manual records and automated BUY suggestions have separate eligibility.
// Only local memory practice can proceed with verified ephemeral settings.
function practiceBlock(load: RiskLoad) {
  const verified = load.durability === "durable" ? load.buyAllowed === true :
    practiceStorage === "memory" && load.durability === "ephemeral";
  if (!verified || typeof load.risk?.killSwitch !== "boolean")
    return { error: "risk_unavailable", message: "Risk settings could not be verified. New practice records are blocked." };
  if (load.risk.killSwitch)
    return { error: "kill_switch_on", message: "The kill-switch is on. New practice records are paused." };
  return null;
}

export async function GET() {
  const jar = await cookies();
  const session = readSession(assembleSessionCookie(jar.getAll()));
  const owner = practiceOwner(session);
  if (practiceStorage === "postgres" && !owner)
    return NextResponse.json({ mode: "paper-only", storage: practiceStorage, anonymous: true, canWrite: false,
      count: 0, trades: [], writeBlock: operatorRequired, note: operatorRequired }, { headers: NO_STORE });
  const book = await readPractice().catch(() => null);
  if (!book) return unavailable();
  const load = await loadRiskState();
  const writeBlock = practiceBlock(load)?.message ??
    (book.length >= 500 ? "The practice journal is full." : null);
  const access = { canWrite: writeBlock === null, writeBlock, revision: load.revision,
    maxPositionEur: writeBlock === null ? load.risk.maxPositionEur : null };
  if (!owner) {
    return NextResponse.json(
      {
        mode: "paper-only",
        anonymous: true,
        storage: practiceStorage, ...access, count: book.length,
        trades: [],
        note: "Guest details are hidden. Practice records only.",
      },
      { headers: NO_STORE },
    );
  }
  const trades = sessionHistory(book, owner);
  return NextResponse.json(
    {
      mode: "paper-only",
      anonymous: false,
      storage: practiceStorage, ...access, count: trades.length,
      note: "Practice records only. Paper sells do not close positions.",
      trades,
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
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("bad_json");
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: NO_STORE });
  }
  const jar = await cookies();
  const session = readSession(assembleSessionCookie(jar.getAll()));
  const rawKey = req.headers.get("idempotency-key") ?? body.idempotency_key ?? "";
  if (typeof rawKey !== "string" || rawKey.length > 128)
    return NextResponse.json({ error: "bad_idempotency_key" }, { status: 400, headers: NO_STORE });
  const idemKey = rawKey.trim();
  if (!idemKey) return NextResponse.json({ error: "missing_idempotency_key" }, { status: 400, headers: NO_STORE });
  const owner = practiceOwner(session);
  if (practiceStorage === "postgres" && !owner)
    return NextResponse.json({ error: "operator_required", message: "Only the configured operator can write to the persistent practice journal." }, { status: 403, headers: NO_STORE });
  const riskLoad = await loadRiskState();
  const blocked = practiceBlock(riskLoad);
  if (blocked)
    return NextResponse.json(blocked, { status: blocked.error === "risk_unavailable" ? 503 : 403, headers: NO_STORE });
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
    id: `paper-${randomBytes(16).toString("hex")}`,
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
  const outcome = await savePractice(trade, owner, aggregateCap, body.price, async (client) => {
    const fresh = await loadRiskState(process.env, fetch, client);
    return !practiceBlock(fresh) && fresh.revision === riskLoad.revision &&
      !riskRecheckVeto(amount, { ...fresh, buyAllowed: true }, riskLoad.risk).vetoed;
  }).catch(() => null);
  if (!outcome) return unavailable();
  if (outcome === "risk_changed")
    return NextResponse.json({ error: "kill_switch_on", message: "Risk limits or the emergency stop blocked this record." }, { status: 403, headers: NO_STORE });
  if (outcome === "duplicate")
    return NextResponse.json({ status: "duplicate", duplicate: true, message: "Already recorded. No new paper trade was added." }, { headers: NO_STORE });
  if (outcome !== "recorded")
    return NextResponse.json({
      error: outcome,
      message: outcome === "conflict" ? "This retry key belongs to a different ticket." :
        outcome === "paper_ledger_full" ? "The practice ledger is full." : "The aggregate paper buy limit would be exceeded.",
    }, { status: outcome === "conflict" ? 409 : 429, headers: NO_STORE });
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
