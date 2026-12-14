// Anytime-valid (e-process) evaluation + champion/challenger Promote
// bar (Sprint 7 QUANT; QUANT-12/13/15). Methodology only.
//
// Effective model for this task: Muse Spark (owner-approved
// latest-top-model-available; see docs/ztt-2.0/README.md model policy).
//
// WHY: the legacy evolutionCheck (src/lib/agents.ts) promotes a
// challenger at n>=50 with netAfterCosts>0. Checked repeatedly as
// outcomes resolve, that rule's false-promotion rate is far above
// any nominal alpha (optional stopping / peeking), and n=50 detects
// only ~0.40R at sd 1R (evidence-bar.ts). This module replaces the
// *decision rule* with a betting e-process whose error guarantee
// holds at every stopping time, and keeps the evidence bar as the
// separate gate for any edge *claim*.
//
// METHOD (Waudby-Smith & Ramdas betting / GRAPA-style plug-in):
// outcomes x_t in R, pre-registered bound |x_t| <= B, scaled to
// y_t = (x_t + B) / (2B) in [0,1]. For H0: E[x_t | past] <= mu0
// (m0 = (mu0+B)/(2B)), wealth W_0 = 1,
//   W_t = prod_{s<=t} (1 + lambda_s (y_s - m0)),
// lambda_s >= 0 chosen from past outcomes only (predictable) and
// capped at 0.5/m0 so every factor is >= 0.5 (wealth never goes
// negative or to absorbing zero on one outcome). W is a nonnegative
// supermartingale under H0, so by Ville's inequality
//   P(sup_t W_t >= 1/alpha) <= alpha:
// checking after every outcome, or stopping early, does not inflate
// the false-rejection rate. anytimeP = min(1, 1 / sup W) is a valid
// anytime p-value. Lambda plug-in: Kelly-style
// (meanPast - m0) / (varPast + (meanPast - m0)^2), clipped to
// [0, 0.5/m0]; the first lambda uses the pre-registered alternative
// mean instead of past data. Any predictable lambda keeps validity;
// the plug-in only affects power.
//
// LIMITS, stated plainly:
// - Outcomes must satisfy the conditional-mean null given the past.
//   Overlapping holding periods sampled daily violate this (the past
//   partly reveals the next outcome), so Promote requires an explicit
//   non-overlapping declaration and fails closed without it.
// - The bound B must be pre-registered in the trial config and every
//   outcome must lie inside it. Out-of-bound outcomes are rejected,
//   never clipped after the fact (clipping would change the estimand
//   and could hide tail losses).
// - Multiplicity: alpha is Bonferroni-split over the registry family
//   test count (universe screened x trials, evidence-bar.ts), so
//   trying many challengers and promoting the best is charged for.
// - Promotion bar met != edge claim and != live trading. It means
//   only: this challenger may replace the champion *on paper*,
//   subject to owner/G6 process. The frozen evidence bar
//   (n=2,369 at one trial over the 877 screen) still governs claims.
//   Today n=0 resolved outcomes and the cost schedule is unverified,
//   so every real evaluation keeps the champion. Research mode.

import {
  EVIDENCE_BAR,
  countMultiplicity,
  type Multiplicity,
  type TrialRecord,
} from "./evidence-bar";

export const PROMOTE_RULE_ID = "anytime-valid-eprocess-v1";

function fail(message: string): never {
  throw new RangeError(`anytime-valid: ${message}`);
}

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

// ---------------------------------------------------------------------------
// E-process core (throws on invalid input, like validation.ts).
// ---------------------------------------------------------------------------

export type EProcessOptions = {
  /** Pre-registered outcome bound B: every |x| must be <= B. */
  boundR: number;
  /** Null mean mu0 in R. Default 0 (no edge after costs). */
  nullMeanR?: number;
  /** Alternative mean used only for the first lambda. Must exceed
   *  nullMeanR. Default nullMeanR + 0.1R (the powered effect). */
  alternativeMeanR?: number;
};

export type EProcessResult = {
  n: number;
  meanR: number | null;
  boundR: number;
  nullMeanR: number;
  /** log of final wealth W_n. Primary quantity (wealth itself can
   *  overflow double range on long winning runs). */
  logEValue: number;
  /** log of sup_t W_t — the anytime-valid quantity. */
  maxLogEValue: number;
  /** exp(logEValue), capped at Number.MAX_VALUE. Prefer the log. */
  eValue: number;
  /** min(1, 1/sup W): valid at any stopping time. */
  anytimePValue: number;
  /** First index (1-based count) at which sup W crossed 1/alpha for
   *  the alpha passed to eProcessMeanTest, else null. */
  firstCrossingN: number | null;
};

export function eProcessMeanTest(
  outcomesR: readonly number[],
  options: EProcessOptions & { alpha?: number },
): EProcessResult {
  const { boundR, nullMeanR = 0, alpha } = options;
  const alternativeMeanR = options.alternativeMeanR ?? nullMeanR + EVIDENCE_BAR.effectR;
  if (!Array.isArray(outcomesR) || outcomesR.length > 1_000_000) {
    fail("outcomesR must be an array of at most 1,000,000 outcomes");
  }
  if (!isFiniteNumber(boundR) || boundR <= 0) fail(`boundR must be positive, got ${boundR}`);
  if (!isFiniteNumber(nullMeanR) || Math.abs(nullMeanR) >= boundR) {
    fail(`nullMeanR must lie strictly inside (-boundR, boundR), got ${nullMeanR}`);
  }
  if (!isFiniteNumber(alternativeMeanR) || alternativeMeanR <= nullMeanR || alternativeMeanR > boundR) {
    fail(`alternativeMeanR must lie in (nullMeanR, boundR], got ${alternativeMeanR}`);
  }
  if (alpha !== undefined && (!isFiniteNumber(alpha) || alpha <= 0 || alpha >= 1)) {
    fail(`alpha must be in (0, 1), got ${alpha}`);
  }
  for (const x of outcomesR) {
    if (!isFiniteNumber(x)) fail("outcomesR must contain only finite numbers");
    if (Math.abs(x) > boundR) {
      fail(`outcome ${x}R lies outside the pre-registered bound ±${boundR}R; ` +
        "reject, never clip after the fact");
    }
  }

  const scale = (x: number) => (x + boundR) / (2 * boundR);
  const m0 = scale(nullMeanR);
  const m1 = scale(alternativeMeanR);
  const lambdaCap = 0.5 / m0;
  const clipLambda = (raw: number) => Math.min(lambdaCap, Math.max(0, raw));

  // First lambda from the pre-registered alternative (no data seen):
  // Kelly fraction against the max Bernoulli variance m0(1-m0).
  let lambda = clipLambda((m1 - m0) / (m0 * (1 - m0) + (m1 - m0) ** 2));

  let logWealth = 0;
  let maxLogWealth = 0;
  let firstCrossingN: number | null = null;
  const logThreshold = alpha === undefined ? null : Math.log(1 / alpha);
  // Welford running mean / population variance of past scaled outcomes.
  let pastN = 0;
  let pastMean = 0;
  let pastM2 = 0;
  let sumR = 0;

  for (let t = 0; t < outcomesR.length; t++) {
    const y = scale(outcomesR[t]);
    sumR += outcomesR[t];
    logWealth += Math.log1p(lambda * (y - m0));
    if (logWealth > maxLogWealth) maxLogWealth = logWealth;
    if (
      firstCrossingN === null &&
      logThreshold !== null &&
      maxLogWealth >= logThreshold
    ) {
      firstCrossingN = t + 1;
    }
    // Update past statistics, then set the next (predictable) lambda.
    pastN += 1;
    const delta = y - pastMean;
    pastMean += delta / pastN;
    pastM2 += delta * (y - pastMean);
    const pastVar = pastM2 / pastN;
    const edge = pastMean - m0;
    // +1/(pastN+1) regularisation keeps lambda sane on tiny samples
    // (e.g. identical early outcomes => var 0). Still predictable.
    lambda = clipLambda(edge / (pastVar + edge ** 2 + 1 / (pastN + 1)));
  }

  return {
    n: outcomesR.length,
    meanR: outcomesR.length ? sumR / outcomesR.length : null,
    boundR,
    nullMeanR,
    logEValue: logWealth,
    maxLogEValue: maxLogWealth,
    eValue: Math.exp(Math.min(logWealth, 700)),
    anytimePValue: Math.min(1, Math.exp(-maxLogWealth)),
    firstCrossingN,
  };
}

// ---------------------------------------------------------------------------
// Promote evaluation. Never throws on a malformed summary: invalid
// input is a failed bar, champion stays (as evaluateEvidence).
// ---------------------------------------------------------------------------

export type PromotionInput = {
  registry: readonly TrialRecord[];
  /** Registered challenger trial. Its config must declare
   *  promote_rule_id, anytime_valid_bound_r and champion_id. */
  challengerTrialId: string;
  championId: string;
  /** Resolved challenger outcomes in R, net of costs vs benchmark,
   *  in resolution order. */
  outcomesR: readonly number[];
  /** Explicit declarations; anything but true fails closed. */
  nonOverlappingOutcomes: boolean;
  outcomesInResolutionOrder: boolean;
  /** "durable" only when the registry was loaded from the persisted
   *  store (trial-registry-store.ts) and verified. An ephemeral or
   *  caller-asserted registry cannot promote. */
  registryPersistence: "durable" | "ephemeral" | "unknown";
  eligibleN: number;
  unresolvedN: number;
  lostN: number;
  horizonBars: number;
  benchmarkBasisId: string;
  costBasis: {
    basisId: string;
    scheduleVersion: string;
    scheduleVerified: boolean;
    measurementNotionalEur: number;
    paperAmountReported: boolean;
  };
};

export type PromotionCheck = { id: string; passed: boolean; detail: string };

export type PromotionEvaluation = {
  verdict: "promotion_bar_met" | "keep_champion";
  /** Always false: promotion is a paper champion swap, never an
   *  edge claim (evidence bar) and never live trading. */
  claimAllowed: false;
  liveTradingAllowed: false;
  reasons: string[];
  checks: PromotionCheck[];
  multiplicity: Multiplicity | null;
  /** Bonferroni-split alpha the e-process had to beat. */
  alphaAdjusted: number | null;
  eProcess: EProcessResult | null;
  note: string;
};

const PROMOTION_NOTE =
  "Promotion bar is anytime-valid (peeking-safe) and multiplicity-charged, " +
  "but it is not an edge claim and not live trading: the frozen evidence " +
  "bar still governs claims, and any champion swap is paper-only subject " +
  "to owner/G6 process. No credible edge is asserted.";

export function evaluatePromotion(input: PromotionInput): PromotionEvaluation {
  const checks: PromotionCheck[] = [];
  const add = (id: string, passed: boolean, detail: string) =>
    checks.push({ id, passed, detail });
  const raw = (isPlainObject(input) ? input : {}) as Record<string, unknown>;

  // Registry + challenger + pre-registered promote config.
  let trial: TrialRecord | null = null;
  let multiplicity: Multiplicity | null = null;
  let registryError: string | null = null;
  try {
    if (!Array.isArray(raw.registry)) fail("registry must be an array");
    if (typeof raw.challengerTrialId !== "string" || raw.challengerTrialId === "") {
      fail("challengerTrialId must be a non-empty string");
    }
    trial =
      (raw.registry as TrialRecord[]).find((r) => r?.trialId === raw.challengerTrialId) ??
      null;
    if (trial) multiplicity = countMultiplicity(raw.registry as TrialRecord[], trial.familyId);
  } catch (e) {
    trial = null;
    multiplicity = null;
    registryError = e instanceof Error ? e.message : String(e);
  }
  add(
    "registry_records_valid",
    registryError === null && trial !== null,
    registryError !== null
      ? `registry invalid: ${registryError}`
      : trial
        ? `challenger trial ${trial.trialId} in family ${trial.familyId}`
        : "challenger trial_not_registered",
  );
  add(
    "trial_claim_eligible",
    trial !== null && trial.claimEligible,
    trial
      ? trial.claimEligible
        ? "pre-registered before its window, no re-tuning on overlapping data"
        : trial.ineligibilityReasons.join(", ")
      : "trial_not_registered",
  );
  add(
    "registry_durable",
    raw.registryPersistence === "durable",
    `registry persistence must be "durable" (persisted + verified store), got ${String(raw.registryPersistence)}`,
  );

  let config: Record<string, unknown> = {};
  try {
    const parsed: unknown = trial ? JSON.parse(trial.canonicalConfig) : null;
    if (isPlainObject(parsed)) config = parsed;
  } catch {
    config = {};
  }
  const boundR = config.anytime_valid_bound_r;
  add(
    "promote_rule_preregistered",
    config.promote_rule_id === PROMOTE_RULE_ID &&
      isFiniteNumber(boundR) &&
      (boundR as number) > 0 &&
      typeof config.champion_id === "string" &&
      config.champion_id === raw.championId &&
      typeof raw.championId === "string" &&
      raw.championId !== "" &&
      raw.championId !== raw.challengerTrialId,
    `trial config must declare promote_rule_id=${PROMOTE_RULE_ID}, a positive ` +
      `anytime_valid_bound_r and champion_id matching the champion being ` +
      `challenged; got rule=${String(config.promote_rule_id)} bound=` +
      `${String(boundR)} champion_id=${String(config.champion_id)}`,
  );

  // Outcome stream declarations + descriptive floor. n>=50 is a
  // policy floor for even considering promotion, not a power claim:
  // the e-process alpha below is the actual error control.
  const outcomes = Array.isArray(raw.outcomesR) ? (raw.outcomesR as unknown[]) : null;
  const outcomesFinite =
    outcomes !== null && outcomes.every((x) => isFiniteNumber(x));
  add(
    "outcome_stream_declared",
    raw.nonOverlappingOutcomes === true && raw.outcomesInResolutionOrder === true,
    "outcomes must be declared non-overlapping and in resolution order; " +
      "overlapping holding periods break the conditional-mean null",
  );
  add(
    "descriptive_floor_n",
    outcomesFinite && outcomes!.length >= EVIDENCE_BAR.descriptiveOnlyMinN,
    `resolved n=${outcomes?.length ?? "invalid"}, policy floor ` +
      `${EVIDENCE_BAR.descriptiveOnlyMinN} (descriptive only, not powered)`,
  );

  // Attrition accounting, same bars as the evidence bar.
  const isIntAtLeast = (v: unknown, min: number): v is number =>
    typeof v === "number" && Number.isInteger(v) && v >= min;
  const accountingOk =
    outcomesFinite &&
    isIntAtLeast(raw.eligibleN, 0) &&
    isIntAtLeast(raw.unresolvedN, 0) &&
    isIntAtLeast(raw.lostN, 0) &&
    (raw.eligibleN as number) ===
      outcomes!.length + (raw.unresolvedN as number) + (raw.lostN as number);
  const unresolvedShare =
    accountingOk && (raw.eligibleN as number) > 0
      ? (raw.unresolvedN as number) / (raw.eligibleN as number)
      : null;
  add(
    "attrition_accounted",
    accountingOk &&
      (raw.lostN as number) <= EVIDENCE_BAR.maxLostOutcomes &&
      unresolvedShare !== null &&
      unresolvedShare <= EVIDENCE_BAR.maxUnresolvedShareOfEligible,
    accountingOk
      ? `eligible=${String(raw.eligibleN)} resolved=${outcomes!.length} ` +
          `unresolved=${String(raw.unresolvedN)} lost=${String(raw.lostN)}; ` +
          `lost must be 0 and unresolved share <= ${EVIDENCE_BAR.maxUnresolvedShareOfEligible}`
      : "eligibleN must equal resolved + unresolvedN + lostN (non-negative integers)",
  );

  add(
    "primary_horizon_and_benchmark",
    raw.horizonBars === EVIDENCE_BAR.primaryHorizonBars &&
      raw.benchmarkBasisId === EVIDENCE_BAR.benchmarkBasisId,
    `expected ${EVIDENCE_BAR.primaryHorizonBars} bars vs ${EVIDENCE_BAR.benchmarkBasisId}; ` +
      `got horizon=${String(raw.horizonBars)} benchmark=${String(raw.benchmarkBasisId)}`,
  );
  const cost = isPlainObject(raw.costBasis) ? raw.costBasis : {};
  add(
    "cost_basis",
    cost.basisId === EVIDENCE_BAR.costBasisId &&
      cost.scheduleVersion === EVIDENCE_BAR.costScheduleVersion &&
      cost.scheduleVerified === true &&
      cost.measurementNotionalEur === EVIDENCE_BAR.measurementNotionalEur &&
      cost.paperAmountReported === true,
    "net of estimated round-trip costs on the verified schedule " +
      `${EVIDENCE_BAR.costScheduleVersion}; got basis=${String(cost.basisId)} ` +
      `schedule=${String(cost.scheduleVersion)} verified=${String(cost.scheduleVerified)} ` +
      `notional=${String(cost.measurementNotionalEur)} ` +
      `paperAmountReported=${String(cost.paperAmountReported)}`,
  );

  // E-process at the multiplicity-adjusted alpha + materiality.
  const alphaAdjusted = multiplicity?.bonferroniAlpha ?? null;
  let eProcess: EProcessResult | null = null;
  let eProcessError: string | null = null;
  if (outcomesFinite && isFiniteNumber(boundR) && (boundR as number) > 0) {
    try {
      eProcess = eProcessMeanTest(outcomes as number[], {
        boundR: boundR as number,
        nullMeanR: 0,
        alpha: alphaAdjusted ?? undefined,
      });
    } catch (e) {
      eProcessError = e instanceof Error ? e.message : String(e);
    }
  }
  add(
    "outcomes_within_bound",
    eProcess !== null,
    eProcess !== null
      ? `all ${eProcess.n} outcomes inside pre-registered ±${String(boundR)}R`
      : (eProcessError ?? "outcomes/bound invalid; e-process not run"),
  );
  add(
    "materiality_mean_r",
    eProcess?.meanR != null && eProcess.meanR >= EVIDENCE_BAR.minObservedMeanR,
    `observed mean must be >= ${EVIDENCE_BAR.minObservedMeanR}R, got ${String(eProcess?.meanR)}R`,
  );
  add(
    "anytime_valid_significance",
    eProcess !== null &&
      alphaAdjusted !== null &&
      eProcess.anytimePValue <= alphaAdjusted,
    eProcess === null || alphaAdjusted === null
      ? "e-process or multiplicity unavailable"
      : `anytime p=${eProcess.anytimePValue.toExponential(3)} vs Bonferroni ` +
          `alpha=${alphaAdjusted.toExponential(3)} (${multiplicity!.tests} tests = ` +
          `${multiplicity!.universeSize} universe x ${multiplicity!.trialCount} trial(s)); ` +
          `log e-value=${eProcess.logEValue.toFixed(3)}, max=${eProcess.maxLogEValue.toFixed(3)}` +
          (eProcess.firstCrossingN !== null
            ? `, first crossed at n=${eProcess.firstCrossingN}`
            : ", never crossed"),
  );

  const barMet = checks.every((c) => c.passed);
  return {
    verdict: barMet ? "promotion_bar_met" : "keep_champion",
    claimAllowed: false,
    liveTradingAllowed: false,
    reasons: checks.filter((c) => !c.passed).map((c) => c.id),
    checks,
    multiplicity,
    alphaAdjusted,
    eProcess,
    note: PROMOTION_NOTE,
  };
}
