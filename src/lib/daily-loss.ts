// The daily loss limit, measured on the practice book. It blocks new buys and
// BUY suggestions. It never blocks a sell: closing a position reduces risk.
import { MEASUREMENT_NOTIONAL_EUR } from "./costs";
import { openLots } from "./paper-book";
import { datedCloses, MAX_HELD_SYMBOLS_ASSESSED, type DatedCloses } from "./risk-decision-gate";
import type { PaperTrade } from "./types";
import { fetchCloses } from "./yahoo";

const DAY_MS = 86_400_000;
const MAX_PRICE_AGE_DAYS = 7; // same bound as priceIsStale

export type DailyLoss = {
  /** True when no new buy is allowed. */
  blocked: boolean;
  /** Today's result in EUR, or null when any part of it is unknown. */
  resultEur: number | null;
  limitEur: number;
  /** Contains the result. Only for the journal's own operator. */
  detail: string;
  /** Same verdict without the figure, for shared or anonymous responses. */
  publicDetail: string;
};

/** Today (UTC) = results realised today + today's price move on open lots.
 *  Moves use local prices, so currency changes on open lots are not counted. */
export function assessDailyLoss(input: {
  book: readonly PaperTrade[];
  limitPct: number;
  closesBySymbol: Readonly<Record<string, DatedCloses>>;
  now: Date;
}): DailyLoss {
  const limitEur = Math.round(MEASUREMENT_NOTIONAL_EUR * input.limitPct) / 100;
  const unknown = (why: string): DailyLoss => ({
    blocked: true, resultEur: null, limitEur,
    detail: `Today's practice result is unknown (${why}), so the daily loss limit cannot be checked. New buys are blocked.`,
    publicDetail: "Today's practice result cannot be worked out, so the daily loss limit cannot be checked — unknown = fail.",
  });
  if (!Number.isFinite(limitEur) || limitEur <= 0) return unknown("invalid limit");
  const today = input.now.toISOString().slice(0, 10);
  let total = 0;
  for (const t of input.book) {
    if (t.side !== "sell" || !t.closes || !t.ts.startsWith(today)) continue;
    if (typeof t.realizedEur !== "number" || !Number.isFinite(t.realizedEur)) return unknown("a sale today has no known result");
    total += t.realizedEur;
  }
  for (const { trade, eur } of openLots(input.book)) {
    const series = input.closesBySymbol[trade.ticker];
    const n = series?.dates.length ?? 0;
    if (!n || !Number.isFinite(eur)) return unknown("no current price for an open position");
    const last = series.closes[n - 1], lastDay = series.dates[n - 1];
    const age = (Date.parse(today) - Date.parse(lastDay)) / DAY_MS;
    if (!(last > 0) || !(age >= 0 && age <= MAX_PRICE_AGE_DAYS)) return unknown("an open position has an outdated price");
    if (lastDay !== today) continue; // no session today, so no move today
    const boughtToday = trade.ts.startsWith(today);
    const from = boughtToday ? trade.marketPrice : series.closes[n - 2];
    if (!from || !(from > 0)) return unknown("no reference price for an open position");
    const move = eur * (last / from - 1);
    // A position that has grown loses more euros per percent than its entry
    // value suggests. Scale losses up, never gains.
    const grown = !boughtToday && trade.marketPrice ? Math.max(1, from / trade.marketPrice) : 1;
    total += move < 0 ? move * grown : move;
  }
  if (!Number.isFinite(total)) return unknown("invalid figures");
  const resultEur = Math.round(total * 100) / 100;
  const blocked = total <= -limitEur;
  return {
    blocked, resultEur, limitEur,
    detail: `Today's practice result is €${resultEur.toFixed(2)} against a daily loss limit of −€${limitEur.toFixed(2)} (${input.limitPct}% of €${MEASUREMENT_NOTIONAL_EUR})${blocked ? ". New buys are blocked until tomorrow (UTC)." : "."}`,
    publicDetail: blocked
      ? `Today's practice losses have reached the daily limit of ${input.limitPct}%. New buys are blocked until tomorrow (UTC).`
      : `Today's practice result is within the daily limit of ${input.limitPct}%.`,
  };
}

/** Current closes for every open position. A failed fetch is left out, which
 *  assessDailyLoss reads as unknown. */
export async function openCloses(book: readonly PaperTrade[]): Promise<Record<string, DatedCloses>> {
  const symbols = [...new Set(openLots(book).map((l) => l.trade.ticker))].slice(0, MAX_HELD_SYMBOLS_ASSESSED);
  const out: Record<string, DatedCloses> = {};
  await Promise.all(symbols.map(async (symbol) => {
    const r = await fetchCloses(symbol).catch(() => null);
    if (r && !r.error && r.closes.length) out[symbol] = datedCloses(r.timestamps, r.closes);
  }));
  return out;
}

/** Euros per unit of a quote currency, or null. Yahoo quotes London shares in
 *  pence as "GBp". */
export async function eurPerUnit(currency: string | null): Promise<number | null> {
  if (currency === "EUR") return 1;
  const pence = currency === "GBp" || currency === "GBX";
  const code = pence ? "GBP" : currency;
  if (!code || !/^[A-Z]{3}$/.test(code)) return null;
  const r = await fetchCloses(`EUR${code}=X`).catch(() => null);
  const rate = r && !r.error ? r.closes[r.closes.length - 1] : undefined;
  return rate && rate > 0 ? 1 / rate / (pence ? 100 : 1) : null;
}
