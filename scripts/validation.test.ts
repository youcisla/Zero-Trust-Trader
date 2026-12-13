// G3 validation harness tests (QUANT-14, QUANT-12/13). Methodology
// only: every fixture is constructed with a hand-checkable answer,
// calculations shown in comments. No strategy result is asserted and
// nothing here is evidence of an edge.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bonferroniAdjustedPValues,
  bonferroniThreshold,
  bootstrapMeanCi,
  cpcvSplits,
  deflatedSharpeRatio,
  detectableMeanEffect,
  holmAdjustedPValues,
  holmRejections,
  minimumSampleSizeForMeanEffect,
  normalCdf,
  normalQuantile,
  powerForMeanEffect,
  probabilisticSharpeRatio,
  probabilityOfBacktestOverfitting,
  seededRng,
  sharpeRatio,
  sharpeStats,
  walkForwardSplits,
} from "../src/lib/validation.ts";

const near = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b} (eps ${eps})`);

// --- normal CDF / quantile -------------------------------------------------

test("normalCdf/quantile match textbook values", () => {
  near(normalCdf(0), 0.5);
  near(normalCdf(1), 0.8413447461);
  near(normalCdf(-1.9599639845), 0.025);
  near(normalCdf(2.5), 0.9937903347);
  near(normalQuantile(0.975), 1.9599639845, 1e-8);
  near(normalQuantile(0.8), 0.8416212336, 1e-8);
  near(normalQuantile(0.5), 0, 1e-12);
  assert.throws(() => normalQuantile(0), /in \(0, 1\)/);
  assert.throws(() => normalQuantile(1), /in \(0, 1\)/);
});

// --- walk-forward splits ---------------------------------------------------

test("walk-forward expanding: purge = label horizon, embargo before it", () => {
  // n=20, first test at 10, testSize=step=3, labelHorizon=2, embargo=1.
  // Fold layout [train][embargo 1][purge 2][test 3]:
  //  fold0: train 0..6, embargoed [7], purged [8,9],   test 10..12
  //  fold1: train 0..9, embargoed [10], purged [11,12], test 13..15
  //  fold2: train 0..12, embargoed [13], purged [14,15], test 16..18
  //  next test would start at 19 and need 19..21 > n, so 3 folds.
  // Purged indices are exactly those whose label (i, i+2] reaches the
  // test block: i=8 -> label ends 10 = test start; i=7 ends 9 < 10,
  // so 7 is embargo buffer, not purge.
  const splits = walkForwardSplits({
    n: 20, initialTrainSize: 10, testSize: 3, labelHorizon: 2, embargo: 1,
  });
  assert.equal(splits.length, 3);
  assert.deepEqual(splits[0].trainIndices, [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(splits[0].embargoedIndices, [7]);
  assert.deepEqual(splits[0].purgedIndices, [8, 9]);
  assert.deepEqual(splits[0].testIndices, [10, 11, 12]);
  assert.deepEqual(splits[1].trainIndices, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(splits[1].embargoedIndices, [10]);
  assert.deepEqual(splits[1].purgedIndices, [11, 12]);
  assert.deepEqual(splits[2].testIndices, [16, 17, 18]);
  for (const s of splits) {
    const lastTrain = Math.max(...s.trainIndices);
    // No train label reaches into test, embargo gap honoured.
    assert.ok(lastTrain + 2 < Math.min(...s.testIndices));
  }
});

test("walk-forward rolling keeps candidate window fixed; no purge/embargo is contiguous", () => {
  const rolling = walkForwardSplits({
    n: 20, initialTrainSize: 10, testSize: 3, labelHorizon: 2, embargo: 1, mode: "rolling",
  });
  // Fold1 candidate is 3..12, minus embargo [10] and purge [11,12].
  assert.deepEqual(rolling[1].trainIndices, [3, 4, 5, 6, 7, 8, 9]);
  const plain = walkForwardSplits({ n: 12, initialTrainSize: 6, testSize: 2 });
  assert.deepEqual(plain.map((s) => s.testIndices), [[6, 7], [8, 9], [10, 11]]);
  assert.deepEqual(plain[0].trainIndices, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(plain[0].purgedIndices, []);
});

test("walk-forward rejects degenerate geometry", () => {
  // Purge+embargo would eat the whole initial train set.
  assert.throws(
    () => walkForwardSplits({ n: 20, initialTrainSize: 3, testSize: 3, labelHorizon: 2, embargo: 1 }),
    /must exceed labelHorizon \+ embargo/,
  );
  assert.throws(
    () => walkForwardSplits({ n: 10, initialTrainSize: 9, testSize: 3 }),
    /no complete test block/,
  );
  assert.throws(
    () => walkForwardSplits({ n: 10.5, initialTrainSize: 5, testSize: 2 }),
    /integer/,
  );
});

// --- CPCV splits -----------------------------------------------------------

test("CPCV: all C(4,2)=6 combos, purge before test blocks, embargo after", () => {
  // n=12, 4 groups of 3: G0=0..2 G1=3..5 G2=6..8 G3=9..11,
  // labelHorizon=1, embargo=1.
  // Test {G0,G2}: test 0..2,6..8. Candidates 3,4,5,9,10,11.
  //   embargoed: 3 (right after G0), 9 (right after G2).
  //   purged: 5 (label (5,6] reaches G2 start 6).
  //   train: 4,10,11.
  // Test {G0,G1}: test 0..5, candidates 6..11, embargoed [6],
  //   nothing to purge (no test block ahead), train 7..11.
  const splits = cpcvSplits({ n: 12, nGroups: 4, nTestGroups: 2, labelHorizon: 1, embargo: 1 });
  assert.equal(splits.length, 6);
  assert.deepEqual(splits.map((s) => s.testGroups), [
    [0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3],
  ]);
  assert.deepEqual(splits[0].testIndices, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(splits[0].embargoedIndices, [6]);
  assert.deepEqual(splits[0].purgedIndices, []);
  assert.deepEqual(splits[0].trainIndices, [7, 8, 9, 10, 11]);
  assert.deepEqual(splits[1].testIndices, [0, 1, 2, 6, 7, 8]);
  assert.deepEqual(splits[1].embargoedIndices, [3, 9]);
  assert.deepEqual(splits[1].purgedIndices, [5]);
  assert.deepEqual(splits[1].trainIndices, [4, 10, 11]);
  for (const s of splits) {
    const all = [...s.trainIndices, ...s.testIndices, ...s.purgedIndices, ...s.embargoedIndices];
    assert.deepEqual([...all].sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i),
      "every index classified exactly once");
    for (const i of s.trainIndices) {
      for (const t of s.testIndices) {
        assert.ok(!(i < t && i + 1 >= t), `train ${i} label leaks into test ${t}`);
      }
    }
  }
});

test("CPCV: uneven groups differ by at most one; bounds and degeneracy throw", () => {
  // n=10, 3 groups -> sizes 4,3,3 (remainder to earliest groups).
  const splits = cpcvSplits({ n: 10, nGroups: 3, nTestGroups: 1 });
  assert.deepEqual(splits.map((s) => s.testIndices), [[0, 1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  // C(20,10) = 184756 > default maxSplits 2000.
  assert.throws(() => cpcvSplits({ n: 100, nGroups: 20, nTestGroups: 10 }), /exceeds maxSplits/);
  // Embargo eats the entire train side of the first split.
  assert.throws(
    () => cpcvSplits({ n: 4, nGroups: 2, nTestGroups: 1, embargo: 2 }),
    /empty train set/,
  );
  assert.throws(() => cpcvSplits({ n: 3, nGroups: 4, nTestGroups: 1 }), /at least nGroups/);
});

// --- Sharpe / PSR / DSR ----------------------------------------------------

// Fixture returns (per-period excess). By hand:
//   values: .01, -.005, .02, 0, .015, -.01, .005, .01  (n=8)
//   mean = 0.045/8 = 0.005625
//   sample sd = 0.0101550480...  -> SR = 0.005625/0.0101550480 = 0.5539117094
//   population moments: skew = -0.1794413714, kurtosis = 1.9114521842
//   PSR denominator sqrt(1 - skew*SR + ((kurt-1)/4)*SR^2)
//     = sqrt(1 + 0.099382... + 0.069921...) = 1.0813450893
const FIXTURE_RETURNS = [0.01, -0.005, 0.02, 0, 0.015, -0.01, 0.005, 0.01];

test("sharpeStats matches hand-computed mean/sd/SR/skew/kurtosis", () => {
  const s = sharpeStats(FIXTURE_RETURNS);
  assert.equal(s.n, 8);
  near(s.mean, 0.005625, 1e-12);
  near(s.sd, 0.01015504801, 1e-9);
  near(s.sharpe, 0.55391170941, 1e-9);
  near(s.skew, -0.17944137135, 1e-9);
  near(s.kurtosis, 1.91145218418, 1e-9);
  // Annualised: 0.5539117094 * sqrt(252) = 8.7930757883 (iid assumption).
  near(sharpeRatio(FIXTURE_RETURNS, 252), 8.79307578827, 1e-8);
  assert.throws(() => sharpeStats([0.01, 0.01, 0.01, 0.01]), /zero variance/);
  assert.throws(() => sharpeStats([0.01, Number.NaN, 0.02, 0.03]), /finite/);
  assert.throws(() => sharpeStats([0.01, 0.02]), /at least 4/);
});

test("PSR and DSR match Bailey/López de Prado hand calculation", () => {
  // PSR(0): z = 0.5539117094 * sqrt(7) / 1.0813450893 = 1.3552682172
  //         Phi(z) = 0.9123339414
  near(probabilisticSharpeRatio(FIXTURE_RETURNS), 0.91233394136);
  // DSR, N=10 trials, V=0.01 (sd of trial Sharpes = 0.1):
  //   SR0 = 0.1 * [ (1-gamma)*Phi^-1(0.9) + gamma*Phi^-1(1 - 1/(10e)) ]
  //       = 0.1 * [ 0.4227843*1.2815516 + 0.5772157*1.834... ] = 0.1574598301
  //   z = (0.5539117094 - 0.1574598301) * sqrt(7) / 1.0813450893 = 0.9700077151
  //   DSR = Phi(z) = 0.8339786767
  const dsr10 = deflatedSharpeRatio({
    returns: FIXTURE_RETURNS, trialCount: 10, trialSharpeVariance: 0.01,
  });
  near(dsr10.expectedMaxSharpeUnderNull, 0.15745983013, 1e-8);
  near(dsr10.deflatedSharpeRatio, 0.83397867675);
  // More trials tried -> higher null bar -> lower DSR. N=100:
  //   SR0 = 0.2530602893, DSR = 0.7691650558.
  const dsr100 = deflatedSharpeRatio({
    returns: FIXTURE_RETURNS, trialCount: 100, trialSharpeVariance: 0.01,
  });
  near(dsr100.expectedMaxSharpeUnderNull, 0.25306028932, 1e-8);
  near(dsr100.deflatedSharpeRatio, 0.76916505578);
  assert.ok(dsr100.deflatedSharpeRatio < dsr10.deflatedSharpeRatio);
  // N=1: no selection, SR0 = 0, DSR collapses to PSR(0).
  const dsr1 = deflatedSharpeRatio({ returns: FIXTURE_RETURNS, trialCount: 1 });
  near(dsr1.expectedMaxSharpeUnderNull, 0, 1e-12);
  near(dsr1.deflatedSharpeRatio, probabilisticSharpeRatio(FIXTURE_RETURNS), 1e-12);
});

test("DSR derives N and V from trialSharpes and refuses missing trial accounting", () => {
  // Trial Sharpes [-0.1, 0, 0.1]: sample variance = (0.01+0+0.01)/2 = 0.01, N=3.
  // SR0 = 0.0852804496, DSR = 0.8742287086 (same fixture returns).
  const r = deflatedSharpeRatio({ returns: FIXTURE_RETURNS, trialSharpes: [-0.1, 0, 0.1] });
  assert.equal(r.trialCount, 3);
  near(r.trialSharpeVariance, 0.01, 1e-12);
  near(r.expectedMaxSharpeUnderNull, 0.08528044962, 1e-8);
  near(r.deflatedSharpeRatio, 0.87422870862);
  // The trial count is the point: omitting it must fail, not default.
  assert.throws(() => deflatedSharpeRatio({ returns: FIXTURE_RETURNS }), /trialCount/);
  assert.throws(
    () => deflatedSharpeRatio({ returns: FIXTURE_RETURNS, trialCount: 10 }),
    /variance is 0/,
  );
  assert.throws(
    () => deflatedSharpeRatio({ returns: FIXTURE_RETURNS, trialCount: 5, trialSharpes: [0.1, 0.2] }),
    /disagrees/,
  );
});

// --- PBO via CSCV ----------------------------------------------------------

test("PBO = 1 when the in-sample winner is always the out-of-sample loser", () => {
  // T=4, 2 blocks of 2, strategies A,B (mean metric).
  // A = [10,10,-10,-10], B = [0,0,0,0].
  // IS block0: A mean 10 > B 0, pick A; OOS A -10 < B 0, rank 1,
  //   omega = 1/(2+1) = 1/3 <= 0.5 -> overfit.
  // IS block1: B 0 > A -10, pick B; OOS B 0 < A 10, rank 1, omega 1/3.
  // PBO = 2/2 = 1. Logit = ln((1/3)/(2/3)) = -ln 2.
  const r = probabilityOfBacktestOverfitting(
    [[10, 0], [10, 0], [-10, 0], [-10, 0]],
    { nBlocks: 2 },
  );
  assert.equal(r.pbo, 1);
  assert.equal(r.combinations, 2);
  assert.deepEqual(r.chosenStrategyIndices, [0, 1]);
  near(r.relativeRanks[0], 1 / 3, 1e-12);
  near(r.logits[0], -Math.LN2, 1e-12);
});

test("PBO = 0 for a persistent winner, 0.5 for a half-persistent field", () => {
  // A always 10, B always 0: IS pick A both ways, OOS rank 2,
  // omega = 2/3 > 0.5 both ways -> PBO 0.
  const persistent = probabilityOfBacktestOverfitting(
    [[10, 0], [10, 0], [10, 0], [10, 0]],
    { nBlocks: 2 },
  );
  assert.equal(persistent.pbo, 0);
  // 4 strategies, T=4, blocks of 2 (means per block):
  //   A: block0 10, block1 -5    B: 0, 0
  //   C: block0 5,  block1 5     D: -1, -1
  // IS block0: pick A (10); OOS A=-5 is worst of {-5,0,5,-1},
  //   rank 1, omega = 1/5 = 0.2 -> overfit.
  // IS block1: pick C (5); OOS C=5, only A=10 above it,
  //   rank 3, omega = 3/5 = 0.6 -> not overfit.
  // PBO = 1/2.
  const half = probabilityOfBacktestOverfitting(
    [[10, 0, 5, -1], [10, 0, 5, -1], [-5, 0, 5, -1], [-5, 0, 5, -1]],
    { nBlocks: 2 },
  );
  assert.equal(half.pbo, 0.5);
  assert.deepEqual(half.chosenStrategyIndices, [0, 2]);
  near(half.relativeRanks[0], 0.2, 1e-12);
  near(half.relativeRanks[1], 0.6, 1e-12);
});

test("PBO validates shape, block parity, bounds, and Sharpe degeneracy", () => {
  assert.throws(
    () => probabilityOfBacktestOverfitting([[1, 2], [3, 4]], { nBlocks: 3 }),
    /even/,
  );
  assert.throws(
    () => probabilityOfBacktestOverfitting([[1, 2], [3], [4, 5], [6, 7]], { nBlocks: 2 }),
    /rectangular|at least/,
  );
  assert.throws(
    () => probabilityOfBacktestOverfitting([[1], [2], [3], [4]], { nBlocks: 2 }),
    /nStrategies/,
  );
  // Constant strategy B has zero variance in each half under Sharpe.
  assert.throws(
    () =>
      probabilityOfBacktestOverfitting([[10, 0], [12, 0], [-10, 0], [-12, 0]], {
        nBlocks: 2, metric: "sharpe",
      }),
    /zero variance/,
  );
  // Same matrix is fine under the mean metric.
  const r = probabilityOfBacktestOverfitting(
    [[10, 0], [12, 0], [-10, 0], [-12, 0]],
    { nBlocks: 2, metric: "mean" },
  );
  assert.equal(r.pbo, 1);
});

// --- bootstrap -------------------------------------------------------------

test("seeded RNG is deterministic and in [0, 1)", () => {
  const a = seededRng(42);
  const b = seededRng(42);
  const seqA = Array.from({ length: 5 }, () => a());
  assert.deepEqual(seqA, Array.from({ length: 5 }, () => b()));
  // First mulberry32(42) output, computed independently of this code.
  near(seqA[0], 0.60110375192, 1e-9);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));
  assert.throws(() => seededRng(-1), /seed/);
});

test("bootstrap CI matches independently simulated resamples (seed 42)", () => {
  // returns [0,3,6], n=3, 10 iterations, seed 42. Resample indices
  // floor(rng()*3) per draw, simulated independently:
  //   [1,1,2]->4  [2,0,1]->3  [0,1,2]->3  [1,0,2]->3  [2,0,0]->2
  //   [1,2,1]->4  [0,1,2]->3  [0,1,0]->1  [0,0,0]->0  [2,1,0]->3
  // Bootstrap means sorted: [0,1,2,3,3,3,3,3,4,4].
  // 95% percentile CI, type-7 quantiles:
  //   q(0.025): h=9*0.025=0.225 -> 0 + 0.225*(1-0) = 0.225
  //   q(0.975): h=8.775 -> 4 + 0.775*(4-4) = 4
  // Bootstrap SE = sample sd of means = sqrt(14.4/9) = 1.2649110641.
  const r = bootstrapMeanCi([0, 3, 6], { iterations: 10, seed: 42 });
  near(r.mean, 3, 1e-12);
  near(r.ciLow, 0.225, 1e-12);
  near(r.ciHigh, 4, 1e-12);
  near(r.bootstrapStdError, 1.26491106407, 1e-9);
  // Same seed -> identical result; constant series -> degenerate CI at c.
  assert.deepEqual(bootstrapMeanCi([0, 3, 6], { iterations: 10, seed: 42 }), r);
  const flat = bootstrapMeanCi([2, 2, 2], { iterations: 100, seed: 7 });
  near(flat.ciLow, 2, 1e-12);
  near(flat.ciHigh, 2, 1e-12);
  assert.throws(() => bootstrapMeanCi([1], { iterations: 100 }), /at least 2/);
  assert.throws(() => bootstrapMeanCi([1, 2], { iterations: 5 }), /iterations/);
});

// --- power / minimum sample (QUANT-12) -------------------------------------

test("minimum sample: 0.1R effect at sd 1R needs 785, not 50", () => {
  // z_{0.975} = 1.959964, z_{0.8} = 0.841621, sum = 2.801585.
  // n = (2.801585 * 1 / 0.1)^2 = 784.888 -> ceil 785.
  assert.equal(minimumSampleSizeForMeanEffect(0.1, 1), 785);
  // Sign of the effect does not matter.
  assert.equal(minimumSampleSizeForMeanEffect(-0.1, 1), 785);
  // 0.5R effect: (2.801585/0.5)^2 = 31.396 -> 32.
  assert.equal(minimumSampleSizeForMeanEffect(0.5, 1), 32);
  // Bonferroni over 877 screened symbols: alpha' = 0.05/877,
  // z_{1-alpha'/2} = 4.024846..., sum with z_{0.8} = 4.866468,
  // n = (4.866468/0.1)^2 = 2368.25 -> 2369.
  assert.equal(minimumSampleSizeForMeanEffect(0.1, 1, { tests: 877 }), 2369);
});

test("detectable effect at n=50 is ~0.40R; power at n=785 is ~0.8", () => {
  // 2.801585 / sqrt(50) = 0.396204. An n>=50 bar is underpowered
  // for anything like a 0.1R edge (QUANT-12).
  near(detectableMeanEffect(50, 1), 0.39620398116, 1e-9);
  near(powerForMeanEffect(785, 0.1, 1), 0.80005692688);
  // At n=50 the power for 0.1R is far below 0.8.
  assert.ok(powerForMeanEffect(50, 0.1, 1) < 0.2);
  assert.throws(() => minimumSampleSizeForMeanEffect(0, 1), /non-zero/);
  assert.throws(() => minimumSampleSizeForMeanEffect(0.1, 0), /sd/);
  assert.throws(() => detectableMeanEffect(0, 1), /"n"|n must/);
});

// --- multiplicity (QUANT-13) -----------------------------------------------

test("Bonferroni and Holm adjusted p-values, hand-computed", () => {
  // p = [0.01, 0.04, 0.03], m = 3.
  // Bonferroni: [0.03, 0.12, 0.09].
  assert.deepEqual(
    bonferroniAdjustedPValues([0.01, 0.04, 0.03]).map((p) => Math.round(p * 1e12) / 1e12),
    [0.03, 0.12, 0.09],
  );
  // Holm: sorted p 0.01,0.03,0.04 -> raw 3*0.01=0.03, 2*0.03=0.06,
  // 1*0.04=0.04; enforce monotonicity -> 0.03,0.06,0.06 sorted,
  // back in original order [0.03, 0.06, 0.06].
  const holm = holmAdjustedPValues([0.01, 0.04, 0.03]);
  near(holm[0], 0.03, 1e-12);
  near(holm[1], 0.06, 1e-12);
  near(holm[2], 0.06, 1e-12);
  // Holm is never more conservative than Bonferroni.
  const bonf = bonferroniAdjustedPValues([0.01, 0.04, 0.03]);
  holm.forEach((p, i) => assert.ok(p <= bonf[i] + 1e-15));
  // At alpha 0.05 only the first hypothesis is rejected by Holm.
  assert.deepEqual(holmRejections([0.01, 0.04, 0.03], 0.05), [true, false, false]);
  // Adjusted values cap at 1.
  assert.deepEqual(bonferroniAdjustedPValues([0.6, 0.9]), [1, 1]);
  assert.deepEqual(holmAdjustedPValues([0.6, 0.9]), [1, 1]);
  // 877-symbol screening threshold: 0.05/877 = 5.7013e-5.
  near(bonferroniThreshold(0.05, 877), 0.00005701254276, 1e-12);
  assert.throws(() => holmAdjustedPValues([0.01, 1.2]), /\[0, 1\]/);
  assert.throws(() => bonferroniAdjustedPValues([]), /at least 1/);
});
