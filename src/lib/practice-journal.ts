import { createHash } from "node:crypto";
import { appendPractice } from "./paper-book";
import type { PaperTrade } from "./types";

export type JournalQuery = (sql: string, args?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
type Event = { trade: PaperTrade; owner: string | null; submittedPrice?: number };
const digest = (prior: string, payload: string) => createHash("sha256").update(prior + ":" + payload).digest("hex");

// Memo accounts only. Which buys a sell closes is in its payload, so the
// digest chain covers it and replay re-derives it (paper-book.ts).
export function postings(t: PaperTrade) {
  const cents = Math.round(t.amountEur * 100);
  if (!Number.isSafeInteger(cents) || cents < (t.closes ? 1 : 100) || cents / 100 !== t.amountEur ||
      t.mode !== "paper" || !["buy", "sell"].includes(t.side) || !t.ticker || !t.id ||
      !Number.isFinite(Date.parse(t.ts))) throw new Error("invalid_practice_record");
  return [
    { account: "practice:" + t.side + ":" + t.ticker, cents },
    { account: "practice:offset", cents: -cents },
  ];
}

export async function replayJournal(query: JournalQuery) {
  // One snapshot includes the head even when there are zero events.
  const { rows } = await query(`SELECT h.seq AS last_seq, h.digest AS last_digest, e.*
    FROM ztt_practice_head h LEFT JOIN ztt_practice_events e ON true ORDER BY e.seq`);
  let prior = "genesis";
  const book: PaperTrade[] = [];
  for (const row of rows) {
    if (row.seq === null) continue;
    const payload = String(row.payload);
    const hash = digest(prior, payload);
    if (row.seq !== book.length + 1 || hash !== row.digest) throw new Error("broken_journal_chain");
    const { trade, owner, submittedPrice }: Event = JSON.parse(payload);
    const [debit, credit] = postings(trade);
    if (trade.id !== row.trade_id || !trade.idempotencyKey || trade.idempotencyKey !== row.retry_key ||
        Number(row.debit_cents) !== debit.cents || Number(row.credit_cents) !== -credit.cents ||
        appendPractice(book, trade, owner, 500, 500, submittedPrice) !== "recorded")
      throw new Error("journal_reconciliation_failed");
    prior = hash;
  }
  if (rows[0]?.last_seq !== book.length || rows[0]?.last_digest !== prior) throw new Error("journal_head_mismatch");
  return { book, prior };
}

// Called inside one READ COMMITTED transaction on one connection.
export async function recordJournal(query: JournalQuery, event: Event, cap: number,
  allowed: (book: readonly PaperTrade[]) => Promise<boolean | "book_changed">) {
  await query("SELECT seq FROM ztt_practice_head WHERE singleton FOR UPDATE");
  const { book, prior } = await replayJournal(query);
  const { trade, owner, submittedPrice } = event;
  const outcome = appendPractice(book, trade, owner, 500, cap, submittedPrice);
  if (outcome !== "recorded") return outcome;
  const [debit, credit] = postings(trade);
  const payload = JSON.stringify(event);
  const hash = digest(prior, payload);
  const verdict = await allowed(book.slice(0, -1));
  if (verdict !== true) return verdict || "risk_changed";
  await query("INSERT INTO ztt_practice_events (seq,trade_id,retry_key,payload,digest,debit_cents,credit_cents) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [book.length, trade.id, trade.idempotencyKey, payload, hash, debit.cents, -credit.cents]);
  await query("UPDATE ztt_practice_head SET seq=$1,digest=$2 WHERE singleton", [book.length, hash]);
  return outcome;
}
