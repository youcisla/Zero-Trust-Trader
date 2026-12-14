// Sprint 5 slice A: concentration / correlation / regime risk
// assessment (RISK-06). Fixtures are constructed books/series with
// hand-checkable weights; nothing here is market data or evidence
// of an edge, and the lib places no order (paper / Real read-only).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_CONCENTRATION_RISK_LIMITS,
  REGIME_THRESHOLDS,
  assessConcentrationRisk,
  classifyMarketRegime,
  pearsonCorrelation,
  type ConcentrationRiskInput,
} from "../src/lib/risk-concentration.ts";

// --- Fixture helpers -------------------------------------------------------

const DAY = 86_400_000;
const datesEnding = (endIso: string, n: number): string[] => {
  const end = Date.parse(`${endIso}T00:00:00.000Z`);
  return Array.from({ length: n }, (_, i) =>
    new Date(end - (n - 1 - i) * DAY).toISOString().slice(0, 10),
  );
};
const AS_OF = "2026-12-11";
const BENCH_DATES = datesEnding(AS_OF, 300);
const RETURN_DATES = BENCH_DATES.slice(-120);

/** Calm benchmark: steady +0.1%/day, zero volatility, above its SMA. */
const calmBenchmark = () => ({
  id: "ACWI-EUR",
  dates: BENCH_DATES,
  closes: BENCH_DATES.map((_, i) => 100 * 1.001 ** i),
});

/** Deterministic pseudo-random daily returns in (-1%, +1%). */
const seededReturns = (seed: number, n = RETURN_DATES.length): number[] => {
  let s = seed >>> 0;
  return Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 2 ** 32 - 0.5) * 0.02;
  });
};

type Pos = ConcentrationRiskInput["positions"][number];
const pos = (symbol: string, exposureEur: number, over: Partial<Pos> = {}): Pos => ({
  symbol,
  exposureEur,
  category: `cat-${symbol.toLowerCase()}`,
  group: `grp-${symbol.toLowerCase()}`,
  ...over,
});

/** Input with a calm benchmark and a seeded series per post-trade symbol. */
const makeInput = (
  over: Partial<ConcentrationRiskInput> = {},
  seriesOver: Record<string, number[]> = {},
): ConcentrationRiskInput => {
  const positions = over.positions ?? [];
  const candidate = over.candidate ?? {
    symbol: "NEW",
    amountEur: 50,
    category: "cat-new",
    group: "grp-new",
    side: "buy" as const,
  };
  const symbols = [...new Set([...positions.map((p) => p.symbol), candidate.symbol])];
  const seriesBySymbol: Record<string, number[]> = {};
  symbols.forEach((s, i) => {
    seriesBySymbol[s] = seriesOver[s] ?? seededReturns(1000 + i * 7919);
  });
  return {
    accountMode: "paper",
    asOf: AS_OF,
    portfolioEquityEur: 1000,
    positions,
    candidate,
    alignedDailyReturns:
      positions.length === 0 && over.alignedDailyReturns === undefined
        ? null
        : { dates: RETURN_DATES, seriesBySymbol },
    benchmark: calmBenchmark(),
    ...over,
    // candidate/positions above already honour `over`; keep series
    // consistent with them unless the caller replaced the whole leg.
    ...(over.alignedDailyReturns !== undefined
      ? { alignedDailyReturns: over.alignedDailyReturns }
      : {}),
  };
};

const check = (r: ReturnType<typeof assessConcentrationRisk>, id: string) =>
  r.checks.find((c) => c.id === id)!;

// --- Limits policy ---------------------------------------------------------

test("RISK-06: default limits are frozen and documented", () => {
  assert.deepEqual({ ...DEFAULT_CONCENTRATION_RISK_LIMITS }, {
    maxSingleSymbolPctOfEquity: 10,
    maxCategoryPctOfEquity: 35,
    maxGroupPctOfEquity: 25,
    maxGrossExposurePctOfEquity: 100,
    maxHhiEquity: 0.1,
    maxCandidateCorrelation: 0.85,
    maxWeightedAvgCorrelation: 0.7,
    correlatedClusterThreshold: 0.7,
    maxCorrelatedClusterPctOfEquity: 25,
    minCorrelationObservations: 60,
  });
  assert.ok(Object.isFrozen(DEFAULT_CONCENTRATION_RISK_LIMITS));
  assert.ok(Object.isFrozen(REGIME_THRESHOLDS));
});

test("RISK-06: limit overrides may only tighten; loosening/typos fail closed", () => {
  const loosened = assessConcentrationRisk(
    makeInput({ limits: { maxSingleSymbolPctOfEquity: 50 } }),
  );
  assert.equal(loosened.vetoed, true);
  assert.deepEqual(loosened.reasons, ["input_valid"]);
  assert.equal(loosened.metrics, null);
  assert.match(check(loosened, "input_valid").detail, /loosens/);

  const typo = assessConcentrationRisk(
    makeInput({ limits: { maxSingleSymbolPct: 5 } as never }),
  );
  assert.equal(typo.vetoed, true);
  assert.match(check(typo, "input_valid").detail, /not a known limit/);

  // Tightening bites: a 5% candidate fails a tightened 4% single cap.
  const tightened = assessConcentrationRisk(
    makeInput({ limits: { maxSingleSymbolPctOfEquity: 4 } }),
  );
  assert.equal(tightened.vetoed, true);
  assert.deepEqual(tightened.reasons, ["single_symbol_concentration"]);
});

// --- Happy paths -----------------------------------------------------------

test("RISK-06: first small paper position in a calm regime passes, assessment only", () => {
  const r = assessConcentrationRisk(makeInput());
  assert.equal(r.vetoed, false);
  assert.equal(r.passesRiskGate, true);
  assert.deepEqual(r.reasons, []);
  assert.equal(r.liveTradingEnabled, false);
  assert.equal(r.orderPlacement, "none_assessment_only");
  assert.equal(r.regime?.state, "risk_on");
  assert.equal(r.metrics?.candidateSymbolPostTradePctOfEquity, 5);
  assert.equal(r.metrics?.postTradeGrossPctOfEquity, 5);
  assert.equal(r.metrics?.maxCandidateCorrelation, null); // nothing held
  assert.equal(check(r, "candidate_correlation").status, "pass");
  assert.match(r.detail, /not a buy signal/);
});

test("RISK-06: diversified book + uncorrelated candidate passes; deterministic, input unmutated", () => {
  const positions = [pos("AAA", 80), pos("BBB", 80), pos("CCC", 80), pos("DDD", 80)];
  const input = makeInput({ positions });
  const snapshot = JSON.stringify(input);
  const a = assessConcentrationRisk(input);
  const b = assessConcentrationRisk(input);
  assert.equal(a.vetoed, false, a.detail);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(a.metrics?.distinctSymbolsPostTrade, 5);
  assert.equal(a.correlations.length, 4);
  assert.ok(Math.abs(a.metrics!.maxCandidateCorrelation!) < 0.85);
});

test("RISK-06: Real read-only assessment authorises nothing; live mode is invalid", () => {
  const r = assessConcentrationRisk(makeInput({ accountMode: "real_read_only" }));
  assert.equal(r.passesRiskGate, true);
  assert.equal(r.orderPlacement, "none_assessment_only");
  assert.match(r.detail, /Real stays read-only/);

  const live = assessConcentrationRisk(
    makeInput({ accountMode: "real" as never }),
  );
  assert.equal(live.vetoed, true);
  assert.equal(live.accountMode, null);
  assert.match(check(live, "input_valid").detail, /no live mode/);
});

test("RISK-06: exact-boundary weights pass (10% single, 100% gross)", () => {
  const positions = Array.from({ length: 9 }, (_, i) => pos(`S${i}`, 100));
  const r = assessConcentrationRisk(
    makeInput({
      positions,
      candidate: { symbol: "NEW", amountEur: 100, category: "cat-new", group: "grp-new", side: "buy" },
    }),
  );
  assert.equal(check(r, "single_symbol_concentration").status, "pass");
  assert.equal(check(r, "gross_exposure").status, "pass");
  assert.equal(check(r, "hhi_concentration").status, "pass"); // 10 x 0.1^2 = 0.1
  assert.equal(r.metrics?.postTradeGrossPctOfEquity, 100);
});

// --- Concentration breaches ------------------------------------------------

test("RISK-06: adding to a holding past the single-symbol cap vetoes", () => {
  const r = assessConcentrationRisk(
    makeInput({
      positions: [pos("AAA", 90, { category: "cat-new", group: "grp-new" })],
      candidate: { symbol: "AAA", amountEur: 50, category: "cat-new", group: "grp-new", side: "buy" },
    }),
  );
  assert.equal(r.vetoed, true);
  assert.ok(r.reasons.includes("single_symbol_concentration"));
  assert.ok(Math.abs(r.metrics!.candidateSymbolPostTradePctOfEquity - 14) < 1e-9);
  // Same-symbol correlation is not double-counted as a correlation veto.
  assert.equal(check(r, "candidate_correlation").status, "pass");
  assert.deepEqual(r.correlations, []);
});

test("RISK-06: category and group buckets veto on gross post-trade weight", () => {
  const catBook = [0, 1, 2, 3].map((i) =>
    pos(`C${i}`, 90, { category: "companies", group: `g${i}` }),
  );
  const cat = assessConcentrationRisk(
    makeInput({
      positions: catBook,
      candidate: { symbol: "NEW", amountEur: 90, category: "companies", group: "g-new", side: "buy" },
    }),
  );
  assert.ok(cat.reasons.includes("category_concentration"));
  assert.equal(cat.metrics?.candidateCategoryPostTradePctOfEquity, 45);
  assert.equal(check(cat, "single_symbol_concentration").status, "pass");

  const grpBook = [0, 1].map((i) =>
    pos(`G${i}`, 90, { category: `c${i}`, group: "tech" }),
  );
  const grp = assessConcentrationRisk(
    makeInput({
      positions: grpBook,
      candidate: { symbol: "NEW", amountEur: 90, category: "c-new", group: "tech", side: "buy" },
    }),
  );
  assert.ok(grp.reasons.includes("group_concentration"));
  assert.equal(grp.metrics?.candidateGroupPostTradePctOfEquity, 27);
});

test("RISK-06: shorts count gross — netting cannot hide group concentration", () => {
  const r = assessConcentrationRisk(
    makeInput({
      positions: [
        pos("SH1", -90, { category: "c1", group: "tech" }),
        pos("SH2", -90, { category: "c2", group: "tech" }),
      ],
      candidate: { symbol: "NEW", amountEur: 90, category: "c-new", group: "tech", side: "buy" },
    }),
  );
  assert.ok(r.reasons.includes("group_concentration"));
  assert.equal(r.metrics?.candidateGroupPostTradePctOfEquity, 27); // gross
  assert.equal(r.metrics?.postTradeNetPctOfEquity, -9); // net looks small
});

test("RISK-06: gross exposure over 100% of equity (leverage) vetoes", () => {
  const positions = Array.from({ length: 11 }, (_, i) => pos(`S${i}`, 90));
  const r = assessConcentrationRisk(
    makeInput({
      positions,
      candidate: { symbol: "NEW", amountEur: 90, category: "cat-new", group: "grp-new", side: "buy" },
    }),
  );
  assert.ok(r.reasons.includes("gross_exposure"));
  assert.equal(r.metrics?.postTradeGrossPctOfEquity, 108);
  assert.equal(check(r, "single_symbol_concentration").status, "pass");
});

test("RISK-06: tightened HHI limit vetoes a book the default allows", () => {
  const positions = [pos("AAA", 90), pos("BBB", 90), pos("CCC", 90)];
  const over = {
    positions,
    candidate: { symbol: "NEW", amountEur: 90, category: "cat-new", group: "grp-new", side: "buy" as const },
  };
  assert.equal(check(assessConcentrationRisk(makeInput(over)), "hhi_concentration").status, "pass");
  const tight = assessConcentrationRisk(makeInput({ ...over, limits: { maxHhiEquity: 0.03 } }));
  assert.ok(tight.reasons.includes("hhi_concentration")); // 4 x 0.09^2 = 0.0324
});

test("RISK-06: duplicate symbol rows aggregate instead of splitting concentration", () => {
  const r = assessConcentrationRisk(
    makeInput({
      positions: [
        pos("AAA", 60, { category: "companies", group: "tech" }),
        pos("aaa", 60, { category: "Companies", group: "Tech" }),
      ],
      // One series for the aggregated symbol, as an integrator supplies.
      alignedDailyReturns: {
        dates: RETURN_DATES,
        seriesBySymbol: { AAA: seededReturns(11), NEW: seededReturns(12) },
      },
    }),
  );
  assert.ok(r.reasons.includes("single_symbol_concentration")); // 12% held
  assert.equal(r.metrics?.largestSymbol.symbol, "AAA");
  assert.equal(r.metrics?.distinctSymbolsPostTrade, 2);
});

// --- Correlation -----------------------------------------------------------

test("pearsonCorrelation: exact values, degenerate input throws", () => {
  assert.equal(pearsonCorrelation([1, 2, 3], [2, 4, 6]), 1);
  assert.equal(pearsonCorrelation([1, 2, 3], [6, 4, 2]), -1);
  assert.throws(() => pearsonCorrelation([1, 1, 1], [1, 2, 3]), /constant/);
  assert.throws(() => pearsonCorrelation([1, 2], [1]), /equal-length/);
  assert.throws(() => pearsonCorrelation([1, Number.NaN], [1, 2]), /finite/);
});

test("RISK-06: identical return series vetoes on max, weighted-avg and cluster", () => {
  const shared = seededReturns(42);
  const r = assessConcentrationRisk(
    makeInput(
      {
        positions: [pos("AAA", 90), pos("BBB", 90)],
        candidate: { symbol: "NEW", amountEur: 90, category: "cat-new", group: "grp-new", side: "buy" },
      },
      { NEW: shared, AAA: shared, BBB: shared },
    ),
  );
  assert.ok(r.reasons.includes("candidate_correlation"));
  assert.ok(r.reasons.includes("weighted_avg_correlation"));
  assert.ok(r.reasons.includes("correlated_cluster")); // 27% of equity
  assert.equal(r.metrics?.maxCandidateCorrelation, 1);
});

test("RISK-06: negatively correlated candidate is not correlation-vetoed", () => {
  const base = seededReturns(7);
  const r = assessConcentrationRisk(
    makeInput(
      { positions: [pos("AAA", 90)] },
      { NEW: base, AAA: base.map((x) => -x) },
    ),
  );
  assert.equal(r.metrics?.maxCandidateCorrelation, -1);
  assert.equal(check(r, "candidate_correlation").status, "pass");
  assert.equal(r.vetoed, false, r.detail);
});

test("RISK-06: correlated cluster vetoes even when max/weighted correlations pass", () => {
  // Held series built as 0.8*sin + 0.6*cos vs candidate sin: corr ~0.8.
  const n = RETURN_DATES.length;
  const sin = Array.from({ length: n }, (_, i) => 0.01 * Math.sin(i / 3));
  const corr08 = Array.from(
    { length: n },
    (_, i) => 0.01 * (0.8 * Math.sin(i / 3) + 0.6 * Math.cos(i / 3)),
  );
  const positions = [
    pos("CL1", 90), pos("CL2", 90),
    pos("DV1", 90), pos("DV2", 90), pos("DV3", 90), pos("DV4", 90),
  ];
  const r = assessConcentrationRisk(
    makeInput(
      {
        positions,
        candidate: { symbol: "NEW", amountEur: 90, category: "cat-new", group: "grp-new", side: "buy" },
      },
      { NEW: sin, CL1: corr08, CL2: corr08 },
    ),
  );
  assert.ok(r.metrics!.maxCandidateCorrelation! > 0.7);
  assert.ok(r.metrics!.maxCandidateCorrelation! <= 0.85);
  assert.equal(check(r, "candidate_correlation").status, "pass");
  assert.equal(check(r, "weighted_avg_correlation").status, "pass");
  assert.ok(r.reasons.includes("correlated_cluster")); // (90+180)/1000 = 27%
});

test("RISK-06: constant return series vetoes correlation checks (undefined, not 0)", () => {
  const flat = RETURN_DATES.map(() => 0.001);
  const r = assessConcentrationRisk(
    makeInput({ positions: [pos("AAA", 50)] }, { AAA: flat }),
  );
  assert.equal(r.vetoed, true);
  assert.ok(r.reasons.includes("candidate_correlation"));
  assert.match(check(r, "candidate_correlation").detail, /undefined/);
  assert.notEqual(r.metrics, null); // weights still honestly reported
});

// --- Regime ----------------------------------------------------------------

test("RISK-06: stressed volatility regime vetoes entry", () => {
  const closes = BENCH_DATES.map((_, i) => 100 * (i % 2 === 0 ? 1 : 1.04));
  const r = assessConcentrationRisk(
    makeInput({ benchmark: { id: "ACWI-EUR", dates: BENCH_DATES, closes } }),
  );
  assert.equal(r.regime?.state, "stressed");
  assert.ok(r.regime!.annualizedVolatilityPct >= REGIME_THRESHOLDS.stressedVolatilityPct);
  assert.deepEqual(r.reasons, ["regime_not_stressed"]);
});

test("RISK-06: deep drawdown regime vetoes; mild below-SMA caution does not", () => {
  // Flat, then a steady slide to -25% from the peak (low volatility).
  const crash = BENCH_DATES.map((_, i) =>
    i < 250 ? 100 : 100 * (1 - 0.005 * (i - 249)),
  );
  const stressed = assessConcentrationRisk(
    makeInput({ benchmark: { id: "ACWI-EUR", dates: BENCH_DATES, closes: crash } }),
  );
  assert.equal(stressed.regime?.state, "stressed");
  assert.ok(stressed.regime!.drawdownFromPeakPct <= -20);
  assert.ok(stressed.reasons.includes("regime_not_stressed"));

  const mild = BENCH_DATES.map((_, i) => (i < 250 ? 100 : 100 * 0.998 ** (i - 249)));
  const caution = assessConcentrationRisk(
    makeInput({ benchmark: { id: "ACWI-EUR", dates: BENCH_DATES, closes: mild } }),
  );
  assert.equal(caution.regime?.state, "caution");
  assert.equal(caution.vetoed, false, caution.detail);
  assert.equal(classifyMarketRegime({ id: "ACWI-EUR", dates: BENCH_DATES, closes: mild }, AS_OF).state, "caution");
  assert.throws(() => classifyMarketRegime(null, AS_OF), /benchmark is required/);
  assert.throws(() => classifyMarketRegime(calmBenchmark(), "11/12/2026"), /asOf/);
});

// --- Fail-closed input handling --------------------------------------------

test("RISK-06: missing/invalid core input vetoes with no invented metrics", () => {
  const cases: [string, ConcentrationRiskInput][] = [
    ["zero equity", makeInput({ portfolioEquityEur: 0 })],
    ["NaN equity", makeInput({ portfolioEquityEur: Number.NaN })],
    ["zero candidate", makeInput({ candidate: { symbol: "NEW", amountEur: 0, category: "c", group: "g", side: "buy" } })],
    ["short candidate", makeInput({ candidate: { symbol: "NEW", amountEur: 50, category: "c", group: "g", side: "sell" as never } })],
    ["missing category", makeInput({ positions: [pos("AAA", 50, { category: "" })] })],
    ["missing group", makeInput({ candidate: { symbol: "NEW", amountEur: 50, category: "c", group: " ", side: "buy" } })],
    ["zero exposure row", makeInput({ positions: [pos("AAA", 0)] })],
    ["no benchmark", makeInput({ benchmark: null })],
    ["bad asOf", makeInput({ asOf: "2026-02-30" })],
    ["conflicting labels", makeInput({
      positions: [
        pos("AAA", 10, { category: "companies", group: "tech" }),
        pos("AAA", 10, { category: "crypto", group: "tech" }),
      ],
    })],
  ];
  for (const [name, input] of cases) {
    const r = assessConcentrationRisk(input);
    assert.equal(r.vetoed, true, name);
    assert.deepEqual(r.reasons, ["input_valid"], name);
    assert.equal(r.metrics, null, name);
    assert.equal(r.regime, null, name);
    assert.equal(check(r, "regime_not_stressed").status, "not_run", name);
  }
});

test("RISK-06: missing/short/misaligned/stale return data fails closed", () => {
  const book = { positions: [pos("AAA", 50)] };

  const missing = assessConcentrationRisk(
    makeInput({ ...book, alignedDailyReturns: null }),
  );
  assert.match(check(missing, "input_valid").detail, /required when the book is non-empty/);

  const short = assessConcentrationRisk(
    makeInput({
      ...book,
      alignedDailyReturns: {
        dates: RETURN_DATES.slice(-30),
        seriesBySymbol: { AAA: seededReturns(1, 30), NEW: seededReturns(2, 30) },
      },
    }),
  );
  assert.equal(short.vetoed, true);
  assert.match(check(short, "input_valid").detail, /60\.\.1000/);

  const misaligned = assessConcentrationRisk(
    makeInput({
      ...book,
      alignedDailyReturns: {
        dates: RETURN_DATES,
        seriesBySymbol: { AAA: seededReturns(1, 119), NEW: seededReturns(2) },
      },
    }),
  );
  assert.match(check(misaligned, "input_valid").detail, /align 1:1/);

  const unknownSeries = assessConcentrationRisk(
    makeInput({
      ...book,
      alignedDailyReturns: {
        dates: RETURN_DATES,
        seriesBySymbol: { AAA: seededReturns(1), NEW: seededReturns(2), ZZZ: seededReturns(3) },
      },
    }),
  );
  assert.match(check(unknownSeries, "input_valid").detail, /not a held\/candidate symbol/);

  const wipeout = seededReturns(1);
  wipeout[0] = -1;
  const badReturn = assessConcentrationRisk(
    makeInput(book, { AAA: wipeout }),
  );
  assert.match(check(badReturn, "input_valid").detail, /simple returns/);

  // Series ending 30 days before asOf: stale, even if internally aligned.
  const staleDates = datesEnding("2026-11-11", 120);
  const stale = assessConcentrationRisk(
    makeInput({
      ...book,
      alignedDailyReturns: {
        dates: staleDates,
        seriesBySymbol: { AAA: seededReturns(1), NEW: seededReturns(2) },
      },
    }),
  );
  assert.equal(stale.vetoed, true);
  assert.match(check(stale, "input_valid").detail, /stale|same data vintage/);
});

test("RISK-06: stale/future/short benchmark data fails closed", () => {
  const stale = assessConcentrationRisk(
    makeInput({
      benchmark: {
        id: "ACWI-EUR",
        dates: datesEnding("2026-11-01", 300),
        closes: Array.from({ length: 300 }, () => 100),
      },
    }),
  );
  assert.match(check(stale, "input_valid").detail, /stale/);

  const future = assessConcentrationRisk(
    makeInput({
      benchmark: {
        id: "ACWI-EUR",
        dates: datesEnding("2026-12-20", 300),
        closes: Array.from({ length: 300 }, () => 100),
      },
    }),
  );
  assert.match(check(future, "input_valid").detail, /future data/);

  const short = assessConcentrationRisk(
    makeInput({
      benchmark: {
        id: "ACWI-EUR",
        dates: datesEnding(AS_OF, 100),
        closes: Array.from({ length: 100 }, () => 100),
      },
    }),
  );
  assert.equal(short.vetoed, true);
  assert.match(check(short, "input_valid").detail, /252\.\.5000/);
});
