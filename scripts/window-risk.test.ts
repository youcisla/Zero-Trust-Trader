import { test } from "node:test";
import assert from "node:assert/strict";
import { windowRisk } from "../src/lib/window-risk.ts";

const series = (...prices: number[]) => prices.map((close, time) => ({ time, close }));

test("drawdown respects peak order and distinguishes the last decline from the worst", () => {
  assert.deepEqual(windowRisk(series(50, 100, 80, 60, 90)), {
    maxDrawdown: -40, worstChange: -25, underwater: -10,
  });
  assert.deepEqual(windowRisk(series(50, 100, 110)), {
    maxDrawdown: 0, worstChange: 10, underwater: 0,
  });
  assert.deepEqual(windowRisk(series(100, 50, 125)), {
    maxDrawdown: -50, worstChange: -50, underwater: 0,
  });
});

test("no risk figures from incomplete, invalid or unordered data", () => {
  for (const bars of [[], series(1), series(1, 0), series(-1, 1), series(1, NaN, 2),
    series(1, Infinity), series(1, 2).reverse(), [...series(1), ...series(2)],
    [...series(1), { time: NaN, close: 1 }]]) {
    assert.equal(windowRisk(bars), null);
  }
});
