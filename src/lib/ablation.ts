// Paired ablation harness (Sprint 7 QUANT; QUANT-07/10/12/13).
// Methodology only — no edge claim, nothing wired into decisions.
//
// Effective model for this task: Muse Spark (owner-approved
// latest-top-model-available; see docs/ztt-2.0/README.md model policy).
//
// WHY PAIRED, WHY SAME DENOMINATOR: the ledger's descriptive ablation
// (src/lib/ledger.ts evidenceSummary) reports each arm's BUY cohort
// mean over a *different* denominator (gates-only buys more often
// than gates+LLM). Comparing those means confounds "the veto picked
// better trades" with "the veto traded less". This harness fixes the
// estimand: every row is one decision in a pre-registered cohort
// (e.g. all deterministic passers — AI votes only run there, so the
// estimand is explicitly conditional on passing), each arm's
// contribution is its net excess R if it took the position and
// exactly 0R if it said NO_TRADE, and a comparison is the paired
// per-decision difference treatment - control over the same rows.
// A veto that avoids a -1R loss scores +1R; a veto that blocks a
// +1R winner scores -1R; abstaining on everything scores 0.
//
// INFERENCE: paired differences feed the anytime-valid e-process
// (anytime-valid.ts), so the ablation can be monitored as outcomes
// resolve without peeking inflation. Alpha is Bonferroni-split over
// the declared comparisons and an external multiplicity count (e.g.
// registry family tests) supplied by the caller. Descriptive arm
// stats are reported alongside, labelled descriptive.
//
// FAIL-CLOSED RULES:
// - Arms and comparisons are declared up front in the call (the
//   caller pre-registers them in the trial config; this harness
//   cannot verify that, and says so in the result).
// - contributionR null = unresolved/lost for that arm. The row is
//   excluded from any comparison touching that arm and counted as
//   attrition — never imputed, never silently dropped.
// - tookPosition=false requires contributionR exactly 0; a NO_TRADE
//   arm with non-zero contribution is a data bug, thrown.
// - Contributions must lie inside the pre-registered bound; paired
//   differences inside the difference bound (default 2x bound).
//   Out-of-bound throws — never clip.
// - Row order is resolution order and is preserved (e-process
//   predictability); duplicate row ids throw.
// - claimAllowed is always false here. An ablation rejection is one
//   input to the evidence bar / Promote evaluation, not a claim.

import { EVIDENCE_BAR } from "./evidence-bar";
import { eProcessMeanTest, type EProcessResult } from "./anytime-valid";

function fail(message: string): never {
  throw new RangeError(`ablation: ${message}`);
}

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

export type AblationArmValue = {
  /** Net excess R contributed by this arm on this decision:
   *  the outcome if it took the position, exactly 0 if NO_TRADE,
   *  null if unresolved/lost. */
  contributionR: number | null;
  tookPosition: boolean;
};

export type AblationRow = {
  /** Stable decision id. Unique; rows in resolution order. */
  id: string;
  arms: Record<string, AblationArmValue>;
};

export type AblationComparison = {
  id: string;
  treatmentArmId: string;
  controlArmId: string;
};

export type AblationInput = {
  rows: readonly AblationRow[];
  /** Declared arm ids, 2..8. Every row must carry every arm. */
  armIds: readonly string[];
  /** Declared comparisons, 1..28, unique ids, treatment != control. */
  comparisons: readonly AblationComparison[];
  /** Pre-registered per-arm contribution bound in R. */
  boundR: number;
  /** Paired-difference bound. Default 2 * boundR (the max possible). */
  diffBoundR?: number;
  /** Alternative mean paired difference for the e-process first
   *  lambda. Default the materiality floor 0.05R. */
  alternativeDiffR?: number;
  /** Family alpha before splitting. Default EVIDENCE_BAR.alpha. */
  alpha?: number;
  /** External multiplicity (e.g. registry tests) charged on top of
   *  the comparison count. Default 1. */
  externalTests?: number;
  /** Cohort label carried into the result, e.g.
   *  "all-deterministic-passers-single-cohort". */
  cohortId: string;
};

export type AblationArmStats = {
  armId: string;
  /** Rows where this arm resolved (contribution not null). */
  nResolved: number;
  nUnresolved: number;
  nTookPosition: number;
  /** Descriptive only: mean contribution over resolved rows. */
  meanContributionR: number | null;
  /** Descriptive only: mean over rows where the arm traded. This is
   *  the ledger's BUY-cohort mean — different denominators per arm,
   *  do not compare across arms; use the paired difference. */
  meanWhenTradedR: number | null;
};

export type AblationComparisonResult = {
  id: string;
  treatmentArmId: string;
  controlArmId: string;
  /** Rows resolved in both arms (the paired denominator). */
  pairedN: number;
  /** Rows excluded because either arm was unresolved/lost. */
  excludedUnresolvedN: number;
  meanDiffR: number | null;
  sdDiffR: number | null;
  /** Paired rows where treatment beat / tied / lost to control. */
  wins: number;
  ties: number;
  losses: number;
  eProcess: EProcessResult | null;
  /** Bonferroni alpha for this comparison:
   *  alpha / (comparisons x externalTests). */
  alphaAdjusted: number;
  /** anytimePValue <= alphaAdjusted. One input to a claim decision,
   *  never a claim by itself. */
  rejectsNull: boolean;
  descriptiveOnly: boolean;
};

export type AblationResult = {
  cohortId: string;
  estimand: string;
  nRows: number;
  arms: AblationArmStats[];
  comparisons: AblationComparisonResult[];
  claimAllowed: false;
  note: string;
};

const MAX_ROWS = 100_000;

function assertId(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value === "" || value.length > 128 || /\s/.test(value)) {
    fail(`${name} must be a canonical non-empty id with no whitespace`);
  }
}

export function evaluateAblation(input: AblationInput): AblationResult {
  if (input === null || typeof input !== "object") fail("input must be an object");
  const {
    rows,
    armIds,
    comparisons,
    boundR,
    cohortId,
  } = input;
  const diffBoundR = input.diffBoundR ?? 2 * boundR;
  const alternativeDiffR = input.alternativeDiffR ?? EVIDENCE_BAR.minObservedMeanR;
  const alpha = input.alpha ?? EVIDENCE_BAR.alpha;
  const externalTests = input.externalTests ?? 1;

  assertId(cohortId, "cohortId");
  if (!Array.isArray(armIds) || armIds.length < 2 || armIds.length > 8) {
    fail("armIds must declare 2..8 arms");
  }
  for (const armId of armIds) assertId(armId, "armId");
  if (new Set(armIds).size !== armIds.length) fail("armIds must be unique");
  if (!Array.isArray(comparisons) || comparisons.length < 1 || comparisons.length > 28) {
    fail("comparisons must declare 1..28 comparisons");
  }
  const comparisonIds = new Set<string>();
  for (const c of comparisons) {
    assertId(c?.id, "comparison id");
    if (comparisonIds.has(c.id)) fail(`duplicate comparison id ${c.id}`);
    comparisonIds.add(c.id);
    if (!armIds.includes(c.treatmentArmId) || !armIds.includes(c.controlArmId)) {
      fail(`comparison ${c.id} references an undeclared arm`);
    }
    if (c.treatmentArmId === c.controlArmId) {
      fail(`comparison ${c.id} treatment and control must differ`);
    }
  }
  if (!isFiniteNumber(boundR) || boundR <= 0) fail(`boundR must be positive, got ${boundR}`);
  if (!isFiniteNumber(diffBoundR) || diffBoundR <= 0 || diffBoundR > 2 * boundR) {
    fail(`diffBoundR must lie in (0, 2*boundR], got ${diffBoundR}`);
  }
  if (!isFiniteNumber(alpha) || alpha <= 0 || alpha >= 1) fail(`alpha must be in (0, 1), got ${alpha}`);
  if (!Number.isInteger(externalTests) || externalTests < 1 || externalTests > 10_000_000) {
    fail(`externalTests must be an integer in [1, 10000000], got ${externalTests}`);
  }
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) {
    fail(`rows must be an array of at most ${MAX_ROWS} rows`);
  }

  const seenIds = new Set<string>();
  for (const row of rows) {
    assertId(row?.id, "row id");
    if (seenIds.has(row.id)) fail(`duplicate row id ${row.id}`);
    seenIds.add(row.id);
    if (row.arms === null || typeof row.arms !== "object") {
      fail(`row ${row.id} must carry an arms record`);
    }
    for (const armId of armIds) {
      const v = row.arms[armId];
      if (v === null || typeof v !== "object" || typeof v.tookPosition !== "boolean") {
        fail(`row ${row.id} arm ${armId} must be {contributionR, tookPosition}`);
      }
      if (v.contributionR !== null) {
        if (!isFiniteNumber(v.contributionR)) {
          fail(`row ${row.id} arm ${armId} contributionR must be finite or null`);
        }
        if (Math.abs(v.contributionR) > boundR) {
          fail(`row ${row.id} arm ${armId} contribution ${v.contributionR}R outside ±${boundR}R bound`);
        }
        if (!v.tookPosition && v.contributionR !== 0) {
          fail(`row ${row.id} arm ${armId} did not trade but contribution is ${v.contributionR}R, must be exactly 0`);
        }
      }
    }
    for (const key of Object.keys(row.arms)) {
      if (!armIds.includes(key)) fail(`row ${row.id} carries undeclared arm ${key}`);
    }
  }

  const arms: AblationArmStats[] = armIds.map((armId) => {
    let nResolved = 0;
    let nTook = 0;
    let sum = 0;
    let tradedSum = 0;
    for (const row of rows) {
      const v = row.arms[armId];
      if (v.contributionR === null) continue;
      nResolved += 1;
      sum += v.contributionR;
      if (v.tookPosition) {
        nTook += 1;
        tradedSum += v.contributionR;
      }
    }
    return {
      armId,
      nResolved,
      nUnresolved: rows.length - nResolved,
      nTookPosition: nTook,
      meanContributionR: nResolved ? sum / nResolved : null,
      meanWhenTradedR: nTook ? tradedSum / nTook : null,
    };
  });

  const alphaAdjusted = alpha / (comparisons.length * externalTests);
  const comparisonResults: AblationComparisonResult[] = comparisons.map((c) => {
    const diffs: number[] = [];
    let excluded = 0;
    let wins = 0;
    let ties = 0;
    let losses = 0;
    for (const row of rows) {
      const t = row.arms[c.treatmentArmId].contributionR;
      const k = row.arms[c.controlArmId].contributionR;
      if (t === null || k === null) {
        excluded += 1;
        continue;
      }
      const d = t - k;
      if (Math.abs(d) > diffBoundR) {
        fail(`row ${row.id} paired diff ${d}R outside ±${diffBoundR}R diff bound`);
      }
      diffs.push(d);
      if (d > 0) wins += 1;
      else if (d < 0) losses += 1;
      else ties += 1;
    }
    const n = diffs.length;
    const meanDiff = n ? diffs.reduce((a, b) => a + b, 0) / n : null;
    const sdDiff =
      n >= 2 && meanDiff !== null
        ? Math.sqrt(diffs.reduce((a, d) => a + (d - meanDiff) ** 2, 0) / (n - 1))
        : null;
    const eProcess = n
      ? eProcessMeanTest(diffs, {
          boundR: diffBoundR,
          nullMeanR: 0,
          alternativeMeanR: alternativeDiffR,
          alpha: alphaAdjusted,
        })
      : null;
    return {
      id: c.id,
      treatmentArmId: c.treatmentArmId,
      controlArmId: c.controlArmId,
      pairedN: n,
      excludedUnresolvedN: excluded,
      meanDiffR: meanDiff,
      sdDiffR: sdDiff,
      wins,
      ties,
      losses,
      eProcess,
      alphaAdjusted,
      rejectsNull: eProcess !== null && eProcess.anytimePValue <= alphaAdjusted,
      descriptiveOnly: n < EVIDENCE_BAR.descriptiveOnlyMinN,
    };
  });

  return {
    cohortId,
    estimand:
      "paired per-decision contribution difference (treatment - control) in R " +
      `over cohort ${cohortId}; NO_TRADE contributes exactly 0R, so vetoes are ` +
      "scored on losses avoided and winners blocked over the same denominator",
    nRows: rows.length,
    arms,
    comparisons: comparisonResults,
    claimAllowed: false,
    note:
      "Ablation is conditional on the declared cohort (AI votes only run on " +
      "deterministic passers) and on arms/comparisons having been " +
      "pre-registered in the trial config, which this harness cannot verify. " +
      "rejectsNull is anytime-valid and multiplicity-charged but is not an " +
      "edge claim; the frozen evidence bar governs claims. Research mode.",
  };
}
