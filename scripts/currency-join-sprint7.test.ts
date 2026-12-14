// Sprint 7 slice CURRENCY (PERF-07 remainder): join a currency source
// onto the catalogue for cost eligibility. Verified chain in the app:
// Yahoo chart meta.currency -> fetchCloses -> scan row -> /api/universe
// joins successfully scanned page rows by exact symbol. These tests
// pin the join semantics: exact symbol only, never suffix inference,
// conflicts/invalid/unmatched fail closed, partial coverage labelled,
// fee schedule still unverified (schedule_verified: false).
// Hand-checked at €1,000 / 150 bps gate (see costs.ts): EUR ETF 15 bps
// eligible, EUR company 65 bps eligible, USD company 185 bps over,
// EUR large-cap company (AAPL priced EUR) 35 bps eligible.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  summarizeCostEligibilityWithJoinedCurrency,
} from "../src/lib/cost-eligibility.ts";
import { UNIVERSE } from "../src/lib/universe.ts";

const CATALOGUE = [
  { symbol: "IWDA.AS", category: "etfs" },
  { symbol: "AI.PA", category: "companies" },
  { symbol: "AAPL", category: "companies" },
  { symbol: "BTC-USD", category: "crypto" },
];

test("join: exact-symbol source currency makes rows priceable, rest unknown", () => {
  const s = summarizeCostEligibilityWithJoinedCurrency(
    CATALOGUE,
    [
      { symbol: "IWDA.AS", currency: "EUR" },
      { symbol: "AAPL", currency: "USD" },
    ],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(s.total, 4);
  assert.equal(s.eligible, 1);
  assert.deepEqual(s.eligible_symbols, ["IWDA.AS"]);
  assert.equal(s.by_reason.eligible, 1);
  assert.equal(s.by_reason.over_cost_gate, 1); // AAPL USD 185 bps
  // AI.PA (.PA) and BTC-USD (-USD) were not joined: no suffix inference.
  assert.equal(s.by_reason.currency_unknown, 2);
  assert.equal(
    Object.values(s.by_reason).reduce((a, b) => a + (b ?? 0), 0),
    s.total,
  );
  const j = s.currency_join;
  assert.equal(j.source, "yahoo_chart_meta");
  assert.equal(j.source_rows, 2);
  assert.equal(j.joined_rows, 2);
  assert.equal(j.already_present_rows, 0);
  assert.equal(j.conflict_rows, 0);
  assert.equal(j.rows_with_currency, 2);
  assert.equal(j.coverage_share, 0.5);
  assert.equal(j.partial_coverage, true);
  // Partial coverage: eligible_share is a confirmed lower bound, and
  // both labels must say so; schedule stays unverified.
  assert.equal(s.eligible_share, 0.25);
  assert.match(s.label, /Confirmed subset/);
  assert.match(s.label, /partial currency coverage/);
  assert.match(j.label, /Yahoo chart meta\.currency/);
  assert.match(j.label, /never inferred from a symbol suffix/);
  assert.equal(s.schedule_verified, false);
  assert.equal(s.schedule_status, "unverified_secondary_source");
  assert.ok(s.assumptions.includes("currency_source_yahoo_chart_meta"));
  assert.ok(s.assumptions.includes("unjoined_currency_unknown_no_suffix_inference"));
  assert.ok(s.assumptions.includes("eligible_is_confirmed_subset_partial_currency_coverage"));
});

test("join: source currency wins over suffix expectation, both ways", () => {
  // .PA priced USD by the source must NOT be treated as EUR.
  const paUsd = summarizeCostEligibilityWithJoinedCurrency(
    [{ symbol: "AI.PA", category: "companies" }],
    [{ symbol: "AI.PA", currency: "USD" }],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(paUsd.eligible, 0);
  assert.equal(paUsd.by_reason.over_cost_gate, 1);
  assert.equal(paUsd.currency_join.joined_rows, 1);
  assert.equal(paUsd.currency_join.partial_coverage, false);
  // A US-looking ticker priced EUR by the source is EUR (35 bps).
  const aaplEur = summarizeCostEligibilityWithJoinedCurrency(
    [{ symbol: "AAPL", category: "companies" }],
    [{ symbol: " aapl ", currency: "eur" }],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(aaplEur.eligible, 1);
  assert.deepEqual(aaplEur.eligible_symbols, ["AAPL"]);
  assert.equal(aaplEur.currency_join.coverage_share, 1);
});

test("join: conflicting duplicates fail closed; agreeing duplicates join once", () => {
  const conflict = summarizeCostEligibilityWithJoinedCurrency(
    [{ symbol: "AI.PA", category: "companies" }],
    [
      { symbol: "AI.PA", currency: "EUR" },
      { symbol: "AI.PA", currency: "USD" },
      { symbol: "AI.PA", currency: "EUR" }, // cannot outvote the conflict
    ],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(conflict.eligible, 0);
  assert.equal(conflict.complete, 0);
  assert.equal(conflict.by_reason.currency_unknown, 1);
  assert.equal(conflict.currency_join.conflict_rows, 1);
  assert.equal(conflict.currency_join.joined_rows, 0);
  assert.equal(conflict.currency_join.duplicate_source_rows, 2);

  const agreeing = summarizeCostEligibilityWithJoinedCurrency(
    [{ symbol: "AI.PA", category: "companies" }],
    [
      { symbol: "AI.PA", currency: "EUR" },
      { symbol: "AI.PA", currency: "eur" },
    ],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(agreeing.eligible, 1);
  assert.equal(agreeing.currency_join.joined_rows, 1);
  assert.equal(agreeing.currency_join.duplicate_source_rows, 1);
  assert.equal(agreeing.currency_join.conflict_rows, 0);
});

test("join: invalid and unmatched source rows never join, never expand total", () => {
  const s = summarizeCostEligibilityWithJoinedCurrency(
    CATALOGUE,
    [
      { symbol: "AI.PA", currency: "EURO" }, // not a 3-letter code
      { symbol: "AAPL", currency: null }, // not observed
      { symbol: "BTC-USD", currency: 42 as never },
      { symbol: "__proto__", currency: "EUR" }, // garbage identity
      { symbol: "user@example.com", currency: "EUR" },
      null as never,
      { symbol: "NOT-IN-CATALOGUE", category: undefined, currency: "EUR" } as never,
      { symbol: "IWDA.AS", currency: "EUR" }, // the one valid join
    ],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(s.total, CATALOGUE.length);
  assert.equal(s.eligible, 1);
  assert.deepEqual(s.eligible_symbols, ["IWDA.AS"]);
  assert.equal(s.currency_join.source_rows, 8);
  assert.equal(s.currency_join.invalid_source_rows, 6);
  assert.equal(s.currency_join.unmatched_source_rows, 1);
  assert.equal(s.currency_join.joined_rows, 1);
  assert.equal({}.polluted, undefined);
  assert.ok(!JSON.stringify(s).includes("user@example.com"));
});

test("join: existing currency kept when agreeing, conflict when not", () => {
  const rows = [
    { symbol: "IWDA.AS", category: "etfs", currency: "EUR" },
    { symbol: "AI.PA", category: "companies", currency: "EUR" },
    { symbol: "AAPL", category: "companies", currency: "EURO" },
    { symbol: "MSFT", category: "companies", currency: "USD" },
  ];
  const s = summarizeCostEligibilityWithJoinedCurrency(
    rows,
    [
      { symbol: "IWDA.AS", currency: "EUR" }, // agrees: already present
      { symbol: "AI.PA", currency: "USD" }, // disagrees: conflict
      { symbol: "AAPL", currency: "USD" }, // existing invalid: conflict
      // MSFT unjoined but already carries USD: already present, over gate
    ],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(s.eligible, 1);
  assert.deepEqual(s.eligible_symbols, ["IWDA.AS"]);
  assert.equal(s.by_reason.currency_unknown, 2); // both conflicts
  assert.equal(s.by_reason.over_cost_gate, 1); // MSFT USD
  assert.equal(s.currency_join.already_present_rows, 2);
  assert.equal(s.currency_join.conflict_rows, 2);
  assert.equal(s.currency_join.joined_rows, 0);
  assert.equal(s.currency_join.rows_with_currency, 2);
});

test("join: no source joined means eligible stays 0, labelled as such", () => {
  const s = summarizeCostEligibilityWithJoinedCurrency(CATALOGUE, [], {
    source: "none",
  });
  assert.equal(s.eligible, 0);
  assert.equal(s.complete, 0);
  assert.equal(s.by_reason.currency_unknown, CATALOGUE.length);
  assert.equal(s.currency_join.source, "none");
  assert.equal(s.currency_join.joined_rows, 0);
  assert.equal(s.currency_join.coverage_share, 0);
  assert.equal(s.currency_join.partial_coverage, true);
  assert.match(s.currency_join.label, /No currency source joined/);
  assert.ok(s.assumptions.includes("no_currency_source_joined"));
  assert.equal(s.schedule_verified, false);

  const empty = summarizeCostEligibilityWithJoinedCurrency([], [], { source: "none" });
  assert.equal(empty.total, 0);
  assert.equal(empty.currency_join.coverage_share, null);
  assert.equal(empty.currency_join.partial_coverage, false);

  // Non-array inputs fail closed instead of crashing a publisher.
  const junk = summarizeCostEligibilityWithJoinedCurrency(
    null as never, null as never, {},
  );
  assert.equal(junk.total, 0);
  assert.equal(junk.eligible, 0);
  assert.equal(junk.currency_join.source_rows, 0);
});

test("join: garbage source label collapses, never echoed", () => {
  const s = summarizeCostEligibilityWithJoinedCurrency(
    [{ symbol: "IWDA.AS", category: "etfs" }],
    [{ symbol: "IWDA.AS", currency: "EUR" }],
    { source: '"><script>alert(1)</script>' as never },
  );
  assert.equal(s.eligible, 1); // rows still join; provenance is honest
  assert.equal(s.currency_join.source, "unspecified");
  assert.ok(!JSON.stringify(s).includes("script"));
  assert.ok(s.assumptions.includes("currency_source_unspecified"));
});

test("join: mixed-case GBp is non-EUR and conflicts with GBP", () => {
  const gbpPence = summarizeCostEligibilityWithJoinedCurrency(
    [{ symbol: "HSBA.L", category: "companies" }],
    [{ symbol: "HSBA.L", currency: "GBp" }],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(gbpPence.currency_join.joined_rows, 1);
  assert.equal(gbpPence.eligible, 0); // FX charged: pence is not EUR
  assert.equal(gbpPence.by_reason.over_cost_gate, 1);

  const merged = summarizeCostEligibilityWithJoinedCurrency(
    [{ symbol: "HSBA.L", category: "companies" }],
    [
      { symbol: "HSBA.L", currency: "GBp" },
      { symbol: "HSBA.L", currency: "GBP" },
    ],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(merged.eligible, 0);
  assert.equal(merged.currency_join.conflict_rows, 1);
});

test("join: garbage catalogue rows are never joined or eligible", () => {
  const s = summarizeCostEligibilityWithJoinedCurrency(
    [
      { symbol: "__proto__", category: "etfs" },
      { symbol: "", category: "etfs" },
      { symbol: "IWDA.AS", category: "etfs", kind: "garbage-kind" as never },
    ],
    [
      { symbol: "__proto__", currency: "EUR" },
      { symbol: "IWDA.AS", currency: "EUR" },
    ],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(s.eligible, 0);
  assert.deepEqual(s.eligible_symbols, []);
  assert.equal(s.by_reason.symbol_unknown, 2);
  assert.equal(s.by_reason.kind_unknown, 1);
  assert.equal({}.polluted, undefined);
});

test("join: real catalogue with a scanned-page-sized source subset", () => {
  // Simulates /api/universe?withPrices=1: the whole filtered catalogue
  // is the denominator, only scanned rows carry a joined currency.
  const s = summarizeCostEligibilityWithJoinedCurrency(
    UNIVERSE.map((i) => ({ symbol: i.symbol, category: i.category, kind: i.kind })),
    [
      { symbol: "AI.PA", currency: "EUR" },
      { symbol: "AAPL", currency: "USD" },
    ],
    { source: "yahoo_chart_meta" },
  );
  assert.equal(s.total, UNIVERSE.length);
  assert.equal(s.currency_join.joined_rows, 2);
  assert.equal(s.currency_join.partial_coverage, true);
  assert.ok((s.currency_join.coverage_share ?? 1) < 0.01);
  assert.deepEqual(s.eligible_symbols, ["AI.PA"]);
  assert.equal(s.eligible, 1);
  assert.equal(s.by_reason.over_cost_gate, 1);
  assert.ok((s.by_reason.currency_unknown ?? 0) > 0);
  assert.equal(
    Object.values(s.by_reason).reduce((a, b) => a + (b ?? 0), 0),
    s.total,
  );
  assert.equal(s.schedule_verified, false);
});
