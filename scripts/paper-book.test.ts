import test from "node:test";
import assert from "node:assert/strict";
import { appendPractice, sessionHistory } from "../src/lib/paper-book.ts";
import type { PaperTrade } from "../src/lib/types.ts";

const trade = (key: string): PaperTrade => ({
  id: key, idempotencyKey: key, ts: "2026-01-01", ticker: "SPY", mode: "paper",
  amountEur: 10.01, side: "buy", estimatedRoundTripCostEur: null,
});

test("simultaneously ready requests cannot exceed instance capacity or double append", async () => {
  const book: PaperTrade[] = [];
  const commit = async (key: string) => {
    await Promise.resolve();
    return appendPractice(book, trade(key), "one", 3, 20.02);
  };
  assert.deepEqual(await Promise.all(["a", "a", "b", "c"].map(commit)),
    ["recorded", "duplicate", "recorded", "paper_aggregate_cap"]);
  assert.equal(appendPractice(book, trade("d"), "one", 2, 100), "paper_ledger_full");
  assert.equal(book.length, 2);
});

test("history isolates sessions, hides keys and rejects conflicting retries", () => {
  const book: PaperTrade[] = [];
  appendPractice(book, trade("a"), "one", 5, 100, 25);
  appendPractice(book, trade("b"), null, 5, 100);
  assert.equal(appendPractice(book, trade("a"), "two", 5, 100, 25), "conflict");
  assert.equal(appendPractice(book, trade("a"), "one", 5, 100, 26), "conflict");
  assert.deepEqual(sessionHistory(book, "two"), []);
  const rows = sessionHistory(book, "one");
  assert.equal(rows.length, 1);
  assert.equal("idempotencyKey" in rows[0], false);
});
