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
import { fetchCloses, priceIsStale } from "@/lib/yahoo";
import type { PaperTrade } from "@/lib/types";
import { practiceStorage, readPractice, savePractice } from "@/lib/practice-store";
import { openLots, openPositions, sessionHistory } from "@/lib/paper-book";
import { assessDailyLoss, eurPerUnit, openCloses } from "@/lib/daily-loss";
import { MAX_HELD_SYMBOLS_ASSESSED, paperBookFingerprint } from "@/lib/risk-decision-gate";
import { createHash, randomBytes } from "node:crypto";

export const dynamic = "force-dynamic";

function unavailable() {
  return NextResponse.json({ error: "practice_unavailable", canWrite: false, message: "Practice journal unavailable. Retry with the same ticket key." },
    { status: 503, headers: NO_STORE });
}
const MAX_NOTE_CHARS = 200;
/** Caps on open paper buys (EXE-02): anonymous practice is
 *  allowed but bounded; a connected session gets a higher cap. */
const PAPER_AGGREGATE_CAP_ANON_EUR = 200;
const PAPER_AGGREGATE_CAP_SESSION_EUR = 500;
/** Guests cannot close, so they may hold only a few of the shared symbol slots. */
const GUEST_MAX_SYMBOLS = 5;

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
        trades: [], positions: [],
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
      note: "Practice records only. A paper sell closes your oldest open buys of that symbol first.",
      trades, positions: openPositions(book, owner),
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
    typeof amount !== "number" || !Number.isFinite(amount) || amount < (side === "sell" ? 0.01 : 1) ||
    // The size limit is for taking risk. It must never trap an open position.
    amount > (side === "sell" ? 10_000 : riskLoad.risk.maxPositionEur) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-9
  )
    return NextResponse.json(
      { error: "bad_amount", message: side === "sell"
        ? "Enter the part of your position to close, at its entry value in whole cents."
        : `Paper amount must be a whole-cent amount between €1 and €${riskLoad.risk.maxPositionEur.toFixed(0)} (max position size).` },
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
  // Guests share one anonymous book, so none of them owns a position in it.
  if (side === "sell" && !owner)
    return NextResponse.json({ error: "sign_in_to_close", message: "Sign in to close practice positions. Guest records belong to nobody in particular." }, { status: 403, headers: NO_STORE });
  const book = await readPractice().catch(() => null);
  if (!book) return unavailable();
  const { closes, currency, priceAsOf, error: priceError } = await fetchCloses(ticker)
    .catch(() => ({ closes: [], currency: null, priceAsOf: null, error: "unavailable" }));
  // A buy needs the same clean history the daily loss check will ask for, or
  // one unusable symbol would block every later buy. A sell needs only a price.
  const marketPrice = closes.length && !priceIsStale(priceAsOf) && (side === "sell" || !priceError) ? closes[closes.length - 1] : null;
  const rate = marketPrice === null ? null : await eurPerUnit(currency);
  // A retry of a ticket already recorded skips the checks below: the journal
  // answers "duplicate", whatever has changed since.
  const retry = book.some((t) => t.idempotencyKey === idemKey);
  if (!retry && (marketPrice === null || rate === null))
    return NextResponse.json(
      { error: "price_unavailable", message: `No current euro price for ${ticker}, so this record could not be valued. Nothing was recorded. Try again later.` },
      { status: 503, headers: NO_STORE },
    );
  if (!retry && side === "buy") {
    // The risk checks label and price every open position. One they cannot
    // assess would block every later BUY, so it is refused here instead.
    const open = new Set(openLots(book).map((l) => l.trade.ticker));
    if (!instrument || (!open.has(ticker) && open.size >= MAX_HELD_SYMBOLS_ASSESSED))
      return NextResponse.json({ error: "not_assessable", message: instrument
        ? `The practice book already holds ${MAX_HELD_SYMBOLS_ASSESSED} symbols, the most the risk checks can assess. Close one first.`
        : `${ticker} is not in the catalogue, so its risk cannot be assessed.` }, { status: 409, headers: NO_STORE });
    const guestSymbols = owner ? [] : openPositions(book, null).map((p) => p.ticker);
    if (guestSymbols.length >= GUEST_MAX_SYMBOLS && !guestSymbols.includes(ticker))
      return NextResponse.json({ error: "guest_limit", message: `Guests can practise with ${GUEST_MAX_SYMBOLS} symbols at a time. Sign in for more.` }, { status: 409, headers: NO_STORE });
    const loss = assessDailyLoss({
      book, limitPct: riskLoad.risk.dailyLossLimitPct, closesBySymbol: await openCloses(book), now: new Date(),
    });
    if (loss.blocked)
      return NextResponse.json({ error: "daily_loss_limit", message: practiceStorage === "postgres" ? loss.detail : loss.publicDetail }, { status: 403, headers: NO_STORE });
  }
  const assessedBook = paperBookFingerprint(book);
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
    marketPrice,
    marketPriceEur: marketPrice !== null && rate !== null ? marketPrice * rate : null,
    ...(side === "sell" ? { closes: [] } : {}), // empty: allocate when appended
    stopPct: optNum(body.stop_pct, 0, 100),
    targetPct: optNum(body.target_pct, 0, 1000),
    estimatedRoundTripCostEur: cost.round_trip_eur,
    costLabel: cost.complete ? cost.label : "Cost estimate incomplete (unknown currency or category) — no cost figure is claimed.",
    anonymous: !session,
    idempotencyKey: idemKey || undefined,
    note: String(body.note ?? "").slice(0, MAX_NOTE_CHARS),
  };
  const outcome = await savePractice(trade, owner, aggregateCap, body.price, async (current, client) => {
    const fresh = await loadRiskState(process.env, fetch, client);
    if (side === "sell") return !practiceBlock(fresh);
    if (paperBookFingerprint(current) !== assessedBook) return "book_changed";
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
        outcome === "nothing_to_close" ? `You can only close what you hold. Your open ${ticker} practice position is €${(openPositions(book, owner).find((p) => p.ticker === ticker)?.openEur ?? 0).toFixed(2)} at entry value.` :
        outcome === "book_changed" ? "Another practice record arrived first. Check the journal, then try again." :
        outcome === "paper_ledger_full" ? "The practice ledger is full." : `Open practice buys are limited to €${aggregateCap}. Close a position to make room.`,
    }, { status: ["conflict", "nothing_to_close", "book_changed"].includes(outcome) ? 409 : 429, headers: NO_STORE });
  logActivity("paper_trade", `PAPER ${side.toUpperCase()} ${ticker} €${amount.toFixed(2)}`, {
    id: trade.id, ticker, side, amount_eur: trade.amountEur, anonymous: !session,
  });
  return NextResponse.json(
    {
      status: "recorded",
      trade,
      message:
        side === "sell"
          ? `Paper sell recorded. ${trade.realizedEur == null ? "Its result is unknown because a price or cost is missing." : `Result after estimated costs: ${trade.realizedEur < 0 ? "−" : "+"}€${Math.abs(trade.realizedEur).toFixed(2)}.`} No order was sent to any broker.`
          : "Paper trade recorded. No real money moved, no order was sent to any broker.",
    },
    { headers: NO_STORE },
  );
}
