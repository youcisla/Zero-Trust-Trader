import type { PaperTrade } from "./types";

// Private per-instance metadata. Neither owner nor retry keys belong in a history response.
const submittedPrices = new WeakMap<PaperTrade, number>();
const owners = new WeakMap<PaperTrade, string>();

export function sessionHistory(book: PaperTrade[], owner: string) {
  return book.filter(t => owners.get(t) === owner).map(t => {
    const record = { ...t };
    delete record.idempotencyKey;
    return record;
  });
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
    const used = book.reduce((sum, t) => t.side === "buy" ? sum + Math.round(t.amountEur * 100) : sum, 0);
    if (!Number.isSafeInteger(used) || used + Math.round(trade.amountEur * 100) > Math.round(capEur * 100))
      return "paper_aggregate_cap";
  }
  if (submittedPrice !== undefined) submittedPrices.set(trade, submittedPrice);
  if (owner) owners.set(trade, owner);
  book.push(trade);
  return "recorded";
}
