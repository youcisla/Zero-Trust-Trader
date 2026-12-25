import type { PaperTrade } from "./types";

// Private per-instance metadata. Neither owner nor retry keys belong in a history response.
const submittedPrices = new WeakMap<PaperTrade, number>();
const owners = new WeakMap<PaperTrade, string>();
const cents = (eur: number) => Math.round(eur * 100);

export function sessionHistory(book: PaperTrade[], owner: string) {
  return book.filter(t => owners.get(t) === owner).map(t => {
    const record = { ...t };
    delete record.idempotencyKey;
    return record;
  });
}

export type OpenLot = { trade: PaperTrade; eur: number };

/** Buys still open, at entry value, oldest first. A sell reduces exposure only
 *  through the lots it names in `closes`. Sells recorded before 2026-12-25 name
 *  none: they were independent records and stay that way. */
export function openLots(book: readonly PaperTrade[]): OpenLot[] {
  const closed = new Map<string, number>();
  for (const t of book)
    if (t.side === "sell") for (const c of t.closes ?? []) closed.set(c.id, (closed.get(c.id) ?? 0) + cents(c.eur));
  return book.filter(t => t.side === "buy")
    .map(trade => ({ trade, eur: (cents(trade.amountEur) - (closed.get(trade.id) ?? 0)) / 100 }))
    .filter(lot => !(lot.eur <= 0)); // an unusable amount stays visible to the risk gate
}

export function openPositions(book: readonly PaperTrade[], owner: string | null) {
  const held = new Map<string, number>();
  for (const { trade, eur } of openLots(book))
    if ((owners.get(trade) ?? null) === owner) held.set(trade.ticker, (held.get(trade.ticker) ?? 0) + cents(eur));
  return [...held].map(([ticker, c]) => ({ ticker, openEur: c / 100 }));
}

/** Allocate a sell to its owner's own lots, oldest first. `amountEur` is entry
 *  value released, not proceeds. The result is unknown (null) unless both
 *  prices and the cost are known: a missing figure is never a zero loss. */
function settle(book: PaperTrade[], sell: PaperTrade, owner: string | null) {
  let left = cents(sell.amountEur), result: number | null = 0;
  const closes: { id: string; eur: number }[] = [];
  for (const { trade: lot, eur } of openLots(book)) {
    if (!left) break;
    if (lot.ticker !== sell.ticker || (owners.get(lot) ?? null) !== owner) continue;
    const take = Math.min(left, cents(eur));
    left -= take;
    closes.push({ id: lot.id, eur: take / 100 });
    const entry = lot.marketPriceEur, exit = sell.marketPriceEur, cost = lot.estimatedRoundTripCostEur;
    result = result === null || !entry || !exit || cost === null ? null :
      result + take * (exit / entry - 1) - cost * 100 * (take / cents(lot.amountEur));
  }
  if (left) return null;
  return { closes, realizedEur: result === null || !Number.isFinite(result) ? null : Math.round(result) / 100 };
}

// Keep the final checks and append synchronous after all provider/risk awaits.
export function appendPractice(book: PaperTrade[], trade: PaperTrade, owner: string | null, capacity: number, capEur: number, submittedPrice?: number) {
  if (trade.idempotencyKey) {
    const existing = book.find(t => t.idempotencyKey === trade.idempotencyKey);
    if (existing) {
      return (owners.get(existing) ?? null) === owner &&
        submittedPrices.get(existing) === submittedPrice && existing.ticker === trade.ticker && existing.side === trade.side &&
        existing.amountEur === trade.amountEur && existing.note === trade.note &&
        existing.stopPct === trade.stopPct && existing.targetPct === trade.targetPct
        ? "duplicate" : "conflict";
    }
  }
  if (book.length >= capacity) return "paper_ledger_full";
  if (trade.side === "buy") {
    const used = openLots(book).reduce((sum, lot) => sum + cents(lot.eur), 0);
    if (!Number.isSafeInteger(used) || used + cents(trade.amountEur) > cents(capEur))
      return "paper_aggregate_cap";
  } else if (trade.closes) {
    // An empty list asks for allocation. A stored list is replayed: it must
    // come out the same, or the journal does not describe this book.
    const settled = settle(book, trade, owner);
    if (!settled) return "nothing_to_close";
    if (trade.closes.length && JSON.stringify([trade.closes, trade.realizedEur]) !==
        JSON.stringify([settled.closes, settled.realizedEur])) return "invalid_close";
    Object.assign(trade, settled);
  }
  if (submittedPrice !== undefined) submittedPrices.set(trade, submittedPrice);
  if (owner) owners.set(trade, owner);
  book.push(trade);
  return "recorded";
}
