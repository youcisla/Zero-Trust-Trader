// Sprint 7 slice RISK: wiring the concentration/correlation/regime
// assessor into the decision gate, server-pinned, tightening-only,
// fail-closed. Fixtures are constructed; nothing here is market
// data or evidence of an edge (paper only, Real read-only, never
// read by this gate).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  alignForAssessor,
  CONCENTRATION_EQUITY_EUR,
  datedCloses,
  evaluateConcentrationGate,
  MAX_HELD_SYMBOLS_ASSESSED,
  paperBookFingerprint,
  paperBookPositions,
  pinnedLabels,
  PINNED_BENCHMARK_SYMBOL,
  tightenedLimits,
  type DatedCloses,
} from "../src/lib/risk-decision-gate.ts";
import { DEFAULT_CONCENTRATION_RISK_LIMITS } from "../src/lib/risk-concentration.ts";
import { GATE_SET_VERSION, plainReasonForGate } from "../src/lib/ledger.ts";
import type { PaperTrade } from "../src/lib/types.ts";

// --- Fixture helpers -------------------------------------------------------

const DAY = 86_400_000;
const AS_OF = "2026-12-11"; // a Friday
const AS_OF_MS = Date.parse(`${AS_OF}T00:00:00.000Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const weekdayDates = (n: number, endMs = AS_OF_MS): string[] => {
  const out: string[] = [];
  for (let ms = endMs; out.length < n; ms -= DAY) {
    const dow = new Date(ms).getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(iso(ms));
  }
  return out.reverse();
};

const BENCH_DATES = weekdayDates(300);
const calmBenchmark: DatedCloses = {
  dates: BENCH_DATES,
  closes: BENCH_DATES.map((_, i) => 100 * 1.001 ** i),
};
const stressedBenchmark: DatedCloses = {
  dates: BENCH_DATES,
  // Steady decline: far below the 200-day SMA and >20% drawdown.
  closes: BENCH_DATES.map((_, i) => 100 * 0.998 ** i),
};

const seededReturns = (seed: number, n: number): number[] => {
  let s = seed >>> 0;
  return Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 2 ** 32 - 0.5) * 0.02;
  });
};

/** Dated closes ending at AS_OF built from seeded daily returns. */
const closesFromReturns = (seed: number, nReturns = 150): DatedCloses => {
  const dates = weekdayDates(nReturns + 1);
  const closes = [100];
  for (const r of seededReturns(seed, nReturns)) closes.push(closes[closes.length - 1] * (1 + r));
  return { dates, closes };
};

let tradeSeq = 0;
const trade = (ticker: string, amountEur: number, side: "buy" | "sell" = "buy"): PaperTrade => ({
  id: `paper-test-${++tradeSeq}`,
  ts: "2026-12-11T00:00:00.000Z",
  mode: "paper",
  ticker,
  side,
  amountEur,
  estimatedRoundTripCostEur: null,
});

const gate = (over: Partial<Parameters<typeof evaluateConcentrationGate>[0]> = {}) =>
  evaluateConcentrationGate({
    candidateSymbol: "MSFT",
    amountEur: 50,
    paperTrades: [],
    maxPositionPct: 5,
    asOf: AS_OF,
    closesBySymbol: {},
    benchmarkCloses: calmBenchmark,
    ...over,
  });

// --- Pinning ---------------------------------------------------------------

test("S7: benchmark and measurement equity are pinned constants", () => {
  assert.equal(PINNED_BENCHMARK_SYMBOL, "ACWI");
  assert.equal(CONCENTRATION_EQUITY_EUR, 1000);
});

test("S7: labels come from universe metadata; unknown symbol cannot be labelled", () => {
  assert.deepEqual(pinnedLabels("AAPL"), {
    category: "companies",
    group: "companies:s&p 500 / nasdaq-100",
  });
  assert.deepEqual(pinnedLabels("AI.PA"), { category: "companies", group: "companies:cac 40" });
  // Untagged instruments share one group bucket per category (coarse
  // on purpose: label-splitting cannot game the group cap).
  assert.deepEqual(pinnedLabels("SPY"), { category: "etfs", group: "etfs" });
  assert.deepEqual(pinnedLabels("BTC-USD"), { category: "crypto", group: "crypto" });
  assert.equal(pinnedLabels("NOTACATALOGUE"), null);
});

test("S7: limits are tightening-only — operator pct can lower, never widen", () => {
  assert.deepEqual(tightenedLimits(5), { maxSingleSymbolPctOfEquity: 5 });
  assert.deepEqual(tightenedLimits(50), {
    maxSingleSymbolPctOfEquity: DEFAULT_CONCENTRATION_RISK_LIMITS.maxSingleSymbolPctOfEquity,
  });
  assert.deepEqual(tightenedLimits(Number.NaN), {});
  assert.deepEqual(tightenedLimits(0), {});
  assert.deepEqual(tightenedLimits(-3), {});
});

// --- Paper book ------------------------------------------------------------

test("S7: paper book aggregates buys gross; sells never net exposure away", () => {
  const r = paperBookPositions([trade("AAPL", 40), trade("AAPL", 30), trade("AAPL", 70, "sell")]);
  assert.ok(r.ok);
  assert.equal(r.book.positions.length, 1);
  assert.equal(r.book.positions[0].exposureEur, 70); // sell did not close it
  assert.equal(r.book.buyRecords, 2);
  assert.equal(r.book.sellRecordsIgnored, 1);
  assert.equal(r.book.grossBuyEur, 70);
});

test("S7: unlabelled/invalid paper book rows fail closed with stable codes", () => {
  assert.deepEqual(paperBookPositions([trade("NOTACATALOGUE", 10)]), {
    ok: false,
    code: "paper_book_unlabelled_symbol",
  });
  assert.deepEqual(paperBookPositions([trade("AAPL", Number.NaN)]), {
    ok: false,
    code: "paper_book_invalid_amount",
  });
});

test("S7: book fingerprint changes on any append (dedupe/recheck)", () => {
  const a = [trade("AAPL", 40)];
  assert.notEqual(paperBookFingerprint(a), paperBookFingerprint([...a, trade("MSFT", 10)]));
  assert.notEqual(paperBookFingerprint(a), paperBookFingerprint([...a, trade("AAPL", 40, "sell")]));
  assert.equal(paperBookFingerprint([]), "0|0.00|empty");
});

// --- Alignment -------------------------------------------------------------

test("S7: datedCloses dedupes UTC dates keeping the last bar, drops bad bars", () => {
  const t0 = AS_OF_MS / 1000;
  const r = datedCloses([t0 - DAY / 1000, t0, t0, t0 + DAY / 1000], [10, 11, 12, Number.NaN]);
  assert.deepEqual(r.dates, [iso(AS_OF_MS - DAY), AS_OF]);
  assert.deepEqual(r.closes, [10, 12]);
});

test("S7: alignment intersects dates, derives simple returns, trims benchmark vintage", () => {
  const a = closesFromReturns(11, 100);
  const b = closesFromReturns(12, 80); // shorter: intersection is b's axis
  const r = alignForAssessor({ seriesBySymbol: { AAPL: a, MSFT: b }, benchmark: calmBenchmark });
  assert.ok(r.ok);
  assert.equal(r.alignedDailyReturns?.dates.length, 80);
  assert.equal(r.alignedDailyReturns?.dates.at(-1), AS_OF);
  assert.equal(r.benchmark.id, "ACWI");
  assert.equal(r.benchmark.dates.at(-1), AS_OF);
  const rets = r.alignedDailyReturns!.seriesBySymbol.MSFT;
  assert.ok(Math.abs(rets[0] - (b.closes[1] / b.closes[0] - 1)) < 1e-12);
});

test("S7: benchmark ending before the returns vintage is a mismatch, not re-dated", () => {
  const staleBench: DatedCloses = {
    dates: BENCH_DATES.slice(0, -10),
    closes: calmBenchmark.closes.slice(0, -10),
  };
  const r = alignForAssessor({
    seriesBySymbol: { AAPL: closesFromReturns(11), MSFT: closesFromReturns(12) },
    benchmark: staleBench,
  });
  assert.deepEqual(r, { ok: false, code: "benchmark_vintage_mismatch" });
});

// --- Gate evaluation -------------------------------------------------------

test("S7: empty book + calm pinned benchmark passes; summary is aggregate-only", () => {
  const r = gate();
  assert.equal(r.vetoed, false, r.detail);
  assert.deepEqual(r.reasons, []);
  assert.equal(r.summary.benchmark, "ACWI");
  assert.equal(r.summary.measurement_equity_eur, 1000);
  assert.equal(r.summary.held_symbols, 0);
  assert.equal(r.summary.live_trading_enabled, false);
  assert.match(r.detail, /not your Real eToro account/);
  assert.match(r.detail, /€1,000 measurement equity/);
});

test("S7: stressed regime vetoes even with an empty book (tightening-only)", () => {
  const r = gate({ benchmarkCloses: stressedBenchmark });
  assert.equal(r.vetoed, true);
  assert.ok(r.reasons.includes("regime_not_stressed"), r.detail);
});

test("S7: missing benchmark vetoes — regime is never assumed calm", () => {
  const r = gate({ benchmarkCloses: null });
  assert.equal(r.vetoed, true);
  assert.deepEqual(r.reasons, ["benchmark_unavailable"]);
  assert.equal(r.assessment, null);
});

test("S7: candidate outside the universe catalogue vetoes (labels cannot be pinned)", () => {
  const r = gate({ candidateSymbol: "NOTACATALOGUE" });
  assert.equal(r.vetoed, true);
  assert.deepEqual(r.reasons, ["candidate_not_in_universe"]);
});

test("S7: operator maxPositionPct tightens the single-symbol cap; looser never widens", () => {
  // €60 on €1,000 measurement equity = 6%: over a 5% operator cap…
  const tight = gate({ amountEur: 60, maxPositionPct: 5 });
  assert.equal(tight.vetoed, true);
  assert.ok(tight.reasons.includes("single_symbol_concentration"), tight.detail);
  assert.equal(tight.threshold, 5);
  // …inside the frozen 10% default when the operator allows more,
  // and a 50% operator value is clamped to 10%, not honoured.
  assert.equal(gate({ amountEur: 60, maxPositionPct: 50 }).vetoed, false);
  const clamped = gate({ amountEur: 150, maxPositionPct: 50 });
  assert.equal(clamped.vetoed, true);
  assert.equal(clamped.threshold, 10);
  assert.equal(clamped.summary.limits.maxSingleSymbolPctOfEquity, 10);
});

test("S7: concentrated paper book vetoes; held symbols never leak into detail/summary", () => {
  const book = [trade("AAPL", 50), trade("AAPL", 50)]; // €100 = 10% held, candidate adds €50
  const r = gate({
    paperTrades: book,
    closesBySymbol: { AAPL: closesFromReturns(11), MSFT: closesFromReturns(12) },
  });
  assert.equal(r.vetoed, true);
  assert.ok(r.reasons.includes("single_symbol_concentration"), r.detail);
  assert.equal(r.summary.held_symbols, 1);
  assert.ok(!r.detail.includes("AAPL"), r.detail);
  assert.ok(!JSON.stringify(r.summary).includes("AAPL"));
});

test("S7: highly correlated held symbol vetoes via correlation checks", () => {
  const held = closesFromReturns(21);
  const r = gate({
    paperTrades: [trade("AAPL", 40)],
    // Candidate series identical to held: correlation 1.
    closesBySymbol: { AAPL: held, MSFT: held },
  });
  assert.equal(r.vetoed, true);
  assert.ok(r.reasons.includes("candidate_correlation"), r.detail);
  assert.ok((r.summary.max_candidate_correlation ?? 0) > 0.99);
});

test("S7: non-empty book without held/candidate series vetoes (correlation not assumed)", () => {
  const r = gate({ paperTrades: [trade("AAPL", 40)], closesBySymbol: {} });
  assert.equal(r.vetoed, true);
  assert.deepEqual(r.reasons, ["return_series_unavailable"]);
});

test("S7: too-short aligned history vetoes through the assessor (fail closed)", () => {
  const r = gate({
    paperTrades: [trade("AAPL", 40)],
    closesBySymbol: { AAPL: closesFromReturns(11, 30), MSFT: closesFromReturns(12, 30) },
  });
  assert.equal(r.vetoed, true);
  assert.ok(r.reasons.includes("input_valid"), r.detail);
});

test("S7: oversized book vetoes instead of unbounded provider fan-out", () => {
  const symbols = [
    "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "NFLX", "SPY", "QQQ",
    "BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "DOGE-USD", "ADA-USD", "DOT-USD",
    "LINK-USD", "AVAX-USD", "LTC-USD", "AI.PA", "TTE.PA", "GLD", "SLV", "USO",
  ];
  assert.ok(symbols.length > MAX_HELD_SYMBOLS_ASSESSED);
  const r = gate({ paperTrades: symbols.map((s) => trade(s, 5)) });
  assert.equal(r.vetoed, true);
  assert.deepEqual(r.reasons, ["paper_book_too_large_to_assess"]);
});

// --- Route / ledger wiring (static, precedent: a11y label tests) -----------

test("S7: decision route wires the gate into deterministicPass, dedupe and recheck", () => {
  const route = readFileSync(new URL("../src/app/api/decision/route.ts", import.meta.url), "utf8");
  assert.match(route, /evaluateConcentrationGate\(/);
  assert.match(route, /id: "risk_concentration"/);
  // Gate is recorded before deterministicPass is computed, so a veto
  // blocks BUY and AI spend (tightening-only).
  assert.ok(route.indexOf('id: "risk_concentration"') < route.indexOf("const deterministicPass"));
  // Dedupe fingerprint and pre-BUY recheck both pin the paper book.
  assert.match(route, /book:\$\{paperBookFingerprint\(state\.paperTrades\)\}/);
  assert.match(route, /paperBookFingerprint\(state\.paperTrades\) !== bookFingerprintAtGate/);
  // Benchmark is the pinned symbol, fetched server-side.
  assert.match(route, /fetchCloses\(PINNED_BENCHMARK_SYMBOL\)/);
  // Response carries the aggregate summary only.
  assert.match(route, /risk_concentration: concentration\.summary/);
  assert.ok(!route.includes("concentration.assessment"));
});

test("S7: gate-set version bumped and plain reasons exist for the new gate", () => {
  assert.equal(GATE_SET_VERSION, "gates-v3-2026-12");
  assert.match(plainReasonForGate({ id: "risk_concentration", status: "fail" }), /concentration/i);
  assert.match(plainReasonForGate({ id: "risk_concentration", status: "pass" }), /concentration/i);
});
