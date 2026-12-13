// G3 quant validation harness — methodology only (QUANT-14, QUANT-12/13).
//
// Effective model for this task: Muse Spark (owner-approved
// latest-top-model-available; see docs/ztt-2.0/README.md model policy).
//
// WHAT THIS IS: pure, deterministic, offline statistical helpers for a
// future pre-registered replay: purged/embargoed walk-forward splits,
// combinatorial purged cross-validation (CPCV) splits, Sharpe /
// Probabilistic / Deflated Sharpe Ratio, Probability of Backtest
// Overfitting via combinatorially symmetric cross-validation (CSCV),
// a seeded bootstrap CI for a mean, normal-approximation power /
// minimum-sample helpers, and Bonferroni/Holm multiplicity control.
//
// WHAT THIS IS NOT: evidence of an edge. Nothing here is wired into
// decisions, scanning, or trading, and no strategy result is computed
// in this file. The harness alone does not pass gate G3: that still
// needs point-in-time data with provenance, a recorded trial registry
// (every configuration tried, including the 877-symbol selection),
// realistic costs, and an actual replay on data not used for tuning.
// No re-tuning on the same data; research mode; no live trading.
//
// Conventions used throughout:
// - Returns are per-period excess returns (caller subtracts any
//   benchmark / risk-free rate and all costs) in decimal or R units,
//   consistently within a call. Sharpe ratios are per-period unless
//   annualised explicitly; trial Sharpes fed to the DSR must be on
//   the same period/horizon as the observed Sharpe.
// - A sample at index i has a label that depends on the next
//   `labelHorizon` bars, i.e. label interval (i, i + labelHorizon].
//   It leaks into a test block starting at T iff i + labelHorizon >= T
//   (for i < T), so the `labelHorizon` train samples immediately
//   before a test block are purged. Callers whose labels include bar
//   i itself should pass labelHorizon accordingly (horizon - 1 for a
//   label spanning [i, i + horizon - 1]).
// - Invalid or degenerate input throws (fail closed) rather than
//   returning a plausible-looking number: non-finite values, zero
//   variance where a Sharpe is required, empty/oversized inputs.
// - Every combinatorial / resampling routine is size-bounded so a
//   careless call cannot allocate unbounded memory or run forever.

const EULER_MASCHERONI = 0.5772156649015329;
const MAX_RETURNED_INDICES = 5_000_000;

function fail(message: string): never {
  throw new RangeError(`validation: ${message}`);
}

function assertFiniteArray(values: readonly number[], name: string, minLength: number): void {
  if (!Array.isArray(values) || values.length < minLength) {
    fail(`${name} must be an array of at least ${minLength} numbers`);
  }
  for (const v of values) {
    if (typeof v !== "number" || !Number.isFinite(v)) fail(`${name} must contain only finite numbers`);
  }
}

function assertInt(value: number, name: string, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(`${name} must be an integer in [${min}, ${max}], got ${value}`);
  }
}

function assertProbability(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value >= 1) {
    fail(`${name} must be in (0, 1), got ${value}`);
  }
}

function mean(values: readonly number[]): number {
  let s = 0;
  for (const v of values) s += v;
  return s / values.length;
}

/** Sample standard deviation (ddof = 1). Caller ensures length >= 2. */
function sampleSd(values: readonly number[], m: number): number {
  let s = 0;
  for (const v of values) s += (v - m) ** 2;
  return Math.sqrt(s / (values.length - 1));
}

// ---------------------------------------------------------------------------
// Standard normal CDF / quantile (no dependency).
// CDF: Abramowitz & Stegun 7.1.26 erf approximation, |error| <= 1.5e-7 —
// ample for DSR/power reporting, not for far-tail p-value archaeology.
// Quantile: Acklam's rational approximation, |error| ~1e-9 in x.
// ---------------------------------------------------------------------------

export function normalCdf(x: number): number {
  if (!Number.isFinite(x)) fail(`normalCdf input must be finite, got ${x}`);
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    t *
    (0.254829592 +
      t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * erf);
}

export function normalQuantile(p: number): number {
  assertProbability(p, "p");
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pLow) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ---------------------------------------------------------------------------
// Sharpe, Probabilistic Sharpe, Deflated Sharpe (Bailey & López de Prado).
//
// PSR(SR*) = Phi( (SR - SR*) * sqrt(n - 1) /
//                 sqrt(1 - skew*SR + ((kurtosis - 1) / 4) * SR^2) )
// with skew/kurtosis the population-moment estimates (kurtosis is
// non-excess: a normal distribution has kurtosis 3). This corrects
// the Sharpe sampling variance for non-normality; it does not correct
// for autocorrelation or overlapping holding periods — overlapping
// returns inflate n and make PSR/DSR overconfident. Feed
// non-overlapping per-period returns, or accept that limitation
// explicitly in the trial registration.
//
// DSR = PSR(SR0), where SR0 is the expected maximum Sharpe under the
// null of no skill across N independent trials:
//   SR0 = sqrt(V) * [ (1 - gamma) * Phi^-1(1 - 1/N)
//                     + gamma * Phi^-1(1 - 1/(N*e)) ]
// gamma = Euler–Mascheroni, V = variance of the trial Sharpe
// estimates. N must count *every* trial actually tried (parameter
// sets, symbols screened, prompts, variants discarded) — an
// undercounted N is exactly the QUANT-13 failure. Trials are assumed
// independent; correlated trials make SR0 conservative in one
// direction and the effective-N question unresolved in the other.
// N = 1 means no selection took place, so SR0 = 0 by definition here
// (the formula itself is degenerate at N = 1).
// ---------------------------------------------------------------------------

export type SharpeStats = {
  n: number;
  mean: number;
  /** Sample sd (ddof = 1). */
  sd: number;
  /** Per-period Sharpe: mean / sd. */
  sharpe: number;
  /** Population-moment skewness. */
  skew: number;
  /** Population-moment kurtosis, non-excess (normal = 3). */
  kurtosis: number;
};

export function sharpeStats(returns: readonly number[]): SharpeStats {
  assertFiniteArray(returns, "returns", 4);
  const n = returns.length;
  const m = mean(returns);
  const sd = sampleSd(returns, m);
  if (sd === 0) fail("returns have zero variance; Sharpe is undefined");
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const v of returns) {
    const dev = v - m;
    m2 += dev ** 2;
    m3 += dev ** 3;
    m4 += dev ** 4;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  return {
    n,
    mean: m,
    sd,
    sharpe: m / sd,
    skew: m3 / m2 ** 1.5,
    kurtosis: m4 / m2 ** 2,
  };
}

/** Per-period Sharpe, optionally annualised by sqrt(periodsPerYear).
 *  Annualisation assumes iid periods — false under autocorrelation. */
export function sharpeRatio(returns: readonly number[], periodsPerYear?: number): number {
  const { sharpe } = sharpeStats(returns);
  if (periodsPerYear === undefined) return sharpe;
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0) {
    fail(`periodsPerYear must be positive, got ${periodsPerYear}`);
  }
  return sharpe * Math.sqrt(periodsPerYear);
}

function psrFromStats(stats: SharpeStats, benchmarkSharpe: number): number {
  const { sharpe: sr, skew, kurtosis, n } = stats;
  const varianceTerm = 1 - skew * sr + ((kurtosis - 1) / 4) * sr ** 2;
  if (varianceTerm <= 0) {
    fail("Sharpe sampling-variance term is non-positive (extreme skew/kurtosis); PSR undefined");
  }
  return normalCdf(((sr - benchmarkSharpe) * Math.sqrt(n - 1)) / Math.sqrt(varianceTerm));
}

/** P(true Sharpe > benchmarkSharpe) under the PSR approximation. */
export function probabilisticSharpeRatio(
  returns: readonly number[],
  benchmarkSharpe = 0,
): number {
  if (!Number.isFinite(benchmarkSharpe)) fail("benchmarkSharpe must be finite");
  return psrFromStats(sharpeStats(returns), benchmarkSharpe);
}

export type DeflatedSharpeInput = {
  returns: readonly number[];
  /** Number of trials tried, including discarded ones. Defaults to
   *  trialSharpes.length when that is given; must agree if both given. */
  trialCount?: number;
  /** Sharpe estimate from every trial (same period/horizon). Their
   *  sample variance is V. Preferred over guessing V. */
  trialSharpes?: readonly number[];
  /** Variance V of trial Sharpe estimates, if trialSharpes unavailable. */
  trialSharpeVariance?: number;
};

export type DeflatedSharpeResult = SharpeStats & {
  trialCount: number;
  trialSharpeVariance: number;
  /** SR0: expected max Sharpe under no skill across the trials. */
  expectedMaxSharpeUnderNull: number;
  /** DSR in [0, 1]. A probability under the stated assumptions, not
   *  proof of skill and not a forecast. */
  deflatedSharpeRatio: number;
};

export function deflatedSharpeRatio(input: DeflatedSharpeInput): DeflatedSharpeResult {
  const stats = sharpeStats(input.returns);
  let trialCount: number;
  let variance: number;
  if (input.trialSharpes !== undefined) {
    assertFiniteArray(input.trialSharpes, "trialSharpes", 1);
    trialCount = input.trialSharpes.length;
    if (input.trialCount !== undefined && input.trialCount !== trialCount) {
      fail(`trialCount (${input.trialCount}) disagrees with trialSharpes.length (${trialCount})`);
    }
    variance =
      trialCount > 1 ? sampleSd(input.trialSharpes, mean(input.trialSharpes)) ** 2 : 0;
    if (
      input.trialSharpeVariance !== undefined &&
      Math.abs(input.trialSharpeVariance - variance) > 1e-12
    ) {
      fail("trialSharpeVariance disagrees with the variance of trialSharpes");
    }
  } else {
    if (input.trialCount === undefined) {
      fail("provide trialCount (and trialSharpeVariance) or trialSharpes — the trial count is the point of the DSR");
    }
    trialCount = input.trialCount;
    variance = input.trialSharpeVariance ?? 0;
  }
  assertInt(trialCount, "trialCount", 1, 10_000_000);
  if (!Number.isFinite(variance) || variance < 0) {
    fail(`trialSharpeVariance must be finite and >= 0, got ${variance}`);
  }
  if (trialCount > 1 && variance === 0) {
    fail("trialCount > 1 but trial Sharpe variance is 0; SR0 cannot be estimated — supply the trial Sharpes");
  }
  const sr0 =
    trialCount === 1
      ? 0
      : Math.sqrt(variance) *
        ((1 - EULER_MASCHERONI) * normalQuantile(1 - 1 / trialCount) +
          EULER_MASCHERONI * normalQuantile(1 - 1 / (trialCount * Math.E)));
  return {
    ...stats,
    trialCount,
    trialSharpeVariance: variance,
    expectedMaxSharpeUnderNull: sr0,
    deflatedSharpeRatio: psrFromStats(stats, sr0),
  };
}

// ---------------------------------------------------------------------------
// Splits. Indices are 0-based bar positions; callers map them to their
// own point-in-time rows. Splitting by index only prevents label
// leakage of the declared horizon — it cannot fix survivorship bias,
// revised fundamentals, or a universe chosen with hindsight.
// ---------------------------------------------------------------------------

export type Split = {
  trainIndices: number[];
  testIndices: number[];
  /** Candidate train indices removed because their label interval
   *  overlaps a test block. */
  purgedIndices: number[];
  /** Candidate train indices removed as an embargo buffer. */
  embargoedIndices: number[];
};

function range(start: number, endExclusive: number): number[] {
  return Array.from({ length: endExclusive - start }, (_, i) => start + i);
}

export type WalkForwardOptions = {
  /** Total number of bars/rows. */
  n: number;
  /** Candidate train size before the first test block (before
   *  purge/embargo removal). First test starts at this index. */
  initialTrainSize: number;
  testSize: number;
  /** Advance between test-block starts. Default testSize (contiguous,
   *  non-overlapping test blocks). */
  stepSize?: number;
  /** Label horizon in bars (see header). Default 0. */
  labelHorizon?: number;
  /** Extra buffer bars excluded immediately before the purge zone,
   *  as a serial-correlation guard. In chronological walk-forward
   *  there is no train-after-test within a fold, so the embargo sits
   *  before the test block: layout is
   *  [train][embargo][purge = labelHorizon][test]. Default 0. */
  embargo?: number;
  /** expanding: train candidate is everything before the test block;
   *  rolling: candidate is the initialTrainSize bars before it. */
  mode?: "expanding" | "rolling";
};

export function walkForwardSplits(options: WalkForwardOptions): Split[] {
  const {
    n,
    initialTrainSize,
    testSize,
    stepSize = testSize,
    labelHorizon = 0,
    embargo = 0,
    mode = "expanding",
  } = options;
  assertInt(n, "n", 2, 1_000_000);
  assertInt(initialTrainSize, "initialTrainSize", 1, n);
  assertInt(testSize, "testSize", 1, n);
  assertInt(stepSize, "stepSize", 1, n);
  assertInt(labelHorizon, "labelHorizon", 0, n);
  assertInt(embargo, "embargo", 0, n);
  if (mode !== "expanding" && mode !== "rolling") fail(`mode must be "expanding" or "rolling"`);
  if (initialTrainSize <= labelHorizon + embargo) {
    fail("initialTrainSize must exceed labelHorizon + embargo, else no train sample survives purging");
  }
  if (initialTrainSize + testSize > n) fail("no complete test block fits in n");

  const splits: Split[] = [];
  let returnedIndices = 0;
  for (let testStart = initialTrainSize; testStart + testSize <= n; testStart += stepSize) {
    const candidateStart = mode === "expanding" ? 0 : testStart - initialTrainSize;
    const purgeStart = testStart - labelHorizon;
    const embargoStart = purgeStart - embargo;
    const trainIndices = range(candidateStart, embargoStart);
    if (trainIndices.length === 0) fail("purging/embargo left an empty train set");
    returnedIndices += testStart - candidateStart + testSize;
    if (returnedIndices > MAX_RETURNED_INDICES || splits.length >= 10_000) {
      fail("walk-forward split set exceeds the harness size bound; reduce n/folds or split in chunks");
    }
    splits.push({
      trainIndices,
      testIndices: range(testStart, testStart + testSize),
      purgedIndices: range(purgeStart, testStart),
      embargoedIndices: range(embargoStart, purgeStart),
    });
  }
  return splits;
}

/** Binomial coefficient, returning > cap early instead of overflowing. */
function combinationsCapped(n: number, k: number, cap: number): number {
  const kk = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= kk; i++) {
    result = (result * (n - kk + i)) / i;
    if (result > cap) return result;
  }
  return result;
}

function* combinations(n: number, k: number): Generator<number[]> {
  const idx = range(0, k);
  for (;;) {
    yield [...idx];
    let i = k - 1;
    while (i >= 0 && idx[i] === n - k + i) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

/** Contiguous groups as equal as possible; earlier groups take the
 *  remainder one each. Returns [start, endExclusive) per group. */
function partitionGroups(n: number, groups: number): [number, number][] {
  const base = Math.floor(n / groups);
  const remainder = n % groups;
  const bounds: [number, number][] = [];
  let start = 0;
  for (let g = 0; g < groups; g++) {
    const size = base + (g < remainder ? 1 : 0);
    bounds.push([start, start + size]);
    start += size;
  }
  return bounds;
}

export type CpcvOptions = {
  n: number;
  /** Number of contiguous groups the timeline is cut into. */
  nGroups: number;
  /** Groups held out as test in each split, 1 <= k < nGroups. */
  nTestGroups: number;
  labelHorizon?: number;
  /** Bars after each test block excluded from train (López de Prado
   *  embargo; CPCV train exists on both sides of a test block, so
   *  unlike walk-forward the embargo is post-test). Default 0. */
  embargo?: number;
  /** Bound on C(nGroups, nTestGroups). Default 2000. */
  maxSplits?: number;
};

export type CpcvSplit = Split & { testGroups: number[] };

export function cpcvSplits(options: CpcvOptions): CpcvSplit[] {
  const { n, nGroups, nTestGroups, labelHorizon = 0, embargo = 0, maxSplits = 2000 } = options;
  assertInt(n, "n", 2, 1_000_000);
  assertInt(nGroups, "nGroups", 2, 20);
  assertInt(nTestGroups, "nTestGroups", 1, nGroups - 1);
  assertInt(labelHorizon, "labelHorizon", 0, n);
  assertInt(embargo, "embargo", 0, n);
  assertInt(maxSplits, "maxSplits", 1, 20_000);
  if (n < nGroups) fail("n must be at least nGroups so every group is non-empty");
  const total = combinationsCapped(nGroups, nTestGroups, maxSplits);
  if (total > maxSplits) {
    fail(`C(${nGroups}, ${nTestGroups}) exceeds maxSplits=${maxSplits}; raise the bound deliberately or use fewer groups`);
  }
  if (total * n > MAX_RETURNED_INDICES) {
    fail("CPCV split set exceeds the harness size bound; reduce n or groups");
  }

  const bounds = partitionGroups(n, nGroups);
  const splits: CpcvSplit[] = [];
  for (const testGroups of combinations(nGroups, nTestGroups)) {
    const isTest = new Array<boolean>(n).fill(false);
    const testBlocks: [number, number][] = [];
    for (const g of testGroups) {
      const [s, e] = bounds[g];
      testBlocks.push([s, e]);
      for (let i = s; i < e; i++) isTest[i] = true;
    }
    const trainIndices: number[] = [];
    const testIndices: number[] = [];
    const purgedIndices: number[] = [];
    const embargoedIndices: number[] = [];
    for (let i = 0; i < n; i++) {
      if (isTest[i]) {
        testIndices.push(i);
        continue;
      }
      // Purge: label (i, i+h] reaches into a test block ahead of i.
      const purged = testBlocks.some(([s]) => i < s && i + labelHorizon >= s);
      // Embargo: i sits in the buffer immediately after a test block.
      const embargoed = testBlocks.some(([, e]) => i >= e && i < e + embargo);
      if (purged) purgedIndices.push(i);
      else if (embargoed) embargoedIndices.push(i);
      else trainIndices.push(i);
    }
    if (trainIndices.length === 0) {
      fail("purging/embargo left an empty train set; reduce labelHorizon/embargo or add data");
    }
    splits.push({ trainIndices, testIndices, purgedIndices, embargoedIndices, testGroups });
  }
  return splits;
}

// ---------------------------------------------------------------------------
// Probability of Backtest Overfitting via CSCV (Bailey et al.).
//
// Input matrix is time-major: returnsByTime[t][s] is strategy s's
// per-period excess return at time t, all strategies on the same
// timeline and costs. The timeline is cut into an even number of
// contiguous blocks; for every choice of half the blocks as
// in-sample (IS), the IS-best strategy is found and its out-of-sample
// (OOS) rank among all strategies recorded. With rank 1 = worst OOS
// and S strategies, relative rank omega = rank / (S + 1); PBO is the
// fraction of combinations with omega <= 0.5, i.e. the IS winner is
// at or below the OOS median. OOS ties get average ranks; IS ties
// pick the lowest strategy index (deterministic, but a tied IS field
// means the "winner" is arbitrary — report ties, don't hide them).
//
// Limitations: PBO is a property of the *set* of strategies tried —
// omit the discarded variants and it flatters you. Blocks are treated
// as exchangeable, so strong serial dependence/regimes across blocks
// weaken the interpretation. PBO near 0 does not prove an edge; it
// says IS selection was not obviously overfit within this set.
// ---------------------------------------------------------------------------

export type PboOptions = {
  /** Even number of contiguous time blocks. Default 8. */
  nBlocks?: number;
  /** Performance metric per half. Default "mean" (mean excess return);
   *  "sharpe" needs >= 2 obs and non-zero variance in every half. */
  metric?: "mean" | "sharpe";
  /** Bound on C(nBlocks, nBlocks/2). Default 20000. */
  maxCombinations?: number;
};

export type PboResult = {
  /** Fraction of combinations where the IS-best strategy ranks at or
   *  below the OOS median. */
  pbo: number;
  combinations: number;
  nBlocks: number;
  nStrategies: number;
  nObservations: number;
  metric: "mean" | "sharpe";
  /** Per combination, in lexicographic block-choice order. */
  chosenStrategyIndices: number[];
  relativeRanks: number[];
  /** logit(omega) per combination; <= 0 is the overfit region. */
  logits: number[];
};

export function probabilityOfBacktestOverfitting(
  returnsByTime: readonly (readonly number[])[],
  options: PboOptions = {},
): PboResult {
  const { nBlocks = 8, metric = "mean", maxCombinations = 20_000 } = options;
  assertInt(nBlocks, "nBlocks", 2, 16);
  if (nBlocks % 2 !== 0) fail("nBlocks must be even for CSCV (half in-sample, half out)");
  assertInt(maxCombinations, "maxCombinations", 1, 100_000);
  if (metric !== "mean" && metric !== "sharpe") fail(`metric must be "mean" or "sharpe"`);
  if (!Array.isArray(returnsByTime) || returnsByTime.length < nBlocks) {
    fail(`returnsByTime must have at least nBlocks (${nBlocks}) rows`);
  }
  const t = returnsByTime.length;
  const s = returnsByTime[0]?.length ?? 0;
  assertInt(t, "nObservations", nBlocks, 10_000);
  assertInt(s, "nStrategies", 2, 500);
  if (t * s > 2_000_000) fail("returns matrix exceeds the harness size bound (2,000,000 cells)");
  for (const row of returnsByTime) assertFiniteArray(row, "returnsByTime row", s);
  for (const row of returnsByTime) {
    if (row.length !== s) fail("returnsByTime must be rectangular (same strategy count every row)");
  }
  const total = combinationsCapped(nBlocks, nBlocks / 2, maxCombinations);
  if (total > maxCombinations) {
    fail(`C(${nBlocks}, ${nBlocks / 2}) exceeds maxCombinations=${maxCombinations}`);
  }

  const bounds = partitionGroups(t, nBlocks);
  // Per-block sums (and sums of squares for Sharpe) per strategy, so a
  // combination's half-sample performance is a sum over its blocks.
  const blockSum: number[][] = [];
  const blockSumSq: number[][] = [];
  const blockCount: number[] = [];
  for (const [start, end] of bounds) {
    const sums = new Array<number>(s).fill(0);
    const sumsSq = new Array<number>(s).fill(0);
    for (let i = start; i < end; i++) {
      for (let j = 0; j < s; j++) {
        sums[j] += returnsByTime[i][j];
        sumsSq[j] += returnsByTime[i][j] ** 2;
      }
    }
    blockSum.push(sums);
    blockSumSq.push(sumsSq);
    blockCount.push(end - start);
  }

  const performance = (blocks: number[]): number[] => {
    const count = blocks.reduce((acc, b) => acc + blockCount[b], 0);
    const out = new Array<number>(s);
    for (let j = 0; j < s; j++) {
      let sum = 0;
      let sumSq = 0;
      for (const b of blocks) {
        sum += blockSum[b][j];
        sumSq += blockSumSq[b][j];
      }
      const m = sum / count;
      if (metric === "mean") {
        out[j] = m;
      } else {
        if (count < 2) fail("Sharpe metric needs at least 2 observations per half");
        const variance = (sumSq - count * m ** 2) / (count - 1);
        if (variance <= 0) {
          fail(`strategy ${j} has zero variance in a CSCV half; Sharpe undefined — use metric "mean" or drop the constant series`);
        }
        out[j] = m / Math.sqrt(variance);
      }
    }
    return out;
  };

  const chosenStrategyIndices: number[] = [];
  const relativeRanks: number[] = [];
  const logits: number[] = [];
  let overfitCount = 0;
  for (const isBlocks of combinations(nBlocks, nBlocks / 2)) {
    const inSample = new Set(isBlocks);
    const oosBlocks = range(0, nBlocks).filter((b) => !inSample.has(b));
    const isPerf = performance(isBlocks);
    const oosPerf = performance(oosBlocks);
    let chosen = 0;
    for (let j = 1; j < s; j++) if (isPerf[j] > isPerf[chosen]) chosen = j;
    // Average rank, 1 = worst OOS.
    let rank = 1;
    for (let j = 0; j < s; j++) {
      if (j === chosen) continue;
      if (oosPerf[j] < oosPerf[chosen]) rank += 1;
      else if (oosPerf[j] === oosPerf[chosen]) rank += 0.5;
    }
    const omega = rank / (s + 1);
    chosenStrategyIndices.push(chosen);
    relativeRanks.push(omega);
    logits.push(Math.log(omega / (1 - omega)));
    if (omega <= 0.5) overfitCount++;
  }

  return {
    pbo: overfitCount / chosenStrategyIndices.length,
    combinations: chosenStrategyIndices.length,
    nBlocks,
    nStrategies: s,
    nObservations: t,
    metric,
    chosenStrategyIndices,
    relativeRanks,
    logits,
  };
}

// ---------------------------------------------------------------------------
// Seeded bootstrap CI for a mean return.
//
// mulberry32: small deterministic PRNG, NOT cryptographic. The seed is
// part of the result so a replay is bit-for-bit reproducible; record
// it in the trial registration. Percentile interval with type-7
// (linear-interpolation) quantiles of the bootstrap means.
//
// Limitation that matters here: plain resampling assumes iid
// observations. Overlapping holding-period outcomes (e.g. 21-day
// outcomes sampled daily) are heavily dependent, so this CI will be
// far too narrow for them. Use non-overlapping outcomes, or a block
// bootstrap (not implemented — do not pretend this is one).
// ---------------------------------------------------------------------------

export function seededRng(seed: number): () => number {
  assertInt(seed, "seed", 0, 0xffffffff);
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type BootstrapMeanOptions = {
  /** Default 10000. Below ~2000 the percentile tails are coarse. */
  iterations?: number;
  /** Default 0.95. */
  confidence?: number;
  /** Required in spirit: record it. Default 42. */
  seed?: number;
};

export type BootstrapMeanResult = {
  n: number;
  mean: number;
  ciLow: number;
  ciHigh: number;
  confidence: number;
  iterations: number;
  seed: number;
  /** Sample sd of the bootstrap means. */
  bootstrapStdError: number;
};

function quantileType7(sorted: readonly number[], p: number): number {
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (h - lo);
}

export function bootstrapMeanCi(
  returns: readonly number[],
  options: BootstrapMeanOptions = {},
): BootstrapMeanResult {
  const { iterations = 10_000, confidence = 0.95, seed = 42 } = options;
  assertFiniteArray(returns, "returns", 2);
  assertInt(iterations, "iterations", 10, 200_000);
  assertProbability(confidence, "confidence");
  if (returns.length * iterations > 20_000_000) {
    fail("n * iterations exceeds the harness work bound (20,000,000 draws)");
  }
  const rng = seededRng(seed);
  const n = returns.length;
  const bootMeans = new Array<number>(iterations);
  for (let b = 0; b < iterations; b++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += returns[Math.floor(rng() * n)];
    bootMeans[b] = sum / n;
  }
  const sorted = [...bootMeans].sort((x, y) => x - y);
  const alpha = 1 - confidence;
  return {
    n,
    mean: mean(returns),
    ciLow: quantileType7(sorted, alpha / 2),
    ciHigh: quantileType7(sorted, 1 - alpha / 2),
    confidence,
    iterations,
    seed,
    bootstrapStdError: sampleSd(bootMeans, mean(bootMeans)),
  };
}

// ---------------------------------------------------------------------------
// Power / minimum sample for detecting a mean effect (QUANT-12).
//
// Normal approximation, sd treated as known, iid observations:
//   n = ( (z_{1-alpha'/2} + z_{power}) * sd / |effect| )^2   (two-sided)
// alpha' = alpha / tests when a Bonferroni multiplicity count is
// supplied. Units: effect and sd in the same units — e.g. mean R per
// trade and sd of R per trade. Overlapping outcomes, fat tails, and
// an sd estimated from the same small sample all make the true
// required n larger; treat these numbers as a floor, not a promise.
// The point for the evidence bar: at n = 50, sd = 1R, alpha = 0.05,
// power = 0.8, the detectable mean effect is ~0.40R — an n>=50 bar
// cannot distinguish a plausible 0.1R edge from noise (that needs
// ~785 independent outcomes, ~2369 after Bonferroni over 877 tests).
// ---------------------------------------------------------------------------

export type PowerOptions = {
  /** Significance level before multiplicity adjustment. Default 0.05. */
  alpha?: number;
  /** Target power. Default 0.8. */
  power?: number;
  sided?: "two" | "one";
  /** Number of tests for a Bonferroni split of alpha. Default 1. */
  tests?: number;
};

function criticalZ(options: PowerOptions): { zAlpha: number; zPower: number } {
  const { alpha = 0.05, power = 0.8, sided = "two", tests = 1 } = options;
  assertProbability(alpha, "alpha");
  assertProbability(power, "power");
  if (sided !== "two" && sided !== "one") fail(`sided must be "two" or "one"`);
  assertInt(tests, "tests", 1, 10_000_000);
  const adjustedAlpha = alpha / tests;
  return {
    zAlpha: normalQuantile(sided === "two" ? 1 - adjustedAlpha / 2 : 1 - adjustedAlpha),
    zPower: normalQuantile(power),
  };
}

function assertEffectAndSd(effect: number, sd: number): void {
  if (!Number.isFinite(effect) || effect === 0) fail(`effect must be finite and non-zero, got ${effect}`);
  if (!Number.isFinite(sd) || sd <= 0) fail(`sd must be finite and positive, got ${sd}`);
}

/** Smallest n (rounded up) with the target power for |effect|. */
export function minimumSampleSizeForMeanEffect(
  effect: number,
  sd: number,
  options: PowerOptions = {},
): number {
  assertEffectAndSd(effect, sd);
  const { zAlpha, zPower } = criticalZ(options);
  return Math.ceil((((zAlpha + zPower) * sd) / Math.abs(effect)) ** 2);
}

/** Smallest |effect| detectable with the target power at sample size n. */
export function detectableMeanEffect(n: number, sd: number, options: PowerOptions = {}): number {
  assertInt(n, "n", 1, 100_000_000);
  if (!Number.isFinite(sd) || sd <= 0) fail(`sd must be finite and positive, got ${sd}`);
  const { zAlpha, zPower } = criticalZ(options);
  return ((zAlpha + zPower) * sd) / Math.sqrt(n);
}

/** Power at sample size n for |effect| (exact normal expression,
 *  both tails for the two-sided case). */
export function powerForMeanEffect(
  n: number,
  effect: number,
  sd: number,
  options: Omit<PowerOptions, "power"> = {},
): number {
  assertInt(n, "n", 1, 100_000_000);
  assertEffectAndSd(effect, sd);
  const { zAlpha } = criticalZ(options);
  const delta = (Math.sqrt(n) * Math.abs(effect)) / sd;
  const upper = normalCdf(delta - zAlpha);
  return (options.sided ?? "two") === "two" ? upper + normalCdf(-delta - zAlpha) : upper;
}

// ---------------------------------------------------------------------------
// Multiplicity control (QUANT-13). Both methods control the family-wise
// error rate under arbitrary dependence between tests; Holm is
// uniformly at least as powerful as Bonferroni, so prefer Holm for
// rejection decisions. Neither fixes an unrecorded trial count: if
// 877 symbols were screened and only the winner tested, m is not 1.
// Adjusted p-values are returned in the original input order.
// ---------------------------------------------------------------------------

function assertPValues(pValues: readonly number[]): void {
  assertFiniteArray(pValues, "pValues", 1);
  if (pValues.length > 1_000_000) fail("pValues exceeds the harness size bound");
  for (const p of pValues) {
    if (p < 0 || p > 1) fail(`p-values must be in [0, 1], got ${p}`);
  }
}

export function bonferroniAdjustedPValues(pValues: readonly number[]): number[] {
  assertPValues(pValues);
  const m = pValues.length;
  return pValues.map((p) => Math.min(1, p * m));
}

/** Per-test threshold alpha / m under Bonferroni. */
export function bonferroniThreshold(alpha: number, tests: number): number {
  assertProbability(alpha, "alpha");
  assertInt(tests, "tests", 1, 10_000_000);
  return alpha / tests;
}

export function holmAdjustedPValues(pValues: readonly number[]): number[] {
  assertPValues(pValues);
  const m = pValues.length;
  const order = pValues
    .map((p, i) => ({ p, i }))
    .sort((x, y) => x.p - y.p || x.i - y.i);
  const adjusted = new Array<number>(m);
  let runningMax = 0;
  order.forEach(({ p, i }, rank) => {
    // rank 0 = smallest p, multiplied by m; rank r by (m - r).
    // Monotonicity: an adjusted p never decreases along sorted order.
    runningMax = Math.max(runningMax, Math.min(1, (m - rank) * p));
    adjusted[i] = runningMax;
  });
  return adjusted;
}

/** Holm step-down rejections at family-wise alpha, original order. */
export function holmRejections(pValues: readonly number[], alpha = 0.05): boolean[] {
  assertProbability(alpha, "alpha");
  return holmAdjustedPValues(pValues).map((p) => p <= alpha);
}
