import test from "node:test";
import assert from "node:assert/strict";
import { compareBuyCohorts } from "../src/lib/cohort-comparison.ts";

test("cohort comparison requires the ledger gate and both BUY samples", () => {
  const ready = { n: 50, mean_net_excess: 0.02 };
  const thin = { n: 1, mean_net_excess: 0.8 };
  assert.equal(compareBuyCohorts(ready, ready, false).deltaPoints, null);
  assert.equal(compareBuyCohorts(thin, ready, true).deltaPoints, null);
  assert.deepEqual(compareBuyCohorts(ready, thin, true),
    { controlGap: 0, candidateGap: 49, deltaPoints: null });
  assert.equal(compareBuyCohorts(ready, undefined, true).candidateGap, null);
  assert.equal(compareBuyCohorts(ready, { n: 50, mean_net_excess: null }, true).deltaPoints, null);
  assert.equal(compareBuyCohorts(ready, ready, true).deltaPoints, 0);
  assert.equal(compareBuyCohorts(ready, { n: 70, mean_net_excess: 0 }, true).deltaPoints, -2);
});
