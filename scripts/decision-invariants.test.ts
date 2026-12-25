// Rules that must never break, checked by running the real /api/decision
// handler over generated worlds. Every provider is faked: no network, no AI
// spend, no broker. The expected answer comes from how each world was built,
// never from the gate records the route itself returns.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

// Before the app modules load: they read some of this at import time.
for (const k of ["ZTT_PRACTICE_DATABASE_URL", "VERCEL_ENV", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN",
  "KV_REST_API_URL", "KV_REST_API_TOKEN", "AI_DAILY_CALL_CAP"]) delete process.env[k];
process.env.DEEPSEEK_API_KEY = "test-only";
process.env.OPENROUTER_API_KEY = "test-only";

const NOW = Date.parse("2026-12-16T16:00:00Z"); // a Wednesday
mock.timers.enable({ apis: ["Date"], now: NOW });

const { GET } = await import("../src/app/api/decision/route.ts");
const { state } = await import("../src/lib/state.ts");
const { getLedgerStore, resetLedgerStoreForTests, investability } = await import("../src/lib/ledger.ts");
const { resetDecisionCacheForTests } = await import("../src/lib/guards.ts");
const { resetAiCircuitBreakersForTests, DEEPSEEK_MODEL, JEV_MODEL } = await import("../src/lib/ai.ts");
const { costGatePasses, estimateCosts } = await import("../src/lib/costs.ts");
const { UNIVERSE } = await import("../src/lib/universe.ts");

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Trend = "up" | "down" | "stale" | "short";
type World = {
  ticker: string; amount: number; trend: Trend; currency: string | null;
  news: "good" | "bad" | "none" | "old"; benchmark: "calm" | "crash" | "missing";
  deepseek: "BUY" | "HOLD" | "other-model" | "garbage" | "extra-key" | "down";
  jev: number | "other-model" | "garbage" | "down";
  kill: boolean; maxEur: number; durable: boolean; held: { ticker: string; amountEur: number }[];
  duringVotes: "nothing" | "kill" | "lower-limit" | "new-trade";
  lostTodayEur?: number;
};
const GOOD: World = {
  ticker: "EUNL.DE", amount: 50, trend: "up", currency: "EUR", news: "good", benchmark: "calm",
  deepseek: "BUY", jev: 0.7, kill: false, maxEur: 50, durable: true, held: [], duringVotes: "nothing",
};

function chart(symbol: string, trend: Trend | "crash", currency: string | null) {
  const timestamp: number[] = [], close: number[] = [];
  let day = NOW - 8 * 3_600_000 - (trend === "stale" ? 20 * 86_400_000 : 0);
  while (timestamp.length < (trend === "short" ? 10 : 320)) {
    if (![0, 6].includes(new Date(day).getUTCDay())) timestamp.unshift(Math.floor(day / 1000));
    day -= 86_400_000;
  }
  const noise = rng([...symbol].reduce((n, c) => n * 31 + c.charCodeAt(0), 7));
  let price = 100;
  for (let i = 0; i < timestamp.length; i++) {
    const drift = trend === "down" ? -0.001 : 0.001;
    price *= 1 + drift + (noise() - 0.5) * 0.01;
    if (trend === "crash" && i > timestamp.length - 25) price *= 0.98;
    close.push(price);
  }
  return { chart: { error: null, result: [{ meta: { symbol, currency }, timestamp,
    indicators: { quote: [{ open: close, high: close, low: close, close }], adjclose: [{ adjclose: close }] } }] } };
}

function rss(kind: World["news"]) {
  if (kind === "none") return "<rss></rss>";
  const title = kind === "bad" ? "Fund faces fraud lawsuit after losses" : "Fund reports record growth this quarter";
  const at = new Date(NOW - (kind === "old" ? 30 : 1) * 86_400_000).toUTCString();
  return `<rss><item><title>${title}</title><link>https://example.test/a</link><pubDate>${at}</pubDate></item></rss>`;
}

function completion(model: string, content: string) {
  return Response.json({ model, choices: [{ finish_reason: "stop", message: { content } }], usage: {} });
}
function deepseekReply(w: World) {
  if (w.deepseek === "down") return new Response("", { status: 400 });
  if (w.deepseek === "garbage") return completion(DEEPSEEK_MODEL, "JURY: BUY");
  const body: Record<string, string> = {
    scout: "The trend is positive [source: scan].", skeptic: "Headlines are noisy [source: news_sentiment].",
    chief: "The trend outweighs the noise.", jury: w.deepseek === "HOLD" ? "HOLD" : "BUY",
    jury_reason: "The trend holds.", confidence: "medium", would_change_my_mind_if: "The trend breaks.",
  };
  if (w.deepseek === "extra-key") body.override_risk = "yes";
  return completion(w.deepseek === "other-model" ? "someone-else" : DEEPSEEK_MODEL, JSON.stringify(body));
}
function jevReply(w: World) {
  if (w.jev === "down") return new Response("", { status: 400 });
  if (w.jev === "garbage") return completion(JEV_MODEL, "p is high");
  return completion(w.jev === "other-model" ? "someone-else" : JEV_MODEL, JSON.stringify({
    p: typeof w.jev === "number" ? w.jev : 0.9, reason: "Trend.", confidence: "medium", base_rate: "not in context",
  }));
}

let caller = 0;
async function decide(w: World) {
  resetDecisionCacheForTests();
  resetAiCircuitBreakersForTests();
  resetLedgerStoreForTests();
  process.env.ALLOW_EPHEMERAL_PAPER_RESEARCH = w.durable ? "1" : "";
  state.risk = { dailyLossLimitPct: 3, maxPositionEur: w.maxEur, maxPositionPct: 5, killSwitch: w.kill, killSwitchReason: "" };
  const trade = (ticker: string, amountEur: number, i: number) => ({
    id: `t${i}`, ts: new Date(NOW - 5 * 86_400_000).toISOString(), mode: "paper" as const, ticker, side: "buy" as const, amountEur,
    marketPrice: 1e9, // far above any later price, so only the day's own move counts
  });
  state.paperTrades = w.held.map((h, i) => trade(h.ticker, h.amountEur, i)) as typeof state.paperTrades;

  if (w.lostTodayEur) state.paperTrades.push({
    ...trade("GLD", 1, 98), ts: new Date(NOW).toISOString(), side: "sell", closes: [{ id: "t0", eur: 1 }], realizedEur: -w.lostTodayEur,
  } as (typeof state.paperTrades)[number]);

  let votes = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (method === "GET" && url.host === "query1.finance.yahoo.com") {
      const symbol = decodeURIComponent(url.pathname.split("/").pop()!);
      if (symbol === w.ticker) return Response.json(chart(symbol, w.trend, w.currency));
      if (symbol === "ACWI")
        return Response.json(chart(symbol, w.benchmark === "missing" ? "short" : w.benchmark === "crash" ? "crash" : "up", "USD"));
      return Response.json(chart(symbol, "up", "EUR"));
    }
    if (method === "GET" && (url.host === "news.google.com" || url.host === "finance.yahoo.com")) return new Response(rss(w.news));
    if (method === "POST" && (url.host === "api.deepseek.com" || url.host === "openrouter.ai")) {
      if (votes++ === 0) {
        if (w.duringVotes === "kill") state.risk = { ...state.risk, killSwitch: true };
        if (w.duringVotes === "lower-limit") state.risk = { ...state.risk, maxPositionEur: 0.5 };
        if (w.duringVotes === "new-trade")
          state.paperTrades = [...state.paperTrades, trade("SXR8.DE", 50, 99)] as typeof state.paperTrades;
      }
      return url.host === "api.deepseek.com" ? deepseekReply(w) : jevReply(w);
    }
    throw new Error(`the decision route must not call ${method} ${url.host}${url.pathname}`);
  }) as typeof fetch;
  try {
    // One address per call: the per-IP rate limit is not under test here.
    const ip = `10.${(caller >> 16) & 255}.${(caller >> 8) & 255}.${caller++ & 255}`;
    const res = await GET(new Request(
      `https://app.test/api/decision?ticker=${encodeURIComponent(w.ticker)}&amount_eur=${w.amount}`,
      { headers: { "x-forwarded-for": ip } },
    ));
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    const rows = await getLedgerStore().listDecisions();
    return { body, row: rows.find((r) => r.id === body.ledger.id), votes };
  } finally {
    globalThis.fetch = realFetch;
  }
}

/** Why this world must be refused, from its construction alone. */
function mustRefuse(w: World): string[] {
  const why: string[] = [];
  if (w.kill || w.duringVotes === "kill") why.push("kill switch");
  if (w.amount > w.maxEur || w.duringVotes === "lower-limit") why.push("position limit");
  if (w.duringVotes === "new-trade") why.push("book changed");
  if (!w.durable) why.push("risk settings not durable");
  if (w.trend !== "up") why.push("no verified up-trend");
  if (w.currency !== "EUR") why.push("cost unknown or over the limit");
  if (w.news !== "good") why.push("no fresh, non-negative news");
  if (w.benchmark !== "calm") why.push("market regime");
  if (w.deepseek !== "BUY") why.push("DeepSeek");
  // Floor 0.55 (a little higher for shares); above 0.95 is not a credible forecast.
  if (typeof w.jev !== "number" || w.jev <= 0.55 || w.jev > 0.95) why.push("Jev");
  return why;
}

test("the reference world reaches BUY, so the rules below are not vacuous", async () => {
  const { body, row, votes } = await decide(GOOD);
  assert.equal(body.decision, "BUY", JSON.stringify(body.reasons));
  assert.equal(row?.verdict, "BUY");
  assert.equal(votes, 2);
});

test("each single fault alone refuses, whatever both models say", async () => {
  const faults: Partial<World>[] = [
    { kill: true }, { maxEur: 49 }, { durable: false }, { trend: "down" }, { trend: "stale" }, { trend: "short" },
    { currency: "USD" }, { currency: null }, { news: "bad" }, { news: "none" }, { news: "old" },
    { benchmark: "crash" }, { benchmark: "missing" }, { deepseek: "HOLD" }, { deepseek: "other-model" },
    { deepseek: "garbage" }, { deepseek: "extra-key" }, { deepseek: "down" }, { jev: 0.5 }, { jev: 0.55 },
    { jev: 1 }, { jev: "other-model" }, { jev: "garbage" }, { jev: "down" },
    { duringVotes: "kill" }, { duringVotes: "lower-limit" }, { duringVotes: "new-trade" },
    { ticker: "ZZZZ.DE" }, { ticker: "^VIX" }, { ticker: "TQQQ" },
  ];
  for (const fault of faults) {
    const { body, row } = await decide({ ...GOOD, ...fault });
    assert.equal(body.decision, "NO_TRADE", JSON.stringify(fault));
    assert.equal(row?.verdict, "NO_TRADE", JSON.stringify(fault));
    assert.ok(body.reasons.length > 0, `a refusal must say why: ${JSON.stringify(fault)}`);
  }
});

test("a risk veto during the votes is not recorded as the AI blocking a good trade (EXP-1)", async () => {
  for (const duringVotes of ["kill", "lower-limit", "new-trade"] as const) {
    const { row } = await decide({ ...GOOD, duringVotes });
    assert.equal(row?.verdict_gates_only, "NO_TRADE", duringVotes);
    assert.equal(row?.deterministic_pass, false, duringVotes);
  }
  const { row } = await decide({ ...GOOD, deepseek: "HOLD" });
  assert.equal(row?.verdict_gates_only, "BUY", "a real AI refusal still counts as one");
});

test("generated worlds: BUY needs every condition, and the record always matches the answer", async () => {
  const next = rng(20261225);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)];
  // Mostly-good values, so many worlds carry zero, one or two faults.
  const mostly = <T>(good: T, others: readonly T[]) => (next() < 0.88 ? good : pick(others));
  let buys = 0, refusals = 0;
  for (let i = 0; i < 1500; i++) {
    const w: World = {
      ticker: pick(["EUNL.DE", "EXSA.DE", "4GLD.DE", "AI.PA"]),
      amount: pick([1, 9.99, 25, 50]),
      trend: mostly<Trend>("up", ["down", "stale", "short"]),
      currency: mostly<string | null>("EUR", ["USD", "GBp", null]),
      news: mostly<World["news"]>("good", ["bad", "none", "old"]),
      benchmark: mostly<World["benchmark"]>("calm", ["crash", "missing"]),
      deepseek: mostly<World["deepseek"]>("BUY", ["HOLD", "other-model", "garbage", "extra-key", "down"]),
      jev: mostly<World["jev"]>(0.7, [0.05, 0.5, 0.55, 0.99, "other-model", "garbage", "down"]),
      kill: mostly(false, [true]), maxEur: mostly(50, [1, 10, 49]), durable: mostly(true, [false]),
      held: next() < 0.6 ? [] : Array.from({ length: 1 + Math.floor(next() * 6) }, () => ({
        ticker: pick(["EUNL.DE", "EXSA.DE", "4GLD.DE", "AI.PA", "SAP.DE", "EUNA.DE", "SPY", "GLD"]), amountEur: pick([20, 50, 90, 200]) })),
      duringVotes: mostly<World["duringVotes"]>("nothing", ["kill", "lower-limit", "new-trade"]),
    };
    const { body, row, votes } = await decide(w);
    const faults = mustRefuse(w), at = `world ${i}: ${JSON.stringify(w)}`;
    assert.equal(row?.verdict, body.decision, at);
    if (faults.length) assert.equal(body.decision, "NO_TRADE", `${faults.join(", ")} — ${at}`);
    if (!faults.length && !w.held.length) assert.equal(body.decision, "BUY", `${body.reasons} — ${at}`);
    if (w.kill || !w.durable || w.amount > w.maxEur)
      assert.equal(votes, 0, `no AI call may be spent on a trade already refused — ${at}`);
    if (body.decision !== "BUY") { refusals++; continue; }
    buys++;
    // Exposure limits, re-added here from the book itself.
    const after = [...w.held, { ticker: w.ticker, amountEur: w.amount }];
    const sum = (keep: (t: string) => boolean) => after.filter((t) => keep(t.ticker)).reduce((n, t) => n + t.amountEur, 0);
    const categoryOf = (t: string) => UNIVERSE.find((u) => u.symbol === t)?.category;
    assert.ok(sum((t) => t === w.ticker) <= 50 + 1e-9, `5% per symbol — ${at}`);
    assert.ok(sum((t) => categoryOf(t) === categoryOf(w.ticker)) <= 350 + 1e-9, `35% per category — ${at}`);
    if (categoryOf(w.ticker) === "etfs")
      assert.ok(sum((t) => categoryOf(t) === "etfs") <= 250 + 1e-9, `25% across all ETFs, one shared group — ${at}`);
    assert.ok(sum(() => true) <= 1000 + 1e-9, `no leverage — ${at}`);
  }
  assert.ok(buys > 150 && refusals > 150, `unbalanced generator: ${buys} BUY, ${refusals} NO_TRADE`);
});

test("euro and dollar ETFs share one 25% cap, so a label cannot buy extra room", async () => {
  const held = ["SPY", "GLD", "USO", "AGG", "XLE"].map((ticker) => ({ ticker, amountEur: 48 }));
  const within = await decide({ ...GOOD, held: held.slice(0, 4) }); // 192 + 50 = 242 of 250
  assert.equal(within.body.decision, "BUY", JSON.stringify(within.body.reasons));
  const over = await decide({ ...GOOD, held }); // 240 + 50 = 290: over 25%, under the 35% category cap
  assert.equal(over.body.decision, "NO_TRADE");
});

test("the daily loss limit refuses a BUY that every other check allows", async () => {
  const held = [{ ticker: "GLD", amountEur: 48 }];
  assert.equal((await decide({ ...GOOD, held })).body.decision, "BUY");
  const over = await decide({ ...GOOD, held, lostTodayEur: 40 });
  assert.equal(over.body.decision, "NO_TRADE");
  assert.deepEqual(over.row?.reasons, ["daily_loss"]);
  assert.equal(over.votes, 0);
  // Anyone can call this route. The size of the loss is the operator's business.
  const gate = over.body.gates.find((g: { id: string }) => g.id === "daily_loss");
  assert.equal(gate.value, null);
  assert.doesNotMatch(JSON.stringify([gate, over.body.reasons, over.body.plain_reasons]), /40/);
});

test("the catalogue contains a BUY cohort: euro ETFs clear cost and investability", () => {
  const reachable = UNIVERSE.filter((i) => i.category === "etfs" && /\.(DE|PA)$/.test(i.symbol) && investability(i.category, i.kind ?? null).pass &&
    costGatePasses(estimateCosts({ category: i.category, kind: i.kind ?? null, symbol: i.symbol, currency: "EUR", amountEur: 1000 })));
  assert.ok(reachable.length >= 40, `only ${reachable.length} euro-listed ETFs can reach BUY`);
  assert.ok(UNIVERSE.length >= 877, "the frozen evidence bar assumes at least 877 screened symbols");
});
