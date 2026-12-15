import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, openingCash, queueOrder, startSimulation, usableHistory } from "../src/lib/simulation";

const bars = [
  { time: 1, open: 80, close: 90 },
  { time: 2, open: 100, close: 104 },
  { time: 3, open: 120, close: 130 },
];
const buy = { side: "Buy", quantity: 1 } as const;
const initial = startSimulation();

test("exact cent debits survive floating point noise without losing adverse rounding", () => {
  const pending = queueOrder(initial, bars, { ...buy, quantity: 2000 });
  const atOpen = (open: number) => advance(pending, [bars[0], { ...bars[1], open }]);
  assert.equal(atOpen(0.01).cash, 997899);
  assert.equal(atOpen(0.010000001).cash, 997898);
});

test("pending orders are blind to future prices and cannot stack", () => {
  const pending = queueOrder(initial, bars, buy);
  assert.deepEqual(pending, queueOrder(initial, [bars[0], bars[2]], buy));
  assert.equal(pending.cash, openingCash);
  assert.equal(queueOrder(pending, bars, buy), pending);
  const held = advance(pending, bars);
  assert.equal(held.cash, openingCash - 10105);
  assert.equal(held.units, 1);
  assert.equal(held.events[0].time, 2);
  const closed = advance(queueOrder(held, bars, { side: "Sell", quantity: 1 }), bars);
  assert.equal(closed.cash, openingCash + 2000 - 200 - 11);
  assert.equal(closed.units, 0);
  assert.equal(closed.fees, 200);
  assert.equal(closed.slippageCost, 11);
  assert.equal(advance(closed, bars), closed);
  assert.equal(queueOrder(closed, bars, buy), closed);
});

test("no shorts, invalid sizes, borrowing or fees on rejected orders", () => {
  assert.equal(queueOrder(initial, bars, { side: "Sell", quantity: 1 }), initial);
  for (const quantity of [0, -1, 0.1, NaN, Infinity, 10001]) {
    assert.equal(queueOrder(initial, bars, { ...buy, quantity }), initial);
  }
  const failed = advance(queueOrder(initial, bars, { ...buy, quantity: 100 }), bars);
  assert.equal(failed.cash, openingCash);
  assert.equal(failed.fees, 0);
  assert.equal(failed.units, 0);
  assert.match(failed.events[0].message, /rejected/);
});

test("unusable or nonchronological histories fail closed", () => {
  assert.equal(usableHistory(bars), true);
  for (const bad of [[], [bars[0]], [bars[0], bars[0]], [...bars].reverse(),
    [bars[0], { ...bars[1], close: NaN }], [bars[0], { ...bars[1], open: 0 }]]) {
    assert.equal(usableHistory(bad), false);
  }
});
