// Momentum maths + small pure helpers (ticker validation, formatting,
// strategy ranking, default scan set). No network: every input is a
// constructed series with a hand-checkable answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultScanSet, momentum } from "../src/lib/yahoo.ts";
import { fmtPct, validTicker } from "../src/lib/utils.ts";
import { defaultStrategy, getStrategy, rankedStrategies } from "../src/lib/strategies.ts";
import { UNIVERSE } from "../src/lib/universe.ts";

const near = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b}`);

test("momentum of a flat series is exactly zero and not above the 200d average", () => {
  const m = momentum(Array(300).fill(100));
  near(m.ret12m, 0);
  near(m.ret1m, 0);
  near(m.mom, 0);
  assert.equal(m.above200d, false); // equal to the average is not above it
});

test("momentum: 12m return minus 1m return on a constructed series", () => {
  // 252 bars: starts at 100, flat, then last bar 120; bar 22-from-end is 100.
  const closes = Array(252).fill(100);
  closes[251] = 120;
  const m = momentum(closes);
  near(m.ret12m, 0.2); // 120/100 - 1, using closes[n-252]
  near(m.ret1m, 0.2); // 120/100 - 1, using closes[n-22]
  near(m.mom, 0); // all of the gain is in the last month -> 12-1 momentum 0
  assert.equal(m.above200d, true);
});

test("momentum: steady rise has positive 12-1 momentum", () => {
  const closes = Array.from({ length: 300 }, (_, i) => 100 + i); // +1 per bar
  const m = momentum(closes);
  assert.ok(m.ret12m > m.ret1m && m.mom > 0, `mom should be positive, got ${m.mom}`);
  assert.equal(m.above200d, true);
});

test("momentum: falling series is below its 200d average with negative momentum", () => {
  const closes = Array.from({ length: 300 }, (_, i) => 400 - i);
  const m = momentum(closes);
  assert.ok(m.mom < 0);
  assert.equal(m.above200d, false);
});

test("defaultScanSet respects the limit, has unique symbols from the catalogue", () => {
  const known = new Set(UNIVERSE.map((i) => i.symbol));
  for (const limit of [10, 160]) {
    const set = defaultScanSet(limit);
    assert.ok(set.length > 0 && set.length <= limit);
    assert.equal(new Set(set.map((i) => i.symbol)).size, set.length, "scan set must not repeat symbols");
    assert.ok(set.every((i) => known.has(i.symbol)));
  }
});

test("validTicker accepts real symbols and rejects junk / injection", () => {
  for (const ok of ["AAPL", "AI.PA", "BTC-USD", "^FCHI", "EURUSD=X", "BRK-B"]) {
    assert.equal(validTicker(ok), true, ok);
  }
  for (const bad of ["", "  ", "<script>", "AAPL;DROP", "a b", "../../etc", "A".repeat(40)]) {
    assert.equal(validTicker(bad), false, JSON.stringify(bad));
  }
});

test("fmtPct always carries a sign", () => {
  assert.equal(fmtPct(1.234), "+1.2%");
  assert.equal(fmtPct(-1.234), "-1.2%");
  assert.equal(fmtPct(0), "+0.0%");
});

test("strategies are ranked by total score, scores within 0-100, ids unique", () => {
  const ranked = rankedStrategies();
  assert.ok(ranked.length >= 5);
  for (let i = 1; i < ranked.length; i++) {
    assert.ok(ranked[i - 1].total >= ranked[i].total, "ranking must be descending");
  }
  for (const s of ranked) {
    assert.ok(s.total >= 0 && s.total <= 100, `${s.id} total ${s.total} out of range`);
    assert.ok(s.breakdown.length > 0);
  }
  assert.equal(new Set(ranked.map((s) => s.id)).size, ranked.length);
  assert.equal(defaultStrategy().id, ranked[0].id);
  assert.equal(getStrategy(ranked[0].id)?.id, ranked[0].id);
  assert.equal(getStrategy("no-such-strategy"), null);
});
