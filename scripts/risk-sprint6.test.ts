// Sprint 6 slice A: Sprint 5 review P1 fixes for the concentration /
// correlation / regime assessor — (3) sparse/cherry-picked date axes
// must not pass as daily, (4) assessment detail/error text must not
// echo unsanitised caller strings — plus P2 __proto__/constructor
// bucket/key safety. Fixtures are constructed; nothing here is
// market data or evidence of an edge (paper / Real read-only only).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DATE_AXIS_BOUNDS,
  assessConcentrationRisk,
  classifyMarketRegime,
  type ConcentrationRiskInput,
} from "../src/lib/risk-concentration.ts";

// --- Fixture helpers -------------------------------------------------------

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const AS_OF = "2026-12-11"; // a Friday
const AS_OF_MS = Date.parse(`${AS_OF}T00:00:00.000Z`);

/** n dates ending at AS_OF, stepping back `stepDays` calendar days. */
const steppedDates = (n: number, stepDays: number): string[] =>
  Array.from({ length: n }, (_, i) => iso(AS_OF_MS - (n - 1 - i) * stepDays * DAY));

/** n weekday (Mon-Fri) dates ending at AS_OF: a trading-day axis. */
const weekdayDates = (n: number): string[] => {
  const out: string[] = [];
  for (let ms = AS_OF_MS; out.length < n; ms -= DAY) {
    const dow = new Date(ms).getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(iso(ms));
  }
  return out.reverse();
};

const BENCH_DATES = weekdayDates(300);
const RETURN_DATES = BENCH_DATES.slice(-120);
const calmCloses = (n: number) => Array.from({ length: n }, (_, i) => 100 * 1.001 ** i);
const calmBenchmark = (dates: string[] = BENCH_DATES) => ({
  id: "ACWI-EUR",
  dates,
  closes: calmCloses(dates.length),
});

const seededReturns = (seed: number, n: number): number[] => {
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

const makeInput = (
  over: Partial<ConcentrationRiskInput> = {},
): ConcentrationRiskInput => ({
  accountMode: "paper",
  asOf: AS_OF,
  portfolioEquityEur: 1000,
  positions: [pos("AAA", 50)],
  candidate: { symbol: "NEW", amountEur: 50, category: "cat-new", group: "grp-new", side: "buy" },
  alignedDailyReturns: {
    dates: RETURN_DATES,
    seriesBySymbol: { AAA: seededReturns(11, RETURN_DATES.length), NEW: seededReturns(12, RETURN_DATES.length) },
  },
  benchmark: calmBenchmark(),
  ...over,
});

const returnsOn = (dates: string[]) => ({
  dates,
  seriesBySymbol: { AAA: seededReturns(11, dates.length), NEW: seededReturns(12, dates.length) },
});

const check = (r: ReturnType<typeof assessConcentrationRisk>, id: string) =>
  r.checks.find((c) => c.id === id)!;

/** Every free-text field the assessment emits. */
const allDetailText = (r: ReturnType<typeof assessConcentrationRisk>): string =>
  [r.detail, ...r.checks.map((c) => c.detail), ...(r.regime?.reasons ?? [])].join("\n");

// --- P1(3): daily-axis shape ------------------------------------------------

test("S6: axis bounds are frozen policy", () => {
  assert.deepEqual({ ...DATE_AXIS_BOUNDS }, {
    maxGapCalendarDays: 10,
    maxAverageGapCalendarDays: 1.75,
  });
  assert.ok(Object.isFrozen(DATE_AXIS_BOUNDS));
});

test("S6: legit trading-day and 7-day axes pass; 60-observation minimum is exact", () => {
  const trading = assessConcentrationRisk(makeInput());
  assert.equal(trading.vetoed, false, trading.detail);

  // Crypto-style calendar-daily returns ending on the benchmark date.
  const calendar = assessConcentrationRisk(
    makeInput({ alignedDailyReturns: returnsOn(steppedDates(120, 1)) }),
  );
  assert.equal(calendar.vetoed, false, calendar.detail);

  // Exactly the 60-observation floor on a trading axis passes…
  const sixty = assessConcentrationRisk(
    makeInput({ alignedDailyReturns: returnsOn(weekdayDates(60)) }),
  );
  assert.equal(sixty.vetoed, false, sixty.detail);
  assert.equal(sixty.metrics?.correlationObservations, 60);

  // …59 fails closed on the minimum-observations bound.
  const fiftyNine = assessConcentrationRisk(
    makeInput({ alignedDailyReturns: returnsOn(weekdayDates(59)) }),
  );
  assert.equal(fiftyNine.vetoed, true);
  assert.match(check(fiftyNine, "input_valid").detail, /60\.\.1000/);
});

test("S6: sparse return axes (weekly / every-3-days / every-2-days) fail closed", () => {
  for (const step of [7, 3, 2]) {
    const r = assessConcentrationRisk(
      makeInput({ alignedDailyReturns: returnsOn(steppedDates(120, step)) }),
    );
    assert.equal(r.vetoed, true, `step ${step}`);
    assert.deepEqual(r.reasons, ["input_valid"], `step ${step}`);
    assert.equal(r.metrics, null, `step ${step}`);
    assert.match(check(r, "input_valid").detail, /sparse or cherry-picked/, `step ${step}`);
  }
});

test("S6: a single long hole in the return axis fails closed on max gap", () => {
  // 119 weekday dates, then the final observation 30 days later is
  // impossible (freshness), so put the hole mid-axis: shift the
  // first 60 dates 30 days earlier, keeping the end fresh/aligned.
  const dates = RETURN_DATES.map((d, i) =>
    i < 60 ? iso(Date.parse(`${d}T00:00:00.000Z`) - 30 * DAY) : d,
  );
  const r = assessConcentrationRisk(makeInput({ alignedDailyReturns: returnsOn(dates) }));
  assert.equal(r.vetoed, true);
  assert.match(check(r, "input_valid").detail, /calendar-day gap/);
});

test("S6: sparse benchmark axis fails closed, incl. dense-old/sparse-recent", () => {
  // 252 closes every 3 days: regime windows are not daily.
  const sparse = assessConcentrationRisk(
    makeInput({ benchmark: calmBenchmark(steppedDates(252, 3)) }),
  );
  assert.equal(sparse.vetoed, true);
  assert.match(check(sparse, "input_valid").detail, /benchmark\.dates.*sparse or cherry-picked/);
  assert.throws(
    () => classifyMarketRegime(calmBenchmark(steppedDates(252, 3)), AS_OF),
    /sparse or cherry-picked/,
  );

  // Dense ancient history must not dilute a sparse trailing window:
  // 248 consecutive closes, then the trailing 252 every 3 days.
  const trailing = steppedDates(252, 3);
  const trailingStart = Date.parse(`${trailing[0]}T00:00:00.000Z`);
  const head = Array.from({ length: 248 }, (_, i) =>
    iso(trailingStart - (248 - i) * DAY),
  );
  const diluted = assessConcentrationRisk(
    makeInput({ benchmark: calmBenchmark([...head, ...trailing]) }),
  );
  assert.equal(diluted.vetoed, true);
  assert.match(check(diluted, "input_valid").detail, /sparse or cherry-picked/);

  // Sparse only inside the trailing volatility window (64 closes
  // every 3 days after a dense 252-window head) also fails.
  const volTail = steppedDates(64, 3);
  const volStart = Date.parse(`${volTail[0]}T00:00:00.000Z`);
  const denseHead: string[] = [];
  for (let ms = volStart - DAY; denseHead.length < 236; ms -= DAY) {
    const dow = new Date(ms).getUTCDay();
    if (dow !== 0 && dow !== 6) denseHead.push(iso(ms));
  }
  const volSparse = assessConcentrationRisk(
    makeInput({ benchmark: calmBenchmark([...denseHead.reverse(), ...volTail]) }),
  );
  assert.equal(volSparse.vetoed, true);
  assert.match(check(volSparse, "input_valid").detail, /sparse or cherry-picked/);
});

test("S6: a closure hole older than the benchmark's read windows does not veto", () => {
  // Trailing 252 weekday closes (what the regime reads) preceded by
  // 48 closes ending 60 days before that window starts.
  const trailing = weekdayDates(252);
  const trailingStart = Date.parse(`${trailing[0]}T00:00:00.000Z`);
  const head = Array.from({ length: 48 }, (_, i) =>
    iso(trailingStart - (60 + 48 - i) * DAY),
  );
  const r = assessConcentrationRisk(
    makeInput({ benchmark: calmBenchmark([...head, ...trailing]) }),
  );
  assert.equal(r.vetoed, false, r.detail);
  assert.equal(r.regime?.state, "risk_on");
});

// --- P1(4): no unsanitised caller strings in detail text --------------------

const PAYLOAD = '"><script>alert(1)</script>';

test("S6: hostile labels/ids/keys never echo into detail text", () => {
  // Payload as candidate+held category/group (valid label shape,
  // bucket detail previously quoted it) and a distinctive valid
  // benchmark id / symbols: none may appear in any detail string.
  const r = assessConcentrationRisk(
    makeInput({
      positions: [pos("AAA", 50, { category: PAYLOAD, group: PAYLOAD })],
      candidate: { symbol: "NEW", amountEur: 50, category: PAYLOAD, group: PAYLOAD, side: "buy" },
      benchmark: { ...calmBenchmark(), id: "BENCHXYZ-1" },
    }),
  );
  assert.equal(r.vetoed, false, r.detail);
  const text = allDetailText(r);
  assert.ok(!text.includes("script"), text);
  assert.ok(!text.includes(PAYLOAD), text);
  assert.ok(!text.includes("BENCHXYZ-1"), text);
  assert.ok(!text.includes("AAA") && !text.includes("NEW"), text);
  // Structured fields still carry the allowlisted id/symbols.
  assert.equal(r.regime?.benchmarkId, "BENCHXYZ-1");
});

test("S6: invalid-input errors carry stable text, never the offending value", () => {
  const cases: [string, ConcentrationRiskInput][] = [
    ["accountMode", makeInput({ accountMode: PAYLOAD as never })],
    ["asOf", makeInput({ asOf: PAYLOAD })],
    ["side", makeInput({
      candidate: { symbol: "NEW", amountEur: 50, category: "c", group: "g", side: PAYLOAD as never },
    })],
    ["benchmark id", makeInput({ benchmark: { ...calmBenchmark(), id: PAYLOAD } })],
    ["limits key", makeInput({ limits: { [PAYLOAD]: 1 } as never })],
    ["series key", makeInput({
      alignedDailyReturns: {
        dates: RETURN_DATES,
        seriesBySymbol: {
          AAA: seededReturns(11, RETURN_DATES.length),
          NEW: seededReturns(12, RETURN_DATES.length),
          [PAYLOAD]: seededReturns(13, RETURN_DATES.length),
        },
      },
    })],
    ["date entry", makeInput({
      alignedDailyReturns: returnsOn(
        RETURN_DATES.map((d, i) => (i === 5 ? PAYLOAD : d)),
      ),
    })],
  ];
  for (const [name, input] of cases) {
    const r = assessConcentrationRisk(input);
    assert.equal(r.vetoed, true, name);
    assert.deepEqual(r.reasons, ["input_valid"], name);
    assert.ok(!allDetailText(r).includes("script"), `${name}: ${allDetailText(r)}`);
    assert.ok(!allDetailText(r).includes(PAYLOAD), name);
  }
  // classifyMarketRegime's thrown message is held to the same rule.
  assert.throws(
    () => classifyMarketRegime({ ...calmBenchmark(), id: PAYLOAD }, PAYLOAD),
    (e: unknown) => e instanceof RangeError && !e.message.includes("script"),
  );
});

test("S6: benchmark id allowlist accepts canonical ids, rejects markup/space", () => {
  for (const id of ["ACWI", "ACWI-EUR", "^GSPC", "EURUSD=X", "IDX:EU/50"]) {
    const regime = classifyMarketRegime({ ...calmBenchmark(), id }, AS_OF);
    assert.equal(regime.benchmarkId, id);
  }
  for (const id of ["ACWI EUR", PAYLOAD, "", "a".repeat(65), "-ACWI"]) {
    assert.throws(
      () => classifyMarketRegime({ ...calmBenchmark(), id }, AS_OF),
      /allowlisted id/,
      id,
    );
  }
});

// --- P2: __proto__ / constructor safety -------------------------------------

test("S6: __proto__/constructor category and group buckets count correctly", () => {
  // 4 x 90 held + 90 candidate in one "__proto__" category = 45%.
  const catBook = [0, 1, 2, 3].map((i) =>
    pos(`C${i}`, 90, { category: "__proto__", group: `g${i}` }),
  );
  const cat = assessConcentrationRisk(
    makeInput({
      positions: catBook,
      candidate: { symbol: "NEW", amountEur: 90, category: "__proto__", group: "g-new", side: "buy" },
      alignedDailyReturns: {
        dates: RETURN_DATES,
        seriesBySymbol: Object.fromEntries(
          [...catBook.map((p) => p.symbol), "NEW"].map((s, i) => [
            s,
            seededReturns(100 + i, RETURN_DATES.length),
          ]),
        ),
      },
    }),
  );
  assert.ok(cat.reasons.includes("category_concentration"), cat.detail);
  assert.equal(cat.metrics?.candidateCategoryPostTradePctOfEquity, 45);

  // 2 x 90 held + 90 candidate in one "constructor" group = 27%.
  const grpBook = [0, 1].map((i) =>
    pos(`G${i}`, 90, { category: `c${i}`, group: "constructor" }),
  );
  const grp = assessConcentrationRisk(
    makeInput({
      positions: grpBook,
      candidate: { symbol: "NEW", amountEur: 90, category: "c-new", group: "constructor", side: "buy" },
      alignedDailyReturns: {
        dates: RETURN_DATES,
        seriesBySymbol: Object.fromEntries(
          [...grpBook.map((p) => p.symbol), "NEW"].map((s, i) => [
            s,
            seededReturns(200 + i, RETURN_DATES.length),
          ]),
        ),
      },
    }),
  );
  assert.ok(grp.reasons.includes("group_concentration"), grp.detail);
  assert.equal(grp.metrics?.candidateGroupPostTradePctOfEquity, 27);
});

test("S6: prototype-chain limit/series keys fail closed, prototype unpolluted", () => {
  for (const limits of [
    JSON.parse('{"__proto__": 1}'),
    { constructor: 1 },
    { toString: 1 },
    { hasOwnProperty: 1 },
  ]) {
    const r = assessConcentrationRisk(makeInput({ limits: limits as never }));
    assert.equal(r.vetoed, true, JSON.stringify(limits));
    assert.match(check(r, "input_valid").detail, /not a known limit/);
  }

  const seriesBySymbol = JSON.parse(
    `{"__proto__": ${JSON.stringify(seededReturns(1, RETURN_DATES.length))},` +
      `"AAA": ${JSON.stringify(seededReturns(11, RETURN_DATES.length))},` +
      `"NEW": ${JSON.stringify(seededReturns(12, RETURN_DATES.length))}}`,
  );
  const r = assessConcentrationRisk(
    makeInput({ alignedDailyReturns: { dates: RETURN_DATES, seriesBySymbol } }),
  );
  assert.equal(r.vetoed, true);
  assert.match(check(r, "input_valid").detail, /not a valid symbol/);

  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
});

// --- Review P1-1: long/short netting must not hide gross --------------------

const seriesFor = (symbols: string[]) => ({
  dates: RETURN_DATES,
  seriesBySymbol: Object.fromEntries(
    symbols.map((s, i) => [s, seededReturns(300 + i, RETURN_DATES.length)]),
  ),
});

test("S6 review P1-1: zero-net long/short pair is a gross book, not empty", () => {
  const book = [pos("AAA", 450), pos("AAA", -450)];
  // Correlation data is required: gross > 0 even though net is 0.
  const noReturns = assessConcentrationRisk(
    makeInput({ positions: book, alignedDailyReturns: null }),
  );
  assert.equal(noReturns.vetoed, true);
  assert.deepEqual(noReturns.reasons, ["input_valid"]);
  assert.match(check(noReturns, "input_valid").detail, /alignedDailyReturns is required/);

  const r = assessConcentrationRisk(makeInput({ positions: book }));
  assert.equal(r.vetoed, true, r.detail);
  assert.equal(r.metrics?.existingGrossExposureEur, 900); // 450 + |-450|
  assert.equal(r.metrics?.postTradeGrossExposureEur, 950); // + 50 candidate
  assert.equal(r.metrics?.postTradeGrossPctOfEquity, 95);
  assert.equal(r.metrics?.postTradeNetPctOfEquity, 5); // net alone looks tiny
  assert.equal(r.metrics?.largestSymbol.symbol, "AAA");
  assert.equal(r.metrics?.largestSymbol.pctOfEquity, 90);
  assert.equal(r.metrics?.hhiEquity, 0.9 ** 2 + 0.05 ** 2);
  assert.equal(r.metrics?.largestCategoryPostTradePctOfEquity, 90);
  assert.equal(r.metrics?.largestGroupPostTradePctOfEquity, 90);
  assert.equal(r.metrics?.distinctSymbolsPostTrade, 2);
  // The zero-net holding is still correlated against the candidate.
  assert.deepEqual(r.correlations.map((c) => c.symbol), ["AAA"]);
  for (const id of [
    "single_symbol_concentration",
    "category_concentration",
    "group_concentration",
    "hhi_concentration",
  ]) {
    assert.equal(check(r, id).status, "fail", id);
  }
  assert.equal(check(r, "gross_exposure").status, "pass"); // 95% <= 100%
});

test("S6 review P1-1: partial netting aggregates gross for symbol/HHI/buckets", () => {
  const r = assessConcentrationRisk(
    makeInput({ positions: [pos("AAA", 90), pos("aaa", -80)] }),
  );
  // Gross AAA = 170 (17%), not net 10 (1%).
  assert.equal(r.metrics?.existingGrossExposureEur, 170);
  assert.equal(r.metrics?.postTradeGrossPctOfEquity, 22);
  assert.equal(r.metrics?.postTradeNetPctOfEquity, 6); // 10 net + 50 candidate
  assert.equal(r.metrics?.largestSymbol.pctOfEquity, 17);
  assert.equal(r.metrics?.hhiEquity, 0.17 ** 2 + 0.05 ** 2);
  assert.equal(r.metrics?.largestCategoryPostTradePctOfEquity, 17);
  assert.equal(check(r, "single_symbol_concentration").status, "fail");
  assert.equal(check(r, "single_symbol_concentration").value, 17);
});

test("S6 review P1-1: candidate buy adds gross on a same-symbol long/short pair", () => {
  const r = assessConcentrationRisk(
    makeInput({
      positions: [pos("AAA", 90), pos("AAA", -90)],
      candidate: { symbol: "AAA", amountEur: 50, category: "cat-aaa", group: "grp-aaa", side: "buy" },
      alignedDailyReturns: seriesFor(["AAA"]),
    }),
  );
  // 180 gross held + 50 candidate = 230, not net 50.
  assert.equal(r.metrics?.candidateSymbolPostTradePctOfEquity, 23);
  assert.equal(r.metrics?.postTradeGrossPctOfEquity, 23);
  assert.equal(r.metrics?.postTradeNetPctOfEquity, 5);
  assert.equal(check(r, "single_symbol_concentration").status, "fail");
  assert.deepEqual(r.correlations, []); // same symbol, governed by the cap
});

// --- Review P1-2: category/group test the max bucket in the whole book -----

test("S6 review P1-2: pre-existing category breach vetoes a candidate elsewhere", () => {
  const book = [0, 1, 2, 3].map((i) =>
    pos(`C${i}`, 90, { category: "companies", group: `g${i}` }),
  );
  const r = assessConcentrationRisk(
    makeInput({
      positions: book,
      candidate: { symbol: "NEW", amountEur: 50, category: "etfs", group: "grp-new", side: "buy" },
      alignedDailyReturns: seriesFor([...book.map((p) => p.symbol), "NEW"]),
    }),
  );
  // Candidate category is only 5%, but companies is 36% > 35% limit.
  assert.equal(r.metrics?.candidateCategoryPostTradePctOfEquity, 5);
  assert.equal(r.metrics?.largestCategoryPostTradePctOfEquity, 36);
  assert.equal(check(r, "category_concentration").status, "fail");
  assert.equal(check(r, "category_concentration").value, 36);
  assert.ok(r.reasons.includes("category_concentration"), r.detail);
  assert.equal(check(r, "single_symbol_concentration").status, "pass");
  assert.equal(check(r, "group_concentration").status, "pass");
});

test("S6 review P1-2: pre-existing group breach vetoes a candidate elsewhere", () => {
  const book = [0, 1, 2].map((i) =>
    pos(`G${i}`, 90, { category: `c${i}`, group: "tech" }),
  );
  const r = assessConcentrationRisk(
    makeInput({
      positions: book,
      candidate: { symbol: "NEW", amountEur: 50, category: "etfs", group: "grp-new", side: "buy" },
      alignedDailyReturns: seriesFor([...book.map((p) => p.symbol), "NEW"]),
    }),
  );
  // Candidate group is only 5%, but tech is 27% > 25% limit.
  assert.equal(r.metrics?.candidateGroupPostTradePctOfEquity, 5);
  assert.equal(r.metrics?.largestGroupPostTradePctOfEquity, 27);
  assert.equal(check(r, "group_concentration").status, "fail");
  assert.equal(check(r, "group_concentration").value, 27);
  assert.ok(r.reasons.includes("group_concentration"), r.detail);
  assert.equal(check(r, "category_concentration").status, "pass");
});
