import { test } from "node:test";
import assert from "node:assert/strict";
import { backtest, completedDailyBars, isoDay, type Rule } from "../src/lib/backtest.ts";

const sample = (length = 205) => Array.from({ length }, (_, i) =>
  ({ time: 1609459200 + i * 86400, close: 100, open: 100 }));

test("daily OHLC must be coherent and at least 24 hours old at refresh", () => {
  const bars = sample(3).map((b) => ({ ...b, low: 99, high: 101 }));
  const now = "2021-01-03T00:00:00Z";
  assert.deepEqual(completedDailyBars(bars, now), bars.slice(0, 2));
  assert.equal(completedDailyBars(bars, "invalid"), null);
  bars[0].high = 90;
  assert.equal(completedDailyBars(bars, now), null);
});

test("all rules enter on the next open, exclude prior gaps and pay both sides", () => {
  const bars = sample();
  bars[199].close = 110;
  bars[200].open = 200;
  for (const rule of ["channel", "cross", "trend_200d"] as Rule[]) {
    const result = backtest(bars, rule, 10)!;
    assert.equal(result.trades[0].start, bars[200].time);
    assert.equal(result.net, .999 ** 2 / 2 - 1);
    assert.equal(result.drawdown, result.net);
    assert.ok(result.stressed < result.net);
    assert.equal(result.expectancy, result.net);
  }
});

test("date range uses earlier warm-up, exits at end, ignores later prices", () => {
  const bars = sample(800);
  bars[399].close = 101;
  bars[401].open = 110;
  const run = () => backtest(bars, "cross", 0, isoDay(bars[400].time), isoDay(bars[401].time))!;
  const result = run();
  assert.equal(result.curve.length, 2);
  assert.equal(result.net, result.hold);
  assert.equal(result.exposure, 1);
  bars[401].close = 1;
  bars[402].open = 1;
  assert.deepEqual(run(), result);
  assert.equal(backtest(bars, "cross", 0)!.curve.length, 600);
});

test("reject malformed inputs, withhold expectancy for zero trades", () => {
  assert.equal(backtest(sample(), "channel", 10)?.expectancy, null);
  for (const cost of [-1, 501, NaN, 1.5]) assert.equal(backtest(sample(), "cross", cost), null);
  assert.equal(backtest(sample(201), "cross", 0), null);
  for (const bad of [{ time: 1609459200 }, { open: 0 }, { close: NaN }]) {
    const bars = sample();
    Object.assign(bars[50], bad);
    assert.equal(backtest(bars, "cross", 0), null);
  }
});
