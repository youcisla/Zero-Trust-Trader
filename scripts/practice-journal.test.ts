import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { recordJournal, replayJournal, type JournalQuery } from "../src/lib/practice-journal.ts";
import { sessionHistory } from "../src/lib/paper-book.ts";
import type { PaperTrade } from "../src/lib/types.ts";

test("PostgreSQL journal migration, balanced replay, rollback, restore and corruption rejection", async () => {
  const db = new PGlite();
  const schema = readFileSync(new URL("../db/001_practice.sql", import.meta.url), "utf8");
  const query: JournalQuery = (sql, args) => db.query(sql, args);
  const event = (id: string) => ({
    owner: "owner", trade: { id, idempotencyKey: id, ts: "2026-01-02T00:00:00Z", mode: "paper",
      ticker: "SPY", side: "buy", amountEur: 10.01, estimatedRoundTripCostEur: null } satisfies PaperTrade,
  });
  const commit = (id: string, allowed = true) => db.transaction(tx =>
    recordJournal((sql, args) => tx.query(sql, args), event(id), 20.02, async () => allowed));
  try {
    await db.exec(schema);
    assert.equal(await commit("a"), "recorded");
    await db.exec(schema);
    assert.equal(await commit("a"), "duplicate");
    assert.equal(await commit("b", false), "risk_changed");
    assert.equal(await commit("b"), "recorded");
    assert.equal(await commit("c"), "paper_aggregate_cap");
    const { book } = await replayJournal(query);
    assert.equal(sessionHistory(book, "owner").length, 2);
    assert.deepEqual(sessionHistory(book, "other"), []);
    const totals = await query("SELECT sum(debit_cents)::int AS debit, sum(credit_cents)::int AS credit FROM ztt_practice_events");
    assert.deepEqual(totals.rows, [{ debit: 2002, credit: 2002 }]);
    await assert.rejects(db.exec("UPDATE ztt_practice_events SET debit_cents=3 WHERE seq=1"));
    const snapshot = await db.dumpDataDir();
    const restored = new PGlite({ loadDataDir: snapshot });
    try {
      const copy = await replayJournal((sql, args) => restored.query(sql, args));
      assert.deepEqual(copy.book, book);
    } finally { await restored.close(); }
    for (const sql of ["UPDATE ztt_practice_events SET payload='{}' WHERE seq=1", "DELETE FROM ztt_practice_events WHERE seq=2"]) {
      await db.exec("BEGIN");
      await db.exec(sql);
      await assert.rejects(replayJournal(query));
      await db.exec("ROLLBACK");
      assert.deepEqual((await replayJournal(query)).book, book);
    }
  } finally { await db.close(); }
});
