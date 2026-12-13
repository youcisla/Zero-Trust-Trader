// Measurement ledger core: row building, counterfactuals, plain
// reasons, stores (ephemeral + mocked Redis REST), evidence summary,
// outcome marking, CSV export, cron auth.
import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateCosts } from "../src/lib/costs.ts";
import {
  buildDecisionRow,
  buildPlainReasons,
  computeOutcome,
  counterfactuals,
  createEphemeralStore,
  createRedisStore,
  decisionsToCsv,
  evidenceSummary,
  getLedgerStore,
  hasCronAuth,
  investability,
  ledgerConfigBooleans,
  markOutcomes,
  plainReasonForGate,
  resetLedgerStoreForTests,
  resolveLedgerStoreConfig,
  type DailyBar,
  type DecisionRow,
  type GateRecord,
} from "../src/lib/ledger.ts";

function gate(id: string, status: GateRecord["status"]): GateRecord {
  return {
    id,
    name: id,
    applicable: status !== "not_applicable",
    status,
    value: null,
    threshold: null,
    detail: `${id} detail`,
    plain: plainReasonForGate({ id, status }),
  };
}

function makeRow(over: Partial<Parameters<typeof buildDecisionRow>[0]> = {}): DecisionRow {
  const cost = estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 1000 });
  return buildDecisionRow({
    symbol: "IWDA.AS",
    category: "etfs",
    kind: null,
    selected_strategy_id: "test",
    amount_eur: 50,
    measurement_notional_eur: 1000,
    price_at_decision: 100,
    price_as_of: "2026-12-01T00:00:00.000Z",
    currency: "EUR",
    bars: 252,
    gates: [gate("scan", "pass"), gate("fundamentals", "not_applicable"), gate("cost", "pass")],
    deterministic_pass: true,
    deepseek: { verdict: "BUY", model: "deepseek-chat", prompt_version: "v-test", text_sha256: null },
    jev: {
      verdict: "run", model: "typesafe/jev-1.14", prompt_version: "v-test",
      p: 0.7, p_min: 0.55, base_rate_in_context: "not in context",
      event_definition: "price up more than 5% in the next 30 calendar days",
    },
    verdict: "BUY",
    cost_paper: estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 50 }),
    cost_measurement: cost,
    context_sha256: "abc",
    news: { total: 3, sentiment: 1, headlines_sha256: "def" },
    fundamentals_status: "not_applicable",
    durability: "ephemeral",
    created_at: "2026-12-01T12:00:00.000Z",
    ...over,
  });
}

test("investability: measured-only categories and kinds cannot BUY", () => {
  for (const cat of ["indices", "forex", "commodities", "bonds"])
    assert.equal(investability(cat, null).pass, false, cat);
  for (const cat of ["companies", "etfs", "crypto"])
    assert.equal(investability(cat, null).pass, true, cat);
  assert.equal(investability("crypto", "meme-coin").pass, false);
  assert.equal(investability("etfs", "leveraged-inverse-vol-etf").pass, false);
  assert.equal(investability("bonds", "yield").pass, false);
  assert.equal(investability("nonsense", null).pass, false);
  assert.match(investability("indices", null).plain, /measurement only/);
});

test("counterfactuals: gates-only vs +DeepSeek vs +Jev vs full", () => {
  assert.deepEqual(counterfactuals(true, true, true), {
    gates_only: "BUY", gates_deepseek: "BUY", gates_jev: "BUY", full: "BUY",
  });
  assert.deepEqual(counterfactuals(true, false, true), {
    gates_only: "BUY", gates_deepseek: "NO_TRADE", gates_jev: "BUY", full: "NO_TRADE",
  });
  assert.deepEqual(counterfactuals(false, true, true), {
    gates_only: "NO_TRADE", gates_deepseek: "NO_TRADE", gates_jev: "NO_TRADE", full: "NO_TRADE",
  });
});

test("buildDecisionRow: N/A is not a failure; reasons are failed gate ids", () => {
  const row = makeRow();
  assert.equal(row.verdict_gates_only, "BUY");
  assert.deepEqual(row.reasons, []);
  assert.match(row.plain_reasons[0], /paper-trading suggestion/);
  const noTrade = makeRow({
    verdict: "NO_TRADE",
    deterministic_pass: false,
    gates: [gate("scan", "fail"), gate("fundamentals", "not_applicable"), gate("jev", "not_run")],
    deepseek: { verdict: "not_run", model: "m", prompt_version: "v", text_sha256: null },
    jev: { verdict: "not_run", model: "m", prompt_version: "v", p: null, p_min: 0.55, base_rate_in_context: null, event_definition: "e" },
  });
  assert.deepEqual(noTrade.reasons, ["scan"]);
  assert.equal(noTrade.verdict_gates_only, "NO_TRADE");
  assert.match(noTrade.plain_reasons[0], /price trend/);
});

test("plain reasons: every gate status has human text, no snake_case", () => {
  for (const id of ["scan", "fundamentals", "news", "risk", "investability", "cost", "deepseek", "jev"])
    for (const status of ["pass", "fail", "not_applicable", "not_run", "unknown"] as const) {
      const plain = plainReasonForGate({ id, status });
      assert.ok(plain.length > 10, `${id}/${status}`);
      assert.doesNotMatch(plain, /[a-z]+_[a-z]+/, `${id}/${status}: ${plain}`);
    }
  assert.match(buildPlainReasons([gate("cost", "fail")], "NO_TRADE")[0], /costs/);
});

test("ephemeral store: idempotent, capped with dropped count surfaced", async () => {
  const store = createEphemeralStore({ decisions: 2, outcomes: 2 });
  const a = makeRow({ id: "dec_a" });
  assert.equal((await store.appendDecision(a)).ok, true);
  assert.equal((await store.appendDecision(a)).duplicate, true);
  await store.appendDecision(makeRow({ id: "dec_b" }));
  await store.appendDecision(makeRow({ id: "dec_c" }));
  const rows = await store.listDecisions();
  assert.deepEqual(rows.map((r) => r.id), ["dec_c", "dec_b"]); // newest first, oldest dropped
  const health = store.health();
  assert.equal(health.mode, "ephemeral");
  assert.equal(health.dropped_decisions, 1);
  assert.ok(health.instance_id && health.since);
  assert.match(health.note, /resets/);
});

test("redis store: REST command shape, duplicate id, HTTP error => ok:false", async () => {
  const calls: unknown[] = [];
  const seen = new Set<string>();
  const storedRows: string[] = [];
  const fakeFetch = (async (_url: string, init: { body: string }) => {
    const args = JSON.parse(init.body) as string[];
    calls.push(args);
    if (args[0] === "EVAL") {
      // Atomic Lua append: args = EVAL, script, 2, idsKey, listKey, id, row
      const isNew = !seen.has(args[5]);
      if (isNew) { seen.add(args[5]); storedRows.unshift(args[6]); }
      return { ok: true, json: async () => ({ result: isNew ? 1 : 0 }) };
    }
    if (args[0] === "LRANGE") return { ok: true, json: async () => ({ result: storedRows }) };
    return { ok: true, json: async () => ({ result: 1 }) };
  }) as unknown as typeof fetch;
  const store = createRedisStore("https://example.upstash.io", "tok", fakeFetch);
  const row = makeRow({ id: "dec_x" });
  assert.equal((await store.appendDecision(row)).ok, true);
  assert.equal((await store.appendDecision(row)).duplicate, true);
  assert.equal((calls[0] as string[])[0], "EVAL");
  assert.equal((calls[0] as string[])[3], "ztt:ledger:v2:ids");
  assert.equal((calls[0] as string[])[5], "dec_x");
  assert.equal(store.health().mode, "durable");

  const failing = createRedisStore("https://example.upstash.io", "tok", (async () => ({
    ok: false, status: 500, json: async () => ({}),
  })) as unknown as typeof fetch);
  const res = await failing.appendDecision(makeRow({ id: "dec_y" }));
  assert.equal(res.ok, false);
  assert.match(res.error ?? "", /500|ambiguous/);
});

const bars = (start: string, closes: number[]): DailyBar[] =>
  closes.map((close, i) => {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), open: close, close, adjClose: close };
  });

test("computeOutcome: entry-day adjclose basis, benchmark excess, net of cost", () => {
  const row = makeRow(); // decided 2026-12-01, price 100, EUR ETF, cost 15bps
  // Bars from 2026-12-01: entry is 12-02 (first bar after decision date).
  // Basis is adjclose-to-adjclose, NOT a next-open fill: entry_open is
  // reference only, so a wild entry open must not move the return.
  const asset = bars("2026-12-01", Array.from({ length: 30 }, (_, i) => 100 + i));
  asset[1] = { ...asset[1], open: 999 };
  const bench = bars("2026-12-01", Array.from({ length: 30 }, () => 50));
  const fxFlat = bars("2026-12-01", Array.from({ length: 30 }, () => 1.1));
  const out = computeOutcome(row, 21, asset, bench, fxFlat);
  assert.ok(out);
  assert.equal(out.entry_date, "2026-12-02");
  assert.equal(out.exit_date, "2026-12-23"); // entry + 21 bars
  assert.equal(out.entry_close_adj, 101);
  assert.equal(out.entry_open, 999); // recorded, unused
  assert.ok(Math.abs((out.raw_return ?? 0) - (122 / 101 - 1)) < 1e-9);
  assert.equal(out.benchmark_symbol, "ACWI");
  assert.equal(out.benchmark_return, 0);
  assert.ok(Math.abs((out.net_excess_return ?? 0) - ((out.excess_return ?? 0) - 0.0015)) < 1e-9);
  // Jev event: first bar >= 2026-12-31 does not exist in 30 bars from 12-01 (ends 12-30)
  assert.equal(out.jev_event, null);
  const longer = bars("2026-12-01", Array.from({ length: 40 }, (_, i) => 100 + i));
  assert.equal(computeOutcome(row, 21, longer, bench, fxFlat)?.jev_event, true); // adjclose 130 (12-31) vs 100 (12-01) > +5%
});

test("computeOutcome: not due => null; non-EUR/USD => honest null excess", () => {
  const row = makeRow();
  const asset = bars("2026-12-01", [100, 101, 102]);
  assert.equal(computeOutcome(row, 21, asset, [], []), null);
  const gbp = makeRow({ currency: "GBP", category: "companies", symbol: "SHEL.L" });
  const many = bars("2026-12-01", Array.from({ length: 30 }, (_, i) => 100 + i));
  const fxFlat = bars("2026-12-01", Array.from({ length: 30 }, () => 1.1));
  const out = computeOutcome(gbp, 5, many, many, fxFlat);
  assert.ok(out);
  assert.equal(out.excess_return, null); // asset leg not EUR-convertible in v1
  assert.match(out.unavailable_reason ?? "", /fx_not_supported_v1/);
  assert.ok(out.raw_return != null);
  // ...but the ACWI benchmark leg is still recorded EUR-converted
  // (flat FX here, so it equals the USD benchmark return 106/101-1).
  assert.ok(Math.abs((out.benchmark_return ?? 0) - (106 / 101 - 1)) < 1e-9);
});

test("computeOutcome: EUR instrument still converts USD ACWI benchmark to EUR (review blocker)", () => {
  const row = makeRow(); // EUR ETF, decided 2026-12-01
  const asset = bars("2026-12-01", Array.from({ length: 30 }, () => 100)); // flat in EUR
  const bench = bars("2026-12-01", Array.from({ length: 30 }, () => 50)); // flat in USD
  // EURUSD=X: 1.10 at entry (12-02, idx 1) -> 1.21 at exit (12-23, idx 22):
  // EUR strengthened 10%, so the flat USD benchmark lost 1 - 1.10/1.21 in EUR.
  const fx = bars("2026-12-01", Array.from({ length: 30 }, (_, i) => (i >= 22 ? 1.21 : 1.1)));
  const out = computeOutcome(row, 21, asset, bench, fx);
  assert.ok(out);
  assert.equal(out.raw_return, 0);
  assert.ok(Math.abs((out.benchmark_return ?? 0) - (1.1 / 1.21 - 1)) < 1e-9);
  assert.ok(Math.abs((out.excess_return ?? 0) - (1 - 1.1 / 1.21)) < 1e-9);
  assert.equal(out.unavailable_reason, null);
  // Missing FX must null the benchmark/excess, never fall back to the
  // unconverted USD benchmark return.
  const noFx = computeOutcome(row, 21, asset, bench, []);
  assert.ok(noFx);
  assert.equal(noFx.benchmark_return, null);
  assert.equal(noFx.excess_return, null);
  assert.match(noFx.unavailable_reason ?? "", /fx_unavailable/);
});

test("computeOutcome: USD instrument and ACWI benchmark both EUR-converted", () => {
  const row = makeRow({ currency: "USD", category: "companies", symbol: "AAPL" });
  const asset = bars("2026-12-01", Array.from({ length: 30 }, () => 100));
  const bench = bars("2026-12-01", Array.from({ length: 30 }, () => 50));
  const fx = bars("2026-12-01", Array.from({ length: 30 }, (_, i) => (i >= 22 ? 1.21 : 1.1)));
  const out = computeOutcome(row, 21, asset, bench, fx);
  assert.ok(out);
  // Both legs flat in USD, both worth 1.10/1.21-1 in EUR: excess 0.
  assert.ok(Math.abs((out.raw_return ?? 0) - (1.1 / 1.21 - 1)) < 1e-9);
  assert.ok(Math.abs((out.excess_return ?? 0)) < 1e-9);
});

test("computeOutcome: Jev event on adjclose basis, not unadjusted price_at_decision", () => {
  // price_at_decision is unadjusted (e.g. pre-split 50); adjclose series
  // is on a different scale (100 at decision). Same-basis event must
  // compare adjclose 104 vs adjclose 100 => not > +5%.
  const row = makeRow({ price_at_decision: 50 });
  const closes = Array.from({ length: 40 }, () => 100);
  closes[30] = 104; // 2026-12-31, first bar >= decision + 30 days
  const asset = bars("2026-12-01", closes);
  const bench = bars("2026-12-01", Array.from({ length: 40 }, () => 50));
  const fxFlat = bars("2026-12-01", Array.from({ length: 40 }, () => 1.1));
  assert.equal(computeOutcome(row, 21, asset, bench, fxFlat)?.jev_event, false);
  closes[30] = 106;
  assert.equal(computeOutcome(row, 21, bars("2026-12-01", closes), bench, fxFlat)?.jev_event, true);
});

test("markOutcomes: idempotent re-run marks nothing twice", async () => {
  const store = createEphemeralStore();
  await store.appendDecision(makeRow({ id: "dec_m" }));
  const asset = bars("2026-12-01", Array.from({ length: 80 }, (_, i) => 100 + i));
  const fetchBars = async () => asset;
  const first = await markOutcomes({ store, fetchBars });
  assert.equal(first.marked, 4); // 1/5/21/63
  const second = await markOutcomes({ store, fetchBars });
  assert.equal(second.marked, 0);
  assert.equal((await store.listOutcomes()).length, 4);
  const noData = createEphemeralStore();
  await noData.appendDecision(makeRow({ id: "dec_n" }));
  const skipped = await markOutcomes({ store: noData, fetchBars: async () => [] });
  assert.equal(skipped.marked, 0);
  assert.equal(skipped.skipped_unavailable, 4);
});

test("evidenceSummary: counts, Brier, n-too-small claim until n>=50", () => {
  const empty = evidenceSummary([], []);
  assert.equal(empty.n_decisions, 0);
  assert.equal(empty.jev.brier, null);
  assert.equal(empty.enough_evidence, false);
  assert.match(empty.claim, /n too small, no claim/);

  const row = makeRow({ id: "dec_e" });
  const outcome = {
    decision_id: "dec_e", symbol: row.symbol, horizon_bars: 21 as const,
    marked_at: "2027-01-01T00:00:00.000Z", entry_date: "2026-12-02", entry_open: 101,
    exit_date: "2026-12-23", exit_close_adj: 122, raw_return: 0.2,
    benchmark_symbol: "ACWI", benchmark_return: 0.01, excess_return: 0.19,
    net_excess_return: 0.1885, jev_event: true, unavailable_reason: null,
  };
  const s = evidenceSummary([row], [outcome]);
  assert.equal(s.n_buy, 1);
  assert.equal(s.ablation.counts.gates_only_buy, 1);
  assert.equal(s.ablation.resolved_21d.cohorts.full.n, 1);
  assert.ok(Math.abs((s.jev.brier ?? 0) - 0.09) < 1e-9); // (0.7-1)^2
  assert.equal(s.jev.base_rate, 1);
  assert.equal(s.enough_evidence, false);
});

test("CSV export: header, quoting, flattened cost/verdict columns", () => {
  const csv = decisionsToCsv([makeRow({ id: 'dec_"q"' })]);
  const [head, line] = csv.trim().split("\n");
  assert.match(head, /verdict_gates_only/);
  assert.match(head, /cost_measurement_bps/);
  assert.match(line, /"dec_""q"""/);
  assert.match(line, /BUY/);
});

test("cron auth: exact bearer only, no secret => never authorized", () => {
  const req = (auth?: string) =>
    new Request("https://x.test/api/ledger/export", { headers: auth ? { authorization: auth } : {} });
  assert.equal(hasCronAuth(req("Bearer s3cret"), "s3cret"), true);
  assert.equal(hasCronAuth(req("Bearer wrong"), "s3cret"), false);
  assert.equal(hasCronAuth(req(), "s3cret"), false);
  assert.equal(hasCronAuth(req("Bearer s3cret"), undefined), false);
  assert.equal(hasCronAuth(req("Bearer "), ""), false);
});

test("ledger env aliases: UPSTASH pair first, KV pair fallback, never mixed", () => {
  const upstash = {
    UPSTASH_REDIS_REST_URL: "https://upstash.example.test",
    UPSTASH_REDIS_REST_TOKEN: "upstash-token-value",
  };
  const kv = {
    KV_REST_API_URL: "https://kv.example.test",
    KV_REST_API_TOKEN: "kv-token-value",
  };
  // Neither pair (empty/whitespace counts as unset): ephemeral, no error.
  for (const env of [{}, { UPSTASH_REDIS_REST_URL: "", KV_REST_API_TOKEN: "  " }]) {
    assert.deepEqual(resolveLedgerStoreConfig(env), { kind: "ephemeral", config_error: null });
  }
  // Each complete pair alone activates durable storage.
  assert.deepEqual(resolveLedgerStoreConfig(upstash), {
    kind: "durable", source: "upstash",
    url: "https://upstash.example.test", token: "upstash-token-value",
  });
  assert.deepEqual(resolveLedgerStoreConfig(kv), {
    kind: "durable", source: "kv",
    url: "https://kv.example.test", token: "kv-token-value",
  });
  // Both complete: UPSTASH wins (explicit config beats injected alias).
  const both = resolveLedgerStoreConfig({ ...kv, ...upstash });
  assert.equal(both.kind, "durable");
  assert.equal(both.kind === "durable" && both.source, "upstash");
  assert.equal(both.kind === "durable" && both.url, "https://upstash.example.test");
  // Exactly one var of a pair, cross-pair mixes, and a complete pair
  // beside a dangling half of the other: config_error + ephemeral.
  // The error names variables only — never a URL or token value.
  const partials: Record<string, string>[] = [
    { UPSTASH_REDIS_REST_URL: upstash.UPSTASH_REDIS_REST_URL },
    { UPSTASH_REDIS_REST_TOKEN: upstash.UPSTASH_REDIS_REST_TOKEN },
    { KV_REST_API_URL: kv.KV_REST_API_URL },
    { KV_REST_API_TOKEN: kv.KV_REST_API_TOKEN },
    { UPSTASH_REDIS_REST_URL: upstash.UPSTASH_REDIS_REST_URL, KV_REST_API_TOKEN: kv.KV_REST_API_TOKEN },
    { KV_REST_API_URL: kv.KV_REST_API_URL, UPSTASH_REDIS_REST_TOKEN: upstash.UPSTASH_REDIS_REST_TOKEN },
    { ...kv, UPSTASH_REDIS_REST_URL: upstash.UPSTASH_REDIS_REST_URL },
    { ...upstash, KV_REST_API_TOKEN: kv.KV_REST_API_TOKEN },
  ];
  for (const env of partials) {
    const config = resolveLedgerStoreConfig(env);
    assert.equal(config.kind, "ephemeral", JSON.stringify(Object.keys(env)));
    assert.match(config.kind === "ephemeral" ? (config.config_error ?? "") : "", /only one of/);
    assert.doesNotMatch(
      config.kind === "ephemeral" ? (config.config_error ?? "") : "",
      /example\.test|token-value/,
    );
  }
});

test("getLedgerStore: KV alias activates durable; health exposes source, not values", () => {
  try {
    resetLedgerStoreForTests();
    const kvStore = getLedgerStore({
      KV_REST_API_URL: "https://kv.example.test",
      KV_REST_API_TOKEN: "kv-token-value",
    });
    assert.equal(kvStore.health().mode, "durable");
    assert.equal(kvStore.health().configured, true);
    assert.equal(kvStore.health().env_source, "kv");
    assert.doesNotMatch(JSON.stringify(kvStore.health()), /example\.test|token-value/);

    resetLedgerStoreForTests();
    const neither = getLedgerStore({});
    assert.equal(neither.health().mode, "ephemeral");
    assert.equal(neither.health().configured, false);
    assert.equal(neither.health().env_source, null);
    assert.equal(neither.health().config_error, null);

    resetLedgerStoreForTests();
    const mismatched = getLedgerStore({
      UPSTASH_REDIS_REST_URL: "https://upstash.example.test",
      KV_REST_API_TOKEN: "kv-token-value",
    });
    assert.equal(mismatched.health().mode, "ephemeral");
    assert.equal(mismatched.health().configured, false);
    assert.match(mismatched.health().config_error ?? "", /only one of/);
  } finally {
    resetLedgerStoreForTests();
  }
});

test("ledgerConfigBooleans: booleans + source only, no values", () => {
  assert.deepEqual(ledgerConfigBooleans({}), {
    durable_configured: false, cron_secret_configured: false, env_source: null,
  });
  assert.deepEqual(
    ledgerConfigBooleans({
      KV_REST_API_URL: "https://kv.example.test",
      KV_REST_API_TOKEN: "kv-token-value",
      CRON_SECRET: "cron-secret-value",
    }),
    { durable_configured: true, cron_secret_configured: true, env_source: "kv" },
  );
  assert.doesNotMatch(
    JSON.stringify(ledgerConfigBooleans({ CRON_SECRET: "cron-secret-value" })),
    /cron-secret-value/,
  );
});
