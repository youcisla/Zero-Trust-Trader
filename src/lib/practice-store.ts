import { Pool } from "pg";
import { state } from "./state";
import { appendPractice } from "./paper-book";
import { recordJournal, replayJournal } from "./practice-journal";
import type { PaperTrade } from "./types";

export const practiceStorage = process.env.ZTT_PRACTICE_DATABASE_URL ? "postgres" : "memory";
let pool: Pool | undefined;

function database() {
  if (!pool) {
    const url = new URL(process.env.ZTT_PRACTICE_DATABASE_URL!);
    const ca = process.env.ZTT_PRACTICE_CA_BASE64;
    if (ca) {
      // pg connection-string SSL parameters replace explicit TLS options.
      for (const key of ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert"]) url.searchParams.delete(key);
    }
    pool = new Pool({ connectionString: url.href,
      ...(ca ? { ssl: { ca: Buffer.from(ca, "base64").toString("utf8"), rejectUnauthorized: true } } : {}),
      max: 3, connectionTimeoutMillis: 4000, idleTimeoutMillis: 10000, statement_timeout: 5000 });
    pool.on("error", () => console.error("practice_pool_connection_failed"));
  }
  return pool;
}

export async function readPractice() {
  if (practiceStorage === "memory") return state.paperTrades;
  return (await replayJournal((sql, params) => database().query(sql, params))).book;
}

export async function savePractice(trade: PaperTrade, owner: string | null, cap: number,
  submittedPrice: number | undefined, allowed: () => Promise<boolean>) {
  if (practiceStorage === "memory") {
    if (!(await allowed())) return "risk_changed";
    return appendPractice(state.paperTrades, trade, owner, 500, cap, submittedPrice);
  }
  const client = await database().connect();
  let discard = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const result = await recordJournal((sql, params) => client.query(sql, params),
      { trade, owner, submittedPrice }, cap, allowed);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally { client.release(discard); }
}
