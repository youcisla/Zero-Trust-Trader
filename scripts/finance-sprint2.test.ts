// Sprint 2 slice B — finance/ledger integrity regression tests.
// Findings: FIN-05 (cost inputs/classes/Jev floor), FIN-03 (duplicate
// identity across buckets), FIN-02 (equity/allocation semantics),
// REL-09/FIN-07 (corrupt ledger rows surfaced, not skipped),
// FIN-08 (currency from payload or null, never assumed).
// Expected values are hand-calculated in comments, independent of the
// implementation. Effective model: Muse Spark (meta/muse-spark).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  costGatePasses,
  costPlainReason,
  estimateCosts,
  jevPMin,
} from "../src/lib/costs.ts";
import { summarizePortfolio } from "../src/lib/portfolio.ts";
import {
  createEphemeralStore,
  createRedisStore,
  decisionsToCsv,
  evidenceSummary,
  markOutcomes,
  type DecisionRow,
  type OutcomeRow,
} from "../src/lib/ledger.ts";

// ---------------------------------------------------------------- FIN-05

test("FIN-05: invalid amount rejects every component, no NaN/negative costs", () => {
  for (const amountEur of [0, -100, NaN, Infinity, -Infinity]) {
    const c = estimateCosts({ category: "crypto", symbol: "BTC-USD", currency: "USD", amountEur });
    assert.equal(c.complete, false, String(amountEur));
    assert.equal(c.amount_eur, null);
    assert.equal(c.commission_eur, null);
    assert.equal(c.fx_conversion_eur, null);
    assert.equal(c.spread_stress_eur, null);
    assert.equal(c.slippage_stress_eur, null);
    assert.equal(c.round_trip_eur, null);
    assert.equal(c.round_trip_bps_exact, null);
    assert.ok(c.assumptions.includes("amount_invalid"));
    assert.equal(costGatePasses(c), false);
    // Serialised breakdown must contain no NaN/Infinity masquerading as null.
    for (const v of Object.values(JSON.parse(JSON.stringify(c))))
      assert.ok(typeof v !== "number" || Number.isFinite(v));
  }
});

test("FIN-05: excluded/unknown kinds and unknown category are incomplete, never priced as plain", () => {
  // Leveraged ETF would otherwise price like a plain EUR ETF:
  // 0 commission + 0 FX + 10bps spread + 5bps slippage = 15bps, gate pass.
  const lev = estimateCosts({
    category: "etfs", kind: "leveraged-inverse-vol-etf", symbol: "TQQQ", currency: "EUR", amountEur: 1000,
  });
  assert.equal(lev.complete, false);
  assert.equal(lev.overnight_eur, null);
  assert.equal(lev.round_trip_bps_exact, null);
  assert.equal(costGatePasses(lev), false);
  for (const kind of ["meme-coin", "yield", "volatility-index", "some-new-kind"]) {
    const c = estimateCosts({ category: "etfs", kind, symbol: "X", currency: "EUR", amountEur: 1000 });
    assert.equal(c.complete, false, kind);
    assert.equal(costGatePasses(c), false, kind);
  }
  const unknownCat = estimateCosts({ category: "stocks", symbol: "AAPL", currency: "EUR", amountEur: 1000 });
  assert.equal(unknownCat.complete, false);
  assert.equal(unknownCat.commission_eur, null);
  assert.equal(unknownCat.spread_stress_eur, null); // no invented bucket
  assert.ok(unknownCat.assumptions.includes("category_unknown"));
});

test("FIN-05: currency/category normalisation; garbage currency is unknown, not non-EUR", () => {
  // Hand calc EUR ETF €1000: 0 + 0 + €1.00 spread + €0.50 slippage = €1.50 = 15bps.
  const ok = estimateCosts({ category: " ETFs ", symbol: "iwda.as", currency: " eur ", amountEur: 1000 });
  assert.equal(ok.complete, true);
  assert.equal(ok.round_trip_eur, 1.5);
  assert.equal(ok.round_trip_bps_exact, 15);
  for (const currency of ["", "EURO", "US", "12A", 123, undefined] as unknown[]) {
    const c = estimateCosts({
      category: "etfs", symbol: "SPY", currency: currency as string | null, amountEur: 1000,
    });
    assert.equal(c.complete, false, String(currency));
    assert.equal(c.fx_conversion_eur, null, String(currency));
    assert.equal(costGatePasses(c), false, String(currency));
  }
});

test("FIN-05: hand-calculated valid breakdowns and overflow guard", () => {
  // ETH, EUR, €1000: commission 2% = €20; FX €0; spread 20bps = €2;
  // slippage €1. Total €23 = 230bps.
  const eth = estimateCosts({ category: "crypto", symbol: "ETH-USD", currency: "EUR", amountEur: 1000 });
  assert.equal(eth.commission_eur, 20);
  assert.equal(eth.spread_stress_eur, 2);
  assert.equal(eth.slippage_stress_eur, 1);
  assert.equal(eth.round_trip_eur, 23);
  assert.equal(eth.round_trip_bps_exact, 230);
  // Absurd notional: cent-rounding must not overflow to Infinity.
  // Total fraction 2% + 1.5% + 20bps + 10bps = 3.8% = 380bps, gate fails.
  const huge = estimateCosts({ category: "crypto", symbol: "BTC-USD", currency: "USD", amountEur: 1e308 });
  assert.ok(Math.abs((huge.round_trip_bps_exact ?? 0) - 380) < 1e-6);
  assert.equal(costGatePasses(huge), false);
  for (const v of [huge.commission_eur, huge.fx_conversion_eur, huge.spread_stress_eur])
    assert.ok(v === null || Number.isFinite(v));
});

test("FIN-05: cost gate rejects corrupt breakdowns; Jev floor fail-closed on invalid fraction", () => {
  const good = estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 1000 });
  assert.equal(costGatePasses(good), true);
  assert.equal(costGatePasses({ ...good, round_trip_bps_exact: -5 }), false);
  assert.equal(costGatePasses({ ...good, round_trip_eur: null }), false);
  assert.equal(costGatePasses({ ...good, amount_eur: null }), false);
  assert.equal(costGatePasses({ ...good, round_trip_bps_exact: NaN }), false);
  // Jev: 0.5 + frac/0.10, floored 0.55, clamped 1.
  assert.equal(jevPMin(null), 0.55); // documented: cost gate blocks instead
  assert.ok(Math.abs(jevPMin(0.04) - 0.9) < 1e-9);
  assert.equal(jevPMin(0.05), 1);
  assert.equal(jevPMin(0.5), 1);
  assert.equal(jevPMin(NaN), 1);
  assert.equal(jevPMin(Infinity), 1);
  assert.equal(jevPMin(-0.1), 1);
  // Plain reason never prints 0.00% for a corrupt/incomplete breakdown.
  const corrupt = { ...good, round_trip_bps: null, round_trip_bps_exact: null };
  assert.match(costPlainReason(corrupt, good), /cannot estimate/);
});

// ------------------------------------------------------- FIN-03 / FIN-02

test("FIN-03: pending order in both buckets is one reserved amount", () => {
  const s = summarizePortfolio({
    clientPortfolio: {
      credit: 500,
      positions: [{ positionID: 1, instrumentID: 10, amount: 100, unrealizedPnL: { pnL: 5 } }],
      orders: [
        { orderID: 9, instrumentID: 11, amount: 40 },
        { orderID: 10, instrumentID: 12, amount: 10 },
      ],
      ordersForOpen: [{ orderID: 9, instrumentID: 11, amount: 40 }],
    },
  });
  assert.equal(s.pendingOrders, 2);
  assert.equal(s.pendingAmount, 50); // 40 + 10, not 90
  assert.equal(s.duplicatesRemoved, 1);
  // Equity hand calc: 500 cash + 100 invested + 5 P&L = 605.
  // Pending 50 is NOT added (reserved semantics unverified) but flagged.
  assert.equal(s.equityEstimate, 605);
  assert.ok(s.incomplete.some((n) => n.includes("pending-order reserved")));
  assert.ok(s.incomplete.some((n) => n.includes("duplicate row")));
});

test("FIN-03: closed trade duplicate across buckets, one copy missing instrument id", () => {
  const s = summarizePortfolio({
    clientPortfolio: {
      credit: 0,
      positions: [],
      history: [{ positionID: 5, instrumentID: 10, netProfit: 30 }],
      closedPositions: [{ positionID: 5, netProfit: 30 }],
      trades: [{ positionID: 5, instrumentID: 99, netProfit: 7 }],
    },
  });
  // Same id + same/unknown instrument = duplicate (30 once). Same id +
  // different instrument is not provably the same trade: kept.
  assert.equal(s.closedTrades.length, 2);
  assert.equal(s.realizedPnl, 37);
  assert.equal(s.duplicatesRemoved, 1);
  // Realized P&L is not added to equity (already inside cash).
  assert.equal(s.equityEstimate, 0);
});

test("FIN-02: negative cash withholds equity; unknown cash allocation is labelled", () => {
  const neg = summarizePortfolio({
    clientPortfolio: {
      credit: -50,
      positions: [{ positionID: 1, instrumentID: 10, symbol: "AAPL", amount: 100, unrealizedPnL: { pnL: 0 } }],
    },
  });
  assert.equal(neg.cash, -50);
  assert.equal(neg.equityEstimate, null);
  assert.deepEqual(neg.allocation, [{ label: "AAPL", value: 100, pct: 100 }]);
  assert.ok(neg.incomplete.some((n) => n.includes("negative")));

  const noCash = summarizePortfolio({
    clientPortfolio: {
      positions: [{ positionID: 1, instrumentID: 10, symbol: "AAPL", amount: 100, unrealizedPnL: { pnL: 0 } }],
    },
  });
  assert.equal(noCash.cash, null);
  assert.equal(noCash.equityEstimate, null);
  assert.match(noCash.allocationDenominator, /cash was not returned/);
  assert.ok(noCash.incomplete.some((n) => n.includes("allocation excludes unknown cash")));
});

test("FIN-02/03: 'Cash' symbol does not merge with cash bucket; negative amounts excluded", () => {
  const s = summarizePortfolio({
    clientPortfolio: {
      credit: 300,
      positions: [
        { positionID: 1, instrumentID: 10, symbol: "Cash", amount: 100, unrealizedPnL: { pnL: 0 } },
        { positionID: 2, instrumentID: 11, symbol: "BAD", amount: -100, unrealizedPnL: { pnL: 0 } },
      ],
    },
  });
  // Allocation hand calc: cash 300/400 = 75%, Cash position 100/400 = 25%.
  assert.deepEqual(s.allocation, [
    { label: "Cash", value: 300, pct: 75 },
    { label: "Cash (#10)", value: 100, pct: 25 },
  ]);
  assert.equal(s.positions[1].invested, null);
  assert.equal(s.invested, 100); // partial total, flagged
  assert.ok(s.incomplete.some((n) => n.includes("negative")));
});

// ---------------------------------------------------------------- FIN-08

test("FIN-08: currency validated/normalised; dollar-only amounts not relabelled", () => {
  const usd = summarizePortfolio({ clientPortfolio: { credit: 1, currency: " usd ", positions: [] } });
  assert.equal(usd.currency, "USD");
  for (const currency of ["US", "US Dollar", 123, ""]) {
    const s = summarizePortfolio({ clientPortfolio: { credit: 1, currency, positions: [] } });
    assert.equal(s.currency, null, String(currency));
    assert.match(s.currencyNote, /no currency is assumed/);
  }
  // EUR account, amount only in dollars: excluded, equity withheld.
  const eur = summarizePortfolio({
    clientPortfolio: {
      credit: 500, currency: "EUR",
      positions: [{ positionID: 1, instrumentID: 10, initialAmountInDollars: 100, unrealizedPnL: { pnL: 0 } }],
    },
  });
  assert.equal(eur.positions[0].invested, null);
  assert.equal(eur.invested, null);
  assert.equal(eur.equityEstimate, null);
  assert.ok(eur.incomplete.some((n) => n.includes("only in dollars")));
  // USD account: same field is the invested amount. Equity 500+100+0=600.
  const usdAcct = summarizePortfolio({
    clientPortfolio: {
      credit: 500, currency: "USD",
      positions: [{ positionID: 1, instrumentID: 10, initialAmountInDollars: 100, unrealizedPnL: { pnL: 0 } }],
    },
  });
  assert.equal(usdAcct.invested, 100);
  assert.equal(usdAcct.equityEstimate, 600);
});

// ------------------------------------------------------------ REL-09 etc

function decision(id: string): DecisionRow {
  return {
    id, schema_version: 1, created_at: "2026-01-01T00:00:00.000Z", source: "on_demand",
    symbol: "IWDA.AS", category: "etfs", kind: null, gate_set_version: "g",
    selected_strategy_id: null, strategy_note: "", amount_eur: 50,
    measurement_notional_eur: 1000, price_at_decision: 100, price_as_of: null,
    currency: "EUR", bars: 300, gates: [], deterministic_pass: true,
    deepseek: { verdict: "BUY", model: "m", prompt_version: "v", text_sha256: null },
    jev: { verdict: "run", model: "m", prompt_version: "v", p: 0.6, p_min: 0.55, base_rate_in_context: null, event_definition: "x" },
    verdict: "BUY", verdict_gates_only: "BUY", verdict_gates_deepseek: "BUY", verdict_gates_jev: "BUY",
    reasons: [], plain_reasons: [],
    cost_paper: estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 50 }),
    cost_measurement: estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 1000 }),
    context_sha256: "x", news: { total: 1, sentiment: 0, headlines_sha256: "x" },
    fundamentals_status: "not_applicable", durability: "durable",
  };
}

function redisStoreWithLists(lists: Record<string, unknown[]>) {
  const fetchFn = async (_url: string, init?: { body?: string }) => {
    const args = JSON.parse(init?.body ?? "[]") as string[];
    const key = args[1];
    return {
      ok: true, status: 200,
      json: async () => ({ result: lists[key] ?? [] }),
    } as Response;
  };
  return createRedisStore("https://example.test", "token-value", fetchFn as typeof fetch);
}

test("REL-09/FIN-07: corrupt + duplicate Redis rows counted, not silently skipped", async () => {
  const good = JSON.stringify(decision("dec_1"));
  const store = redisStoreWithLists({
    "ztt:ledger:v1:decisions": [
      good,
      "{not json",                       // unparseable
      "123",                             // non-object
      JSON.stringify({ symbol: "X" }),   // missing identity
      good,                              // duplicate identity
      42,                                // non-string entry
    ],
    "ztt:ledger:v1:outcomes": [
      JSON.stringify({ decision_id: "dec_1", horizon_bars: 21 }),
      JSON.stringify({ decision_id: "dec_1", horizon_bars: 21 }),
      JSON.stringify({ decision_id: "dec_1", horizon_bars: 999 }),
    ],
  });
  const d = await store.listDecisionsDetailed!();
  assert.equal(d.scanned, 6);
  assert.equal(d.rows.length, 1);
  assert.equal(d.corrupt, 4);
  assert.equal(d.duplicates, 1);
  const o = await store.listOutcomesDetailed!();
  assert.deepEqual(
    { scanned: o.scanned, rows: o.rows.length, corrupt: o.corrupt, duplicates: o.duplicates },
    { scanned: 3, rows: 1, corrupt: 1, duplicates: 1 },
  );
  const health = store.health();
  assert.equal(health.corrupt_decisions, 4);
  assert.equal(health.corrupt_outcomes, 1);
  assert.equal(health.duplicate_decisions, 1);
  // Plain list API still returns just usable rows.
  assert.equal((await store.listDecisions()).length, 1);
  // limit 0 / NaN reads nothing, never the whole ledger.
  assert.deepEqual(await store.listDecisions(0), []);
  assert.deepEqual(await store.listDecisions(NaN), []);
});

test("REL-09: evidence summary excludes + counts corrupt/duplicate rows; CSV does not crash", () => {
  const row = decision("dec_1");
  const corrupt = { id: "dec_2" } as unknown as DecisionRow; // no verdict/jev/reasons
  const outcome = {
    decision_id: "dec_1", horizon_bars: 21, net_excess_return: 0.01, jev_event: true,
  } as unknown as OutcomeRow;
  const s = evidenceSummary([row, row, corrupt], [outcome, outcome]);
  assert.equal(s.n_decisions, 1);
  assert.equal(s.n_buy, 1);
  assert.equal(s.n_outcomes, 1);
  assert.equal(s.corrupt_rows_excluded, 1);
  assert.equal(s.duplicate_rows_excluded, 2); // 1 decision + 1 outcome
  const csv = decisionsToCsv([row, { symbol: "X" } as unknown as DecisionRow]);
  assert.equal(csv.trim().split("\n").length, 2); // header + 1 valid row
});

test("FIN-07: append refuses identity-less rows; marking surfaces corrupt counts", async () => {
  const ephemeral = createEphemeralStore();
  assert.equal((await ephemeral.appendDecision({} as DecisionRow)).ok, false);
  assert.equal(
    (await ephemeral.appendOutcome({ decision_id: "", horizon_bars: 21 } as OutcomeRow)).ok,
    false,
  );
  assert.deepEqual(await ephemeral.listDecisions(0), []);

  const store = redisStoreWithLists({
    "ztt:ledger:v1:decisions": [JSON.stringify(decision("dec_1")), "{corrupt"],
    "ztt:ledger:v1:outcomes": ["{corrupt", "{also corrupt"],
  });
  const res = await markOutcomes({ store, fetchBars: async () => [] });
  assert.equal(res.checked_decisions, 1);
  assert.equal(res.corrupt_decisions, 1);
  assert.equal(res.corrupt_outcomes, 2);
});
