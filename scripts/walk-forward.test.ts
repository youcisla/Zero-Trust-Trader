import { test } from "node:test";
import assert from "node:assert/strict";
import { walkForward } from "../src/lib/walk-forward.ts";

const series = () => Array.from({ length: 453 }, (_, i) => ({
  time: (i + 1) * 86400, open: 100, close: 100,
}));

test("flat prices keep trend in cash and charge hold both sides", () => {
  const result = walkForward(series())!;
  assert.equal(result.folds.length, 2);
  assert.equal(result.folds[0].to, result.folds[1].from);
  assert.equal(result.exposure, 0);
  assert.equal(result.folds[0].hold.net, .999 ** 2 - 1);
  assert.equal(result.median, 1 - .999 ** 2);
});

test("signal enters next open, misses overnight rally, incurs drawdown and two costs", () => {
  const bars = series();
  bars[200].close = 101;
  bars[201].open = 200;
  const fold = walkForward(bars)!.folds[0];
  assert.equal(fold.trend.entries, 1);
  assert.equal(fold.trend.invested, 1);
  assert.equal(fold.trend.net, .999 ** 2 / 2 - 1);
  assert.equal(fold.trend.drawdown, fold.trend.net);
  assert.ok(fold.stressed.net < fold.trend.net);
  bars[326].close = 500;
  bars[327].open = 500;
  assert.deepEqual(walkForward(bars)!.folds[0], fold);
});

test("short, disordered or invalid samples withhold results", () => {
  assert.equal(walkForward(series().slice(1)), null);
  for (const bad of [{ time: 1 }, { open: 0 }, { close: NaN }, { open: Infinity }]) {
    const bars = series();
    Object.assign(bars[200], bad);
    assert.equal(walkForward(bars), null);
  }
});
