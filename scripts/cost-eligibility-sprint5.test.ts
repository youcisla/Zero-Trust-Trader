// PERF-07 slice: eligible-universe cost summary. Hand-checked against
// costs.ts at the €1,000 measurement notional (gate ≤150 bps):
// EUR ETF 15 bps eligible; EUR company (AI.PA) 65 bps eligible;
// USD company (AAPL) 185 bps over; BTC-USD ≈380 bps over.
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeCostEligibility } from "../src/lib/cost-eligibility.ts";
import { UNIVERSE } from "../src/lib/universe.ts";

const FIXTURE = [
  { symbol: "IWDA.AS", category: "etfs", currency: "EUR" }, // eligible 15
  { symbol: "AI.PA", category: "companies", currency: "EUR" }, // eligible 65
  { symbol: "AAPL", category: "companies", currency: "USD" }, // over 185
  { symbol: "BTC-USD", category: "crypto", currency: "USD" }, // over ~380
  { symbol: "EURUSD=X", category: "forex", currency: "USD" }, // CFD unknown
  { symbol: "^GSPC", category: "indices", currency: "USD" }, // CFD unknown
  { symbol: "SPY", category: "etfs", currency: null }, // currency unknown
  { symbol: "TQQQ", category: "etfs", kind: "leveraged-inverse-vol-etf", currency: "EUR" },
  { symbol: "DOGE-USD", category: "crypto", kind: "meme-coin", currency: "USD" },
  { symbol: "XYZ", category: "warrants", currency: "EUR" }, // category unknown
  { symbol: "MSFT", category: "companies", currency: "EURO" }, // currency invalid
  { symbol: "QQQ", category: "etfs", kind: "weird-kind", currency: "EUR" }, // kind unknown
];

test("counts by category and primary reason, reasons sum to total", () => {
  const s = summarizeCostEligibility(FIXTURE);
  assert.equal(s.total, 12);
  assert.equal(s.eligible, 2);
  assert.equal(s.ineligible, 10);
  assert.equal(s.complete, 4);
  assert.equal(s.incomplete, 8);
  assert.equal(s.over_cost_gate, 2);
  assert.equal(s.eligible_share, 2 / 12);
  assert.deepEqual(s.eligible_symbols, ["AI.PA", "IWDA.AS"]);
  assert.deepEqual(s.by_reason, {
    category_unknown: 1,
    commission_unknown_cfd_or_non_tradable: 2,
    currency_invalid: 1,
    currency_unknown: 1,
    eligible: 2,
    kind_excluded: 2,
    kind_unknown: 1,
    over_cost_gate: 2,
  });
  assert.equal(
    Object.values(s.by_reason).reduce((a, b) => a + (b ?? 0), 0),
    s.total,
  );
  assert.equal(s.by_category.etfs.total, 4);
  assert.equal(s.by_category.etfs.eligible, 1);
  assert.equal(s.by_category.companies.over_cost_gate, 1);
  assert.equal(s.by_category.crypto.by_reason.kind_excluded, 1);
  assert.deepEqual(Object.keys(s.by_category), [...Object.keys(s.by_category)].sort());
});

test("schedule is labelled unverified, never presented as verified fees", () => {
  const s = summarizeCostEligibility(FIXTURE);
  assert.equal(s.schedule_verified, false);
  assert.equal(s.schedule_status, "unverified_secondary_source");
  assert.match(s.schedule_version, /estimate/);
  assert.equal(s.gate_max_bps, 150);
  assert.equal(s.measurement_notional_eur, 1000);
  assert.ok(s.assumptions.includes("schedule_unverified_secondary_source"));
  assert.match(s.label, /unverified/);
});

test("complete-cost bps stats use exact bps of complete rows only", () => {
  const s = summarizeCostEligibility(FIXTURE);
  // Complete rows: 15, 65, 185, 380 bps.
  assert.equal(s.complete_cost_bps.count, 4);
  assert.equal(s.complete_cost_bps.min, 15);
  assert.equal(s.complete_cost_bps.median, 125);
  assert.equal(s.complete_cost_bps.max, 380);
});

test("currency is never inferred from the symbol suffix", () => {
  // .PA looks EUR-listed, but without a supplied currency it must fail
  // closed — inventing EUR here would fabricate eligibility.
  const s = summarizeCostEligibility([{ symbol: "AI.PA", category: "companies" }]);
  assert.equal(s.eligible, 0);
  assert.equal(s.by_reason.currency_unknown, 1);
});

test("real catalogue alone yields zero eligible: it carries no currency", () => {
  // Publishing an eligible count for the 877-symbol universe requires a
  // currency source joined in by the caller; the catalogue itself has
  // none, so the honest count from it alone is 0, not a guessed subset.
  const s = summarizeCostEligibility(UNIVERSE);
  assert.equal(s.total, UNIVERSE.length);
  assert.equal(s.eligible, 0);
  assert.equal(s.complete, 0);
  assert.equal(
    Object.values(s.by_reason).reduce((a, b) => a + (b ?? 0), 0),
    s.total,
  );
  assert.ok((s.by_reason.currency_unknown ?? 0) > 0);
  assert.ok((s.by_reason.kind_excluded ?? 0) > 0);
});

test("empty universe and invalid amount fail closed, share is null", () => {
  const empty = summarizeCostEligibility([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.eligible_share, null);
  assert.deepEqual(empty.complete_cost_bps, { count: 0, min: null, median: null, max: null });

  for (const amountEur of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
    const s = summarizeCostEligibility(FIXTURE, { amountEur });
    assert.equal(s.eligible, 0, String(amountEur));
    assert.equal(s.measurement_notional_eur, null);
    assert.equal(s.by_reason.invalid_amount, FIXTURE.length);
  }
});

test("smaller notional can only shrink eligibility (fixed fees dominate)", () => {
  // AI.PA at €50: €2 commission alone is 400 bps, so it drops out.
  const s = summarizeCostEligibility(FIXTURE, { amountEur: 50 });
  assert.equal(s.measurement_notional_eur, 50);
  assert.ok(!s.eligible_symbols.includes("AI.PA"));
});

test("duplicates count as supplied; symbols de-duplicated; junk rows safe", () => {
  const row = { symbol: "iwda.as", category: "ETFs", currency: "eur" };
  const s = summarizeCostEligibility([
    row, row,
    null as never,
    { symbol: "", category: "", currency: null },
  ]);
  assert.equal(s.total, 4);
  assert.equal(s.eligible, 2);
  assert.deepEqual(s.eligible_symbols, ["IWDA.AS"]);
  assert.equal(s.by_category.unknown.total, 2);
  assert.equal(s.by_category.etfs.eligible, 2);
  const notArray = summarizeCostEligibility(null as never);
  assert.equal(notArray.total, 0);
  assert.equal(notArray.eligible, 0);
});
