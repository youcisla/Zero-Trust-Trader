// The company gate: figures must share a currency and a date, and be current.
import assert from "node:assert/strict";
import { test } from "node:test";
import { assessCompanyFacts, manualFundamentals, periodMatchedAnnual } from "../src/lib/fundamentals.ts";

const NOW = new Date("2026-12-25T00:00:00Z");
type Row = { val: number; start?: string; end: string; form: string };
const year = (val: number, y = 2025): Row => ({ val, start: `${y}-01-01`, end: `${y}-12-31`, form: "10-K" });
const on = (val: number, end = "2026-09-30"): Row => ({ val, end, form: "10-Q" });
const usd = (...rows: Row[]) => ({ units: { USD: rows } });
const healthy = () => ({
  NetIncomeLoss: usd(year(20)), Revenues: usd(year(100)),
  StockholdersEquity: usd(on(100)), Liabilities: usd(on(50)),
}) as Record<string, unknown>;

test("a healthy, current filer passes with the expected ratios", () => {
  const r = assessCompanyFacts("X", healthy(), NOW);
  assert.deepEqual([r.pass, r.roePct, r.profitMarginPct, r.debtEquity], [true, 20, 20, 0.5]);
});

test("a debt figure from another date is never paired with today's equity", () => {
  // Dover: Liabilities last filed for 2009, equity current.
  const stale = { ...healthy(), Liabilities: usd(on(5, "2009-09-30")) };
  const r = assessCompanyFacts("DOV", stale, NOW);
  assert.equal(r.pass, false);
  assert.equal(r.debtEquity, null);
  // The same filer also states total liabilities and equity: derive from that.
  const derived = assessCompanyFacts("DOV", { ...stale, LiabilitiesAndStockholdersEquity: usd(on(180)) }, NOW);
  assert.deepEqual([derived.pass, derived.debtEquity], [true, 0.8]);
});

test("old, future and undated figures are unknown, not a pass", () => {
  for (const facts of [
    { ...healthy(), NetIncomeLoss: usd(year(20, 2023)), Revenues: usd(year(100, 2023)) },
    { ...healthy(), NetIncomeLoss: usd(year(20, 2027)), Revenues: usd(year(100, 2027)) },
    { ...healthy(), StockholdersEquity: usd(on(100, "2025-06-30")), Liabilities: usd(on(50, "2025-06-30")) },
  ]) {
    const r = assessCompanyFacts("X", facts, NOW);
    assert.deepEqual([r.pass, r.status], [false, "unknown"]);
  }
});

test("currencies are never mixed", () => {
  // Income in CNY and USD, equity in both: ROE is 10x too high if pooled.
  const two = (cny: Row, dollars: Row) => ({ units: { CNY: [cny], USD: [dollars] } });
  const facts = {
    NetIncomeLoss: two(year(35), year(5)), Revenues: two(year(210), year(30)),
    StockholdersEquity: two(on(700), on(100)), Liabilities: two(on(350), on(50)),
  };
  const r = assessCompanyFacts("X", facts, NOW);
  assert.deepEqual([r.roePct, r.pass], [5, false]);
  assert.equal(periodMatchedAnnual({ NetIncomeLoss: { units: { CNY: [year(35)] } }, Revenues: usd(year(30)) }), null);
});

test("missing or malformed facts never pass and never throw", () => {
  for (const key of Object.keys(healthy()))
    for (const bad of [undefined, null, {}, { units: null }, { units: { USD: "x" } }, usd({ ...on(1), val: NaN })])
      assert.equal(assessCompanyFacts("X", { ...healthy(), [key]: bad }, NOW).pass, false, key);
});

test("negative equity cannot pass through a sign accident", () => {
  for (const [ni, rev] of [[20, 100], [-20, 100], [-20, -100], [20, -100]])
    assert.equal(assessCompanyFacts("X", {
      ...healthy(), NetIncomeLoss: usd(year(ni)), Revenues: usd(year(rev)), StockholdersEquity: usd(on(-100)),
    }, NOW).pass, false);
});

test("hand-entered figures expire too", () => {
  assert.equal(manualFundamentals("AI.PA", NOW)?.pass, true);
  assert.equal(manualFundamentals("AI.PA", new Date("2027-12-25T00:00:00Z"))?.status, "unknown");
  assert.equal(manualFundamentals("SW.PA", NOW)?.pass, false);
});
