// Practice sells close positions, and the daily loss limit blocks new buys.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { assessDailyLoss, eurPerUnit, openCloses } from "../src/lib/daily-loss.ts";
import { estimateCosts } from "../src/lib/costs.ts";
import { appendPractice, openLots, openPositions, sessionHistory } from "../src/lib/paper-book.ts";
import { recordJournal, replayJournal } from "../src/lib/practice-journal.ts";
import { evaluateConcentrationGate, MAX_HELD_SYMBOLS_ASSESSED, paperBookFingerprint, paperBookPositions } from "../src/lib/risk-decision-gate.ts";
import { riskRecheckVeto } from "../src/lib/risk-store.ts";
import type { PaperTrade } from "../src/lib/types.ts";
import { findInstrument } from "../src/lib/universe.ts";
import { validTicker } from "../src/lib/utils.ts";
import { priceIsStale } from "../src/lib/yahoo.ts";

const DAY = "2026-12-16", NOW = new Date(`${DAY}T16:00:00Z`);
let n = 0;
const rec = (side: "buy" | "sell", amountEur: number, over: Partial<PaperTrade> = {}): PaperTrade => ({
  id: `p${++n}`, idempotencyKey: `k${n}`, ts: `${DAY}T10:00:00Z`, mode: "paper", ticker: "EUNL.DE", side, amountEur,
  estimatedRoundTripCostEur: 0, marketPrice: 100, marketPriceEur: 100, ...(side === "sell" ? { closes: [] } : {}), ...over,
});
const add = (book: PaperTrade[], t: PaperTrade, owner: string | null = "me") => appendPractice(book, t, owner, 500, 500);

test("a sell closes the oldest buys first, frees room and reports the net result", () => {
  const book: PaperTrade[] = [];
  const a = rec("buy", 50, { estimatedRoundTripCostEur: 0.5 }), b = rec("buy", 50, { marketPriceEur: 200, estimatedRoundTripCostEur: 0.5 });
  add(book, a); add(book, b);
  const sell = rec("sell", 75, { marketPriceEur: 110 });
  assert.equal(add(book, sell), "recorded");
  assert.deepEqual(sell.closes, [{ id: a.id, eur: 50 }, { id: b.id, eur: 25 }]);
  // 50 * +10% - 0.50, then 25 * -45% - 0.25
  assert.equal(sell.realizedEur, -7);
  assert.deepEqual(openPositions(book, "me"), [{ ticker: "EUNL.DE", openEur: 25 }]);
});

test("the journal no longer fills for good: closing makes room under the cap", () => {
  const book: PaperTrade[] = [];
  for (let i = 0; i < 10; i++) assert.equal(add(book, rec("buy", 50)), "recorded");
  assert.equal(add(book, rec("buy", 50)), "paper_aggregate_cap");
  assert.equal(add(book, rec("sell", 50)), "recorded");
  assert.equal(add(book, rec("buy", 50)), "recorded");
  assert.equal(add(book, rec("buy", 1)), "paper_aggregate_cap");
});

test("nobody can close more than they hold, another symbol, or another person's position", () => {
  const book: PaperTrade[] = [];
  add(book, rec("buy", 50));
  for (const [t, who] of [[rec("sell", 50.01), "me"], [rec("sell", 10, { ticker: "SPY" }), "me"],
    [rec("sell", 10), "someone-else"], [rec("sell", 10), null]] as const)
    assert.equal(add(book, t, who), "nothing_to_close");
  assert.equal(book.length, 1);
});

test("a missing price or cost makes the result unknown, never zero", () => {
  for (const [buy, sell] of [[{ marketPriceEur: null }, {}], [{}, { marketPriceEur: null }], [{ estimatedRoundTripCostEur: null }, {}]]) {
    const book: PaperTrade[] = [], s = rec("sell", 10, sell);
    add(book, rec("buy", 50, buy)); add(book, s);
    assert.equal(s.realizedEur, null);
  }
});

test("sells recorded before this change still close nothing", () => {
  const book: PaperTrade[] = [];
  add(book, rec("buy", 50));
  assert.equal(add(book, rec("sell", 50, { closes: undefined })), "recorded");
  assert.equal(openLots(book)[0].eur, 50);
  const r = paperBookPositions(book);
  assert.ok(r.ok && r.book.positions[0].exposureEur === 50 && r.book.sellRecordsIgnored === 1);
});

test("generated books: money is conserved and exposure never goes negative or over the cap", () => {
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  let closed = 0, refused = 0;
  for (let round = 0; round < 300; round++) {
    const book: PaperTrade[] = [], expected = new Map<string, number>();
    for (let i = 0; i < 40; i++) {
      const ticker = pick(["EUNL.DE", "SPY", "AI.PA"]), owner = pick(["a", "b", null]);
      const side = next() < 0.55 ? "buy" as const : "sell" as const;
      const c = Math.floor(next() * 9000) + (side === "buy" ? 100 : 1), key = `${owner}|${ticker}`;
      const held = expected.get(key) ?? 0, total = [...expected.values()].reduce((x, y) => x + y, 0);
      const want = side === "sell" ? (c <= held ? "recorded" : "nothing_to_close") : total + c <= 50000 ? "recorded" : "paper_aggregate_cap";
      assert.equal(add(book, rec(side, c / 100, { ticker }), owner), want);
      if (want === "recorded") { expected.set(key, held + (side === "buy" ? c : -c)); if (side === "sell") closed++; } else refused++;
    }
    for (const owner of ["a", "b", null])
      for (const ticker of ["EUNL.DE", "SPY", "AI.PA"])
        assert.equal(Math.round((openPositions(book, owner).find((p) => p.ticker === ticker)?.openEur ?? 0) * 100), expected.get(`${owner}|${ticker}`) ?? 0);
  }
  assert.ok(closed > 1000 && refused > 1000, `${closed} closed, ${refused} refused`);
});

test("PostgreSQL journal: closes replay exactly, and a forged one is rejected", async () => {
  const db = new PGlite();
  try {
    await db.exec(readFileSync(new URL("../db/001_practice.sql", import.meta.url), "utf8"));
    const commit = (trade: PaperTrade) => db.transaction((tx) =>
      recordJournal((sql, args) => tx.query(sql, args), { owner: "me", trade }, 500, async () => true));
    assert.equal(await commit(rec("buy", 50)), "recorded");
    assert.equal(await commit(rec("sell", 20, { closes: undefined })), "recorded"); // written by the old version
    assert.equal(await commit(rec("sell", 49.5, { marketPriceEur: 90 })), "recorded");
    assert.equal(await commit(rec("sell", 1)), "nothing_to_close");
    assert.equal(await commit(rec("sell", 0.5)), "recorded", "a remainder under one euro can still be closed");
    const { book } = await replayJournal((sql, args) => db.query(sql, args));
    assert.deepEqual(openPositions(book, "me"), []);
    assert.equal(sessionHistory(book, "me")[2].realizedEur, -4.95);
    // Re-hash an altered result so only the replay itself can catch it.
    const { rows } = await db.query<{ payload: string }>("SELECT payload FROM ztt_practice_events WHERE seq=4");
    const forged = rows[0].payload.replace('"realizedEur":0', '"realizedEur":99');
    assert.notEqual(forged, rows[0].payload);
    const third = await db.query<{ digest: string }>("SELECT digest FROM ztt_practice_events WHERE seq=3");
    const digest = createHash("sha256").update(`${third.rows[0].digest}:${forged}`).digest("hex");
    await db.query("UPDATE ztt_practice_events SET payload=$1,digest=$2 WHERE seq=4", [forged, digest]);
    await db.query("UPDATE ztt_practice_head SET digest=$1", [digest]);
    await assert.rejects(replayJournal((sql, args) => db.query(sql, args)), /reconciliation/);
  } finally { await db.close(); }
});

const series = (prev: number, last: number, day = DAY) => ({ dates: ["2026-11-30", day], closes: [prev, last] });
const loss = (book: PaperTrade[], closesBySymbol = {}, limitPct = 3) => assessDailyLoss({ book, limitPct, closesBySymbol, now: NOW });

test("daily loss: realised and open losses add up, and the limit itself blocks", () => {
  const book: PaperTrade[] = [];
  assert.deepEqual([loss(book).blocked, loss(book).resultEur], [false, 0]);
  for (let i = 0; i < 4; i++) add(book, rec("buy", 50, { ts: "2026-12-10T10:00:00Z" }));
  add(book, rec("sell", 50, { marketPriceEur: 60 })); // -20 today
  assert.equal(loss(book, { "EUNL.DE": series(100, 100) }).resultEur, -20);
  assert.equal(loss(book, { "EUNL.DE": series(100, 94) }).blocked, false); // -20 - 9
  const at = loss(book, { "EUNL.DE": series(100, 92) }); // -20 - 12
  assert.deepEqual([at.blocked, at.resultEur, at.limitEur], [true, -32, 30]);
  const exact: PaperTrade[] = [];
  add(exact, rec("buy", 50)); add(exact, rec("sell", 50, { marketPriceEur: 40 }));
  assert.deepEqual([loss(exact).resultEur, loss(exact).blocked], [-30, true]);
});

test("daily loss: yesterday's results do not count, and a grown position loses more", () => {
  const book: PaperTrade[] = [], old = { ts: "2026-12-10T10:00:00Z" };
  add(book, rec("buy", 50, old)); add(book, rec("buy", 50, old));
  add(book, rec("sell", 50, { ts: "2026-12-15T10:00:00Z", marketPriceEur: 1 }));
  assert.equal(loss(book, { "EUNL.DE": series(100, 100) }).resultEur, 0);
  assert.equal(loss(book, { "EUNL.DE": series(200, 180) }).resultEur, -10); // worth 100 now, down 10%
  assert.equal(loss(book, { "EUNL.DE": series(100, 50, "2026-12-14") }).resultEur, 0, "no session today, no move today");
});

test("daily loss: anything unknown blocks new buys", () => {
  const held: PaperTrade[] = []; add(held, rec("buy", 50));
  const soldBlind: PaperTrade[] = []; add(soldBlind, rec("buy", 50)); add(soldBlind, rec("sell", 50, { marketPriceEur: null }));
  const noEntry: PaperTrade[] = []; add(noEntry, rec("buy", 50, { marketPrice: null }));
  const ok = { "EUNL.DE": series(100, 100) };
  for (const r of [loss(held), loss(held, { "EUNL.DE": series(100, 100, "2026-12-01") }), loss(held, { "EUNL.DE": series(100, 100, "2026-12-17") }),
    loss(held, { "EUNL.DE": series(100, NaN) }), loss(soldBlind), loss(noEntry, ok), loss(held, ok, NaN), loss(held, ok, 0)])
    assert.deepEqual([r.blocked, r.resultEur], [true, null]);
  assert.equal(loss(held, ok).blocked, false);
});

// The real route. Only its edges are replaced: cookies, prices, storage and risk.
const source = readFileSync(new URL("../src/app/api/paper-trades/route.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
function api() {
  const book: PaperTrade[] = [];
  const world = { signedIn: true, historyError: null as string | null, price: 100 as number | null, currency: "EUR" as string | null, kill: false, maxEur: 50, beforeCommit: () => {} };
  const load = () => ({ durability: "durable", buyAllowed: true, revision: "1",
    risk: { killSwitch: world.kill, maxPositionEur: world.maxEur, maxPositionPct: 5, dailyLossLimitPct: 3 } });
  const closes = async () => world.price === null ? { closes: [], currency: null, priceAsOf: null, error: "HTTP 404" } :
    { closes: [100, world.price], currency: world.currency, priceAsOf: new Date().toISOString(), error: world.historyError };
  const today = new Date().toISOString().slice(0, 10);
  const mocks = {
    NextResponse: Response, cookies: () => ({ getAll: () => [] }), createHash, randomBytes, assembleSessionCookie: () => "",
    readSession: () => (world.signedIn ? { u: "me", t: "me" } : null), practiceStorage: "memory", readPractice: async () => book, originAllowed: () => true,
    rateLimit: () => ({ ok: true }), loadRiskState: load, riskRecheckVeto, logActivity: () => {}, validTicker, findInstrument, estimateCosts,
    fetchCloses: closes, priceIsStale, sessionHistory, openLots, openPositions, MAX_HELD_SYMBOLS_ASSESSED, paperBookFingerprint, assessDailyLoss,
    eurPerUnit: async (c: string | null) => (c === "EUR" ? 1 : null),
    openCloses: async () => (world.price === null ? {} : Object.fromEntries(openLots(book).map((l) =>
      [l.trade.ticker, { dates: ["2000-01-01", today], closes: [100, world.price!] }]))),
    savePractice: async (t: PaperTrade, owner: string, cap: number, price: number | undefined, allowed: (b: PaperTrade[]) => Promise<boolean | "book_changed">) => {
      world.beforeCommit();
      const verdict = await allowed(book);
      return verdict === true ? appendPractice(book, t, owner, 500, cap, price) : verdict || "risk_changed";
    },
  };
  const handlers = {} as { GET(): Promise<Response>; POST(r: Request): Promise<Response> };
  runInNewContext(outputText, { exports: handlers, require: () => mocks, process: { env: {} }, Date, fetch: () => assert.fail("no network") });
  let key = 0;
  const post = async (side: string, amount_eur: number, idempotency_key = `r${++key}`, ticker = "EUNL.DE") => {
    const res = await handlers.POST(new Request("http://localhost/api/paper-trades", {
      method: "POST", body: JSON.stringify({ ticker, side, amount_eur, confirm_understand: true, idempotency_key }) }));
    return { status: res.status, body: await res.json() };
  };
  return { book, world, post, get: async () => (await handlers.GET()).json() };
}

test("route: buy, close with a result, and see the position go", async () => {
  const { world, post, get } = api();
  assert.equal((await post("buy", 50)).body.status, "recorded");
  assert.deepEqual((await get()).positions, [{ ticker: "EUNL.DE", openEur: 50 }]);
  world.price = 110;
  const sold = await post("sell", 50);
  assert.equal(sold.status, 200);
  assert.ok(sold.body.trade.realizedEur > 4 && sold.body.trade.realizedEur < 5, "10% of 50 less estimated costs");
  assert.match(sold.body.message, /Result after estimated costs: \+€4\.\d\d/);
  assert.deepEqual((await get()).positions, []);
  assert.equal((await post("sell", 1)).body.error, "nothing_to_close");
});

test("route: the loss limit stops buys but never traps a position; the kill-switch stops both", async () => {
  const { world, post } = api();
  for (let i = 0; i < 4; i++) await post("buy", 50);
  world.price = 80; // -40 on 200, past -30
  const refused = await post("buy", 1);
  assert.deepEqual([refused.body.error, refused.status], ["daily_loss_limit", 403]);
  world.maxEur = 1; // a lowered size limit must not block closing either
  assert.equal((await post("sell", 100)).status, 200);
  assert.equal((await post("buy", 1)).body.error, "daily_loss_limit", "a realised loss still counts today");
  world.kill = true;
  assert.equal((await post("sell", 100)).body.error, "kill_switch_on");
});

test("route: no price means no record, but a retry of a recorded ticket still answers duplicate", async () => {
  const { book, world, post } = api();
  await post("buy", 50, "same");
  world.price = null;
  assert.equal((await post("buy", 50, "same")).body.status, "duplicate");
  for (const side of ["buy", "sell"]) assert.equal((await post(side, 10)).body.error, "price_unavailable");
  world.price = 100; world.currency = "XXX";
  assert.equal((await post("buy", 10)).body.error, "price_unavailable");
  assert.equal(book.length, 1);
});

test("route: a guest cannot close, or learn about, another guest's position", async () => {
  const { book, world, post, get } = api();
  world.signedIn = false;
  assert.equal((await post("buy", 50)).body.status, "recorded");
  const r = await post("sell", 10);
  assert.deepEqual([r.status, r.body.error], [403, "sign_in_to_close"]);
  assert.doesNotMatch(JSON.stringify(r.body), /50/);
  assert.deepEqual((await get()).positions, []);
  assert.equal(book.length, 1);
});

test("route: guests cannot use up the symbol slots signed-in practice needs", async () => {
  const { world, post } = api();
  world.signedIn = false;
  const symbols = ["EUNL.DE", "SXR8.DE", "EXSA.DE", "CAC.PA", "AI.PA"];
  for (const s of symbols) assert.equal((await post("buy", 1, `g-${s}`, s)).body.status, "recorded");
  assert.equal((await post("buy", 1, "g6", "SAP.DE")).body.error, "guest_limit");
  assert.equal((await post("buy", 1, "g7", "AI.PA")).body.status, "recorded");
  world.signedIn = true;
  assert.equal((await post("buy", 1, "m1", "SAP.DE")).body.status, "recorded");
});

test("route: one symbol the risk checks cannot assess is refused, not left to block everyone", async () => {
  const { book, world, post } = api();
  world.historyError = "too few bars";
  assert.equal((await post("buy", 10)).body.error, "price_unavailable");
  world.historyError = null;
  assert.equal((await post("buy", 10, "x1", "ZZZZ")).body.error, "not_assessable");
  for (let i = 0; i < MAX_HELD_SYMBOLS_ASSESSED; i++) add(book, rec("buy", 1, { ticker: `S${i}`, ts: new Date().toISOString() }));
  assert.equal((await post("buy", 10)).body.error, "not_assessable");
  world.historyError = "too few bars"; // still sellable
  add(book, rec("buy", 10), createHash("sha256").update("me").digest("hex"));
  assert.equal((await post("sell", 10)).body.status, "recorded");
});

test("route: a book that changed while the ticket was checked is not bought into", async () => {
  const { book, world, post } = api();
  world.beforeCommit = () => { book.push(rec("buy", 5)); world.beforeCommit = () => {}; };
  const r = await post("buy", 50);
  assert.deepEqual([r.status, r.body.error], [409, "book_changed"]);
});

test("a closed position no longer counts against concentration", () => {
  const book: PaperTrade[] = [];
  add(book, rec("buy", 50)); add(book, rec("sell", 50));
  const dates: string[] = [], closes: number[] = [];
  for (let d = Date.parse(`${DAY}T00:00:00Z`), i = 0; closes.length < 300; d -= 86_400_000)
    if (![0, 6].includes(new Date(d).getUTCDay())) { dates.unshift(new Date(d).toISOString().slice(0, 10)); closes.unshift(200 - i++ * 0.1); }
  const gate = (paperTrades: PaperTrade[]) => evaluateConcentrationGate({ candidateSymbol: "EUNL.DE", amountEur: 50, paperTrades, maxPositionPct: 5,
    asOf: DAY, closesBySymbol: { "EUNL.DE": { dates, closes } }, benchmarkCloses: { dates, closes } });
  assert.equal(gate(book.slice(0, 1)).vetoed, true);
  assert.equal(gate(book).vetoed, false);
});

test("currency rates: pence are a hundredth of a pound, and an unknown currency has no rate", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    const now = Math.floor(Date.now() / 1000), close = Array(40).fill(String(url).includes("EURGBP") ? 0.8 : 1.25);
    return Response.json({ chart: { error: null, result: [{ meta: { currency: "USD" }, timestamp: close.map((_, i) => now - (40 - i) * 86400), indicators: { quote: [{ close }] } }] } });
  }) as typeof fetch;
  try {
    assert.equal(await eurPerUnit("EUR"), 1);
    assert.equal(await eurPerUnit("USD"), 0.8);
    assert.equal(await eurPerUnit("GBp"), 0.0125);
    for (const c of [null, "", "euro"]) assert.equal(await eurPerUnit(c), null);
    const book: PaperTrade[] = []; add(book, rec("buy", 50));
    assert.equal((await openCloses(book))["EUNL.DE"].closes.length, 40);
  } finally { globalThis.fetch = real; }
});
