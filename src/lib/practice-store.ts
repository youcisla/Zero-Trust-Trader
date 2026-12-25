import { database } from "./database";
import type { PoolClient } from "pg";
import { state } from "./state";
import { appendPractice } from "./paper-book";
import { recordJournal, replayJournal } from "./practice-journal";
import type { PaperTrade } from "./types";

export const practiceStorage = process.env.ZTT_PRACTICE_DATABASE_URL ? "postgres" : "memory";
export async function readPractice() {
  if (practiceStorage === "memory") return state.paperTrades;
  return (await replayJournal((sql, params) => database().query(sql, params))).book;
}

export async function savePractice(trade: PaperTrade, owner: string | null, cap: number,
  submittedPrice: number | undefined, 
  allowed: (book: readonly PaperTrade[], client?: PoolClient) => Promise<boolean | "book_changed">) {
  if (practiceStorage === "memory") {
    const verdict = await allowed(state.paperTrades);
    if (verdict !== true) return verdict || "risk_changed";
    return appendPractice(state.paperTrades, trade, owner, 500, cap, submittedPrice);
  }
  const client = await database().connect();
  let discard = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const result = await recordJournal((sql, params) => client.query(sql, params),
      { trade, owner, submittedPrice }, cap, (book) => allowed(book, client));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally { client.release(discard); }
}
