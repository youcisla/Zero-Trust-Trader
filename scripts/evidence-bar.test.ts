// Pre-registered evidence bar tests (QUANT-12/13, DOC-11).
// Fixtures are constructed summaries with hand-checkable bars; no
// strategy result is asserted and nothing here is evidence of an edge.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EVIDENCE_BAR,
  EVIDENCE_BAR_DERIVED,
  canonicalizeTrialConfig,
  countMultiplicity,
  evaluateEvidence,
  hashTrialConfig,
  registerTrial,
  requiredResolvedN,
  type EvidenceEvaluationInput,
  type TrialRecord,
  type TrialRegistrationInput,
} from "../src/lib/evidence-bar.ts";

const config = (over: Record<string, unknown> = {}) => ({
  hypothesis: "gates+LLM beats gates-only among deterministic passers",
  cohort_definition: "all deterministic passers, 21-bar primary horizon",
  r_definition: "1R = net excess return of 1% at measurement notional",
  strategy: "gates-v2",
  ...over,
});

const trialInput = (over: Partial<TrialRegistrationInput> = {}): TrialRegistrationInput => ({
  trialId: "trial-1",
  familyId: "exp-1",
  config: config(),
  dataWindow: { start: "2027-01-01", end: "2027-12-31" },
  universeSize: 877,
  registeredAt: "2026-12-14T00:00:00.000Z",
  ...over,
});

const oneTrialRegistry = (): TrialRecord[] => registerTrial([], trialInput()).registry;

/** Summary that clears every bar for the one-trial/877 registry:
 *  n = 2,369 = requiredResolvedN(877); mean 0.1R, sd 1R gives
 *  z = 0.1*sqrt(2369) ≈ 4.87, two-sided p ≈ 1.1e-6, under the
 *  Bonferroni alpha 0.05/877 ≈ 5.7e-5. */
const passingInput = (
  registry: TrialRecord[],
  over: Partial<EvidenceEvaluationInput> = {},
): EvidenceEvaluationInput => ({
  registry,
  trialId: "trial-1",
  evidenceBarVersion: EVIDENCE_BAR.version,
  resolvedN: 2369,
  overlappingOutcomes: false,
  eligibleN: 2369,
  unresolvedN: 0,
  lostN: 0,
  horizonBars: 21,
  observedMeanR: 0.1,
  observedSdR: 1,
  benchmarkBasisId: EVIDENCE_BAR.benchmarkBasisId,
  costBasis: {
    basisId: EVIDENCE_BAR.costBasisId,
    scheduleVersion: EVIDENCE_BAR.costScheduleVersion,
    scheduleVerified: true,
    measurementNotionalEur: 1000,
    paperAmountReported: true,
  },
  cohort: { cohortCount: 1, selectionRuleId: EVIDENCE_BAR.selectionRuleId },
  calibration: { nResolved: 2369, brierSkillVsBaseRate: 0.05, meanForecastP: 0.32, eventRate: 0.3 },
  ...over,
});

test("frozen bar: 0.1R at sd 1R needs 785, 2,369 after Bonferroni over 877; n=50 detects only ~0.40R", () => {
  assert.equal(EVIDENCE_BAR.effectR, 0.1);
  assert.equal(EVIDENCE_BAR.sdR, 1);
  assert.equal(EVIDENCE_BAR.alpha, 0.05);
  assert.equal(EVIDENCE_BAR.power, 0.8);
  assert.equal(EVIDENCE_BAR.primaryHorizonBars, 21);
  assert.deepEqual(EVIDENCE_BAR.secondaryHorizonsBars, [1, 5, 63]);
  // (z_{0.975} + z_{0.8})^2 / 0.1^2 = (1.960 + 0.842)^2 * 100 ≈ 784.9 -> 785.
  assert.equal(EVIDENCE_BAR_DERIVED.minResolvedNUnadjusted, 785);
  assert.equal(requiredResolvedN(1), 785);
  // Bonferroni alpha 0.05/877, z ≈ 4.03: (4.03 + 0.842)^2 * 100 ≈ 2369.
  assert.equal(EVIDENCE_BAR_DERIVED.minResolvedNUniverseOnly, 2369);
  assert.equal(requiredResolvedN(877), 2369);
  assert.ok(Math.abs(EVIDENCE_BAR_DERIVED.bonferroniAlphaUniverseOnly - 0.05 / 877) < 1e-15);
  assert.ok(Math.abs(EVIDENCE_BAR_DERIVED.detectableEffectRAtLegacyN50 - 0.3962) < 1e-3);
  assert.ok(Object.isFrozen(EVIDENCE_BAR) && Object.isFrozen(EVIDENCE_BAR.calibration));
  assert.throws(() => {
    (EVIDENCE_BAR as { effectR: number }).effectR = 0.01;
  }, TypeError);
});

test("config hash is canonical (key order free), changes with config, rejects non-JSON", () => {
  assert.equal(hashTrialConfig({ a: 1, b: { c: [1, 2] } }), hashTrialConfig({ b: { c: [1, 2] }, a: 1 }));
  assert.notEqual(hashTrialConfig(config()), hashTrialConfig(config({ strategy: "gates-v3" })));
  assert.match(hashTrialConfig(config()), /^fnv1a64:[0-9a-f]{16}$/);
  assert.equal(canonicalizeTrialConfig({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.throws(() => hashTrialConfig({ a: Number.NaN }), /finite/);
  assert.throws(() => hashTrialConfig({ a: () => 1 }), /JSON data/);
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.throws(() => hashTrialConfig(cyclic), /cycles/);
});

test("registerTrial: eligible pre-registration, registry is immutable", () => {
  const empty: TrialRecord[] = [];
  const { registry, record } = registerTrial(empty, trialInput());
  assert.equal(empty.length, 0);
  assert.equal(registry.length, 1);
  assert.equal(record.claimEligible, true);
  assert.deepEqual(record.ineligibilityReasons, []);
  assert.equal(record.configHash, hashTrialConfig(config()));
});

test("registerTrial rejects duplicates and incomplete pre-registration", () => {
  const registry = oneTrialRegistry();
  assert.throws(() => registerTrial(registry, trialInput()), /duplicate_trial_id/);
  assert.throws(
    () => registerTrial(registry, trialInput({ trialId: "trial-2" })),
    /duplicate_trial:/,
  );
  assert.throws(
    () => registerTrial([], trialInput({ config: config({ r_definition: " " }) })),
    /config\.r_definition/,
  );
  assert.throws(
    () => registerTrial([], trialInput({ dataWindow: { start: "2027-02-30", end: "2027-12-31" } })),
    /real calendar date/,
  );
  assert.throws(
    () => registerTrial([], trialInput({ dataWindow: { start: "2027-12-31", end: "2027-01-01" } })),
    /on or before/,
  );
  assert.throws(() => registerTrial([], trialInput({ universeSize: 0 })), /universeSize/);
  assert.throws(() => registerTrial([], trialInput({ registeredAt: "not-a-date" })), /registeredAt/);
});

test("re-tuning on overlapping data is recorded for multiplicity but claim-ineligible; fresh window is eligible", () => {
  const first = registerTrial([], trialInput());
  const retuned = registerTrial(
    first.registry,
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "gates-v3-tuned" }),
      dataWindow: { start: "2027-06-01", end: "2028-05-31" }, // overlaps trial-1
      registeredAt: "2027-05-01T00:00:00.000Z",
    }),
  );
  assert.equal(retuned.registry.length, 2); // counted, not hidden
  assert.equal(retuned.record.claimEligible, false);
  assert.ok(retuned.record.ineligibilityReasons.includes("retuned_on_same_data"));

  const fresh = registerTrial(
    first.registry,
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "gates-v3-tuned" }),
      dataWindow: { start: "2028-01-01", end: "2028-12-31" }, // disjoint OOS
      registeredAt: "2027-12-01T00:00:00.000Z",
    }),
  );
  assert.equal(fresh.record.claimEligible, true);
});

test("late registration and identical-config reuse on overlapping data are ineligible", () => {
  const late = registerTrial([], trialInput({ registeredAt: "2027-01-01T00:00:00.000Z" }));
  assert.equal(late.record.claimEligible, false);
  assert.deepEqual(late.record.ineligibilityReasons, ["registered_after_window_start"]);

  const first = registerTrial([], trialInput());
  const reused = registerTrial(
    first.registry,
    trialInput({
      trialId: "trial-2",
      dataWindow: { start: "2027-07-01", end: "2028-06-30" },
      registeredAt: "2027-06-01T00:00:00.000Z",
    }),
  );
  assert.equal(reused.record.claimEligible, false);
  assert.ok(reused.record.ineligibilityReasons.includes("config_reused_on_overlapping_window"));
});

test("countMultiplicity: tests = universe x trials, required n rises with trials", () => {
  const one = countMultiplicity(oneTrialRegistry(), "exp-1");
  assert.deepEqual(
    { trialCount: one.trialCount, universeSize: one.universeSize, tests: one.tests },
    { trialCount: 1, universeSize: 877, tests: 877 },
  );
  assert.equal(one.requiredResolvedN, 2369);

  const two = registerTrial(
    oneTrialRegistry(),
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "gates-v3" }),
      dataWindow: { start: "2028-01-01", end: "2028-12-31" },
      registeredAt: "2027-12-01T00:00:00.000Z",
      universeSize: 900, // universe grew: family maximum applies
    }),
  ).registry;
  const m = countMultiplicity(two, "exp-1");
  assert.equal(m.tests, 1800);
  assert.equal(m.universeSize, 900);
  assert.ok(m.requiredResolvedN > 2369);
  assert.ok(Math.abs(m.bonferroniAlpha - 0.05 / 1800) < 1e-15);
  assert.throws(() => countMultiplicity(two, "no-such-family"), /no trials/);
});

test("evaluateEvidence: all bars met allows the combined claim", () => {
  const result = evaluateEvidence(passingInput(oneTrialRegistry()));
  assert.equal(result.state, "claim_allowed");
  assert.equal(result.claimAllowed, true);
  assert.equal(result.edgeBarsMet, true);
  assert.equal(result.calibrationBarsMet, true);
  assert.deepEqual(result.reasons, []);
  assert.equal(result.requiredResolvedN, 2369);
  assert.ok(result.pValueTwoSided !== null && result.pValueTwoSided < 0.05 / 877);
});

test("evaluateEvidence: legacy n=50 is descriptive only, even with a huge mean", () => {
  const result = evaluateEvidence(
    passingInput(oneTrialRegistry(), {
      resolvedN: 50,
      eligibleN: 50,
      observedMeanR: 0.5,
      calibration: { nResolved: 50, brierSkillVsBaseRate: 0.2, meanForecastP: 0.3, eventRate: 0.3 },
    }),
  );
  assert.equal(result.state, "research_mode");
  assert.equal(result.claimAllowed, false);
  assert.equal(result.descriptiveOnly, true);
  assert.ok(result.reasons.includes("resolved_n_bar"));
  assert.ok(result.reasons.includes("calibration_n_bar"));
  // Detectable effect at n=50 under 877 tests is ~0.69R, far above 0.1R.
  assert.ok(result.detectableEffectR !== null && result.detectableEffectR > 0.6);
});

test("evaluateEvidence: a second trial raises the bar past previously sufficient n", () => {
  const two = registerTrial(
    oneTrialRegistry(),
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "gates-v3" }),
      dataWindow: { start: "2028-01-01", end: "2028-12-31" },
      registeredAt: "2027-12-01T00:00:00.000Z",
    }),
  ).registry;
  const result = evaluateEvidence(passingInput(two));
  assert.equal(result.multiplicity?.tests, 1754);
  assert.equal(result.requiredResolvedN, 2527);
  assert.equal(result.claimAllowed, false);
  assert.ok(result.reasons.includes("resolved_n_bar"));
});

test("evaluateEvidence: unregistered / retuned trial cannot claim", () => {
  const missing = evaluateEvidence(passingInput(oneTrialRegistry(), { trialId: "ghost" }));
  assert.equal(missing.claimAllowed, false);
  assert.ok(missing.reasons.includes("trial_registered"));
  assert.equal(missing.requiredResolvedN, null);

  const retunedRegistry = registerTrial(
    oneTrialRegistry(),
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "tuned" }),
      dataWindow: { start: "2027-06-01", end: "2028-05-31" },
      registeredAt: "2027-05-01T00:00:00.000Z",
    }),
  ).registry;
  const retuned = evaluateEvidence(passingInput(retunedRegistry, { trialId: "trial-2" }));
  assert.equal(retuned.claimAllowed, false);
  assert.ok(retuned.reasons.includes("trial_claim_eligible"));
});

test("evaluateEvidence: each non-n bar blocks the claim on its own", () => {
  const registry = oneTrialRegistry();
  const cases: [Partial<EvidenceEvaluationInput>, string][] = [
    [{ horizonBars: 5 }, "primary_horizon"],
    [{ benchmarkBasisId: "SPY" }, "benchmark_basis"],
    [
      {
        costBasis: {
          basisId: EVIDENCE_BAR.costBasisId,
          scheduleVersion: EVIDENCE_BAR.costScheduleVersion,
          scheduleVerified: false, // today's reality: unverified schedule
          measurementNotionalEur: 1000,
          paperAmountReported: true,
        },
      },
      "cost_basis",
    ],
    [{ cohort: { cohortCount: 3, selectionRuleId: EVIDENCE_BAR.selectionRuleId } }, "single_cohort_selection"],
    [{ eligibleN: 2370, lostN: 1 }, "attrition_accounted"],
    [{ eligibleN: 3000, unresolvedN: 631 }, "attrition_accounted"], // >10% unresolved
    [{ observedMeanR: 0.01 }, "significance_bonferroni"],
    [{ observedMeanR: -0.1 }, "significance_bonferroni"],
    [{ observedSdR: 2 }, "precision_at_observed_sd"], // sd 2R needs ~4x n
    [{ overlappingOutcomes: true }, "overlap_accounted"],
    [{ overlappingOutcomes: true, effectiveN: 1000 }, "resolved_n_bar"],
    [{ calibration: null }, "calibration_n_bar"],
    [
      { calibration: { nResolved: 2369, brierSkillVsBaseRate: 0, meanForecastP: 0.3, eventRate: 0.3 } },
      "calibration_brier_skill",
    ],
    [
      { calibration: { nResolved: 2369, brierSkillVsBaseRate: 0.05, meanForecastP: 0.5, eventRate: 0.3 } },
      "calibration_in_the_large",
    ],
    [{ evidenceBarVersion: "evidence-bar-v0" }, "evidence_bar_version"],
  ];
  for (const [over, reason] of cases) {
    const result = evaluateEvidence(passingInput(registry, over));
    assert.equal(result.claimAllowed, false, `${reason} case must not claim`);
    assert.equal(result.state, "research_mode");
    assert.ok(result.reasons.includes(reason), `expected ${reason}, got ${result.reasons.join(",")}`);
  }
});

test("evaluateEvidence: overlapping outcomes with honest effective n can still clear", () => {
  const result = evaluateEvidence(
    passingInput(oneTrialRegistry(), {
      resolvedN: 5000,
      eligibleN: 5000,
      overlappingOutcomes: true,
      effectiveN: 2369,
    }),
  );
  assert.equal(result.effectiveNUsed, 2369);
  assert.equal(result.claimAllowed, true);
});

test("evaluateEvidence: invalid inputs fail closed with reasons, never throw, never claim", () => {
  const registry = oneTrialRegistry();
  const invalids: Partial<EvidenceEvaluationInput>[] = [
    { resolvedN: -1 },
    { resolvedN: 2369.5 },
    { observedMeanR: Number.NaN },
    { observedSdR: 0 },
    { observedSdR: Number.POSITIVE_INFINITY },
    { eligibleN: 10 }, // accounting mismatch
    { calibration: { nResolved: 2369, brierSkillVsBaseRate: 2, meanForecastP: 0.3, eventRate: 0.3 } },
    { calibration: { nResolved: 2369, brierSkillVsBaseRate: 0.05, meanForecastP: 1.5, eventRate: 0.3 } },
  ];
  for (const over of invalids) {
    const result = evaluateEvidence(passingInput(registry, over));
    assert.equal(result.claimAllowed, false);
    assert.equal(result.state, "research_mode");
    assert.ok(result.reasons.length > 0);
  }
  // Even a wholly malformed summary returns research mode.
  const garbage = evaluateEvidence(null as unknown as EvidenceEvaluationInput);
  assert.equal(garbage.state, "research_mode");
  assert.equal(garbage.claimAllowed, false);
});

test("P1-1 universe floor: registration rejects <877, multiplicity floors a hand-crafted small universe", () => {
  for (const universeSize of [1, 100, 876]) {
    assert.throws(() => registerTrial([], trialInput({ universeSize })), /universeSize.*877/);
  }
  assert.equal(registerTrial([], trialInput({ universeSize: 877 })).record.universeSize, 877);

  // Hand-crafted record bypassing registerTrial, claiming only 1
  // symbol was screened: the bar must not drop to the unadjusted
  // n=785 — multiplicity floors at the 877 screen.
  const [record] = oneTrialRegistry();
  const forgedSmallUniverse = [{ ...record, universeSize: 1 }];
  const m = countMultiplicity(forgedSmallUniverse, "exp-1");
  assert.equal(m.universeSize, 877);
  assert.equal(m.tests, 877);
  assert.equal(m.requiredResolvedN, 2369);

  const atUnadjustedN = evaluateEvidence(
    passingInput(forgedSmallUniverse, {
      resolvedN: 785,
      eligibleN: 785,
      calibration: { nResolved: 785, brierSkillVsBaseRate: 0.05, meanForecastP: 0.32, eventRate: 0.3 },
    }),
  );
  assert.equal(atUnadjustedN.claimAllowed, false);
  assert.equal(atUnadjustedN.requiredResolvedN, 2369);
  assert.ok(atUnadjustedN.reasons.includes("resolved_n_bar"));
  // Meeting the floored 877 bar in full is a claim; the floor
  // corrects the understated universe, it does not invalidate.
  assert.equal(evaluateEvidence(passingInput(forgedSmallUniverse)).claimAllowed, true);
});

test("P1-2 forged/inconsistent trial records cannot claim (evaluateEvidence re-derives every record)", () => {
  const [record] = oneTrialRegistry();
  const noHypothesis = config();
  delete noHypothesis.hypothesis;
  const cases: [string, TrialRecord[]][] = [
    // Registered after the window started, stored as eligible.
    ["late registration forged eligible", [{ ...record, registeredAt: "2027-06-01T00:00:00.000Z" }]],
    ["registered exactly at window start forged eligible", [{ ...record, registeredAt: "2027-01-01T00:00:00.000Z" }]],
    ["registeredAt garbage", [{ ...record, registeredAt: "not-a-date" }]],
    ["registeredAt date-only (no timezone)", [{ ...record, registeredAt: "2026-12-14" }]],
    ["registeredAt missing", [{ ...record, registeredAt: undefined as unknown as string }]],
    ["registeredAt overflow date", [{ ...record, registeredAt: "2026-02-30T00:00:00.000Z" }]],
    ["configHash mismatch", [{ ...record, configHash: "fnv1a64:0000000000000000" }]],
    ["configHash of a different config", [{ ...record, configHash: hashTrialConfig(config({ strategy: "other" })) }]],
    ["canonicalConfig not JSON", [{ ...record, canonicalConfig: "not json" }]],
    ["canonicalConfig empty object", [{ ...record, canonicalConfig: "{}", configHash: hashTrialConfig({}) }]],
    [
      "canonicalConfig missing required field, hash correct for it",
      [{ ...record, canonicalConfig: canonicalizeTrialConfig(noHypothesis), configHash: hashTrialConfig(noHypothesis) }],
    ],
    [
      "canonicalConfig blank required field, hash correct for it",
      [
        {
          ...record,
          canonicalConfig: canonicalizeTrialConfig(config({ r_definition: " " })),
          configHash: hashTrialConfig(config({ r_definition: " " })),
        },
      ],
    ],
    // Same config, keys not in canonical (sorted) order.
    ["canonicalConfig not canonical form", [{ ...record, canonicalConfig: JSON.stringify(config()) }]],
    ["claimEligible true with reasons", [{ ...record, ineligibilityReasons: ["retuned_on_same_data"] }]],
    ["claimEligible false with no reasons", [{ ...record, claimEligible: false }]],
    ["unknown ineligibility reason", [{ ...record, claimEligible: false, ineligibilityReasons: ["because"] }]],
    ["window reversed", [{ ...record, dataWindow: { start: "2027-12-31", end: "2027-01-01" } }]],
    ["window not a real date", [{ ...record, dataWindow: { start: "2027-02-30", end: "2027-12-31" } }]],
    ["duplicate trialId, identical record", [record, { ...record }]],
    [
      "duplicate trialId across families",
      [
        record,
        {
          ...registerTrial([], trialInput({ trialId: "trial-x", familyId: "exp-2" })).record,
          trialId: "trial-1",
        },
      ],
    ],
    // An invalid record in another family poisons the registry:
    // validation covers every record, not just the claimed trial.
    [
      "invalid record in another family",
      [record, { ...record, trialId: "trial-9", familyId: "exp-2", configHash: "fnv1a64:0000000000000000" }],
    ],
  ];
  for (const [name, registry] of cases) {
    const result = evaluateEvidence(passingInput(registry));
    assert.equal(result.claimAllowed, false, `${name} must not claim`);
    assert.equal(result.state, "research_mode", name);
    assert.ok(
      result.reasons.includes("registry_records_valid"),
      `${name}: expected registry_records_valid, got ${result.reasons.join(",")}`,
    );
  }
});

test("P1-2 eligibility is re-derived vs prior family trials: forged-eligible retune/reuse/late cannot claim", () => {
  // n large enough for the 2-trial multiplicity (tests=1754,
  // required 2527), so only the forgery can block the claim.
  const bigN = {
    resolvedN: 3000,
    eligibleN: 3000,
    calibration: { nResolved: 3000, brierSkillVsBaseRate: 0.05, meanForecastP: 0.32, eventRate: 0.3 },
  };
  const forgeEligible = (registry: TrialRecord[], trialId: string): TrialRecord[] =>
    registry.map((r) => (r.trialId === trialId ? { ...r, claimEligible: true, ineligibilityReasons: [] } : r));

  const retuned = registerTrial(
    oneTrialRegistry(),
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "tuned" }),
      dataWindow: { start: "2027-06-01", end: "2028-05-31" },
      registeredAt: "2027-05-01T00:00:00.000Z",
    }),
  ).registry;
  const retunedForged = evaluateEvidence(passingInput(forgeEligible(retuned, "trial-2"), { trialId: "trial-2", ...bigN }));
  assert.equal(retunedForged.claimAllowed, false);
  assert.ok(retunedForged.reasons.includes("registry_records_valid"));

  const reused = registerTrial(
    oneTrialRegistry(),
    trialInput({
      trialId: "trial-2",
      dataWindow: { start: "2027-07-01", end: "2028-06-30" },
      registeredAt: "2027-06-01T00:00:00.000Z",
    }),
  ).registry;
  const reusedForged = evaluateEvidence(passingInput(forgeEligible(reused, "trial-2"), { trialId: "trial-2", ...bigN }));
  assert.equal(reusedForged.claimAllowed, false);
  assert.ok(reusedForged.reasons.includes("registry_records_valid"));

  const late = registerTrial([], trialInput({ registeredAt: "2027-03-01T00:00:00.000Z" })).registry;
  const lateForged = evaluateEvidence(passingInput(forgeEligible(late, "trial-1")));
  assert.equal(lateForged.claimAllowed, false);
  assert.ok(lateForged.reasons.includes("registry_records_valid"));

  // The honest versions still evaluate as valid registries whose
  // trial is simply ineligible (not a registry-validity failure).
  const honest = evaluateEvidence(passingInput(retuned, { trialId: "trial-2", ...bigN }));
  assert.equal(honest.claimAllowed, false);
  assert.ok(!honest.reasons.includes("registry_records_valid"));
  assert.ok(honest.reasons.includes("trial_claim_eligible"));

  // Appending to / counting a forged registry also fails closed.
  assert.throws(() => registerTrial(forgeEligible(retuned, "trial-2"), trialInput({ trialId: "trial-3" })), /inconsistent/);
  assert.throws(() => countMultiplicity(forgeEligible(retuned, "trial-2"), "exp-1"), /inconsistent/);
});

test("registeredAt must be an ISO timestamp with timezone; offsets are honoured vs UTC window start", () => {
  assert.throws(() => registerTrial([], trialInput({ registeredAt: "2026-12-14" })), /registeredAt/);
  assert.throws(() => registerTrial([], trialInput({ registeredAt: "2026-12-14T00:00:00" })), /registeredAt/);
  assert.throws(() => registerTrial([], trialInput({ registeredAt: "Dec 14 2026" })), /registeredAt/);
  // 2027-01-01T00:30+01:00 is 2026-12-31T23:30Z: before the
  // 2027-01-01 UTC window start, so eligible.
  const offset = registerTrial([], trialInput({ registeredAt: "2027-01-01T00:30:00+01:00" }));
  assert.equal(offset.record.claimEligible, true);
  assert.equal(evaluateEvidence(passingInput(offset.registry)).claimAllowed, true);
});

test("materiality: claim requires observed mean >= 0.05R, however significant", () => {
  assert.equal(EVIDENCE_BAR.minObservedMeanR, 0.05);
  const registry = oneTrialRegistry();
  // n=20,000, mean 0.04R, sd 1R: z = 0.04*sqrt(20000) ≈ 5.66,
  // p ≈ 1.5e-8, well under Bonferroni 5.7e-5 — significant but
  // below the materiality floor, so no claim.
  const trivial = evaluateEvidence(
    passingInput(registry, {
      resolvedN: 20000,
      eligibleN: 20000,
      observedMeanR: 0.04,
      calibration: { nResolved: 20000, brierSkillVsBaseRate: 0.05, meanForecastP: 0.32, eventRate: 0.3 },
    }),
  );
  assert.equal(trivial.checks.find((c) => c.id === "significance_bonferroni")?.passed, true);
  assert.equal(trivial.claimAllowed, false);
  assert.equal(trivial.edgeBarsMet, false);
  assert.deepEqual(trivial.reasons, ["materiality_mean_r"]);

  const justBelow = evaluateEvidence(
    passingInput(registry, {
      resolvedN: 20000,
      eligibleN: 20000,
      observedMeanR: 0.0499,
      calibration: { nResolved: 20000, brierSkillVsBaseRate: 0.05, meanForecastP: 0.32, eventRate: 0.3 },
    }),
  );
  assert.equal(justBelow.claimAllowed, false);
  assert.ok(justBelow.reasons.includes("materiality_mean_r"));

  // Exactly 0.05R at n=10,000: z = 5, p ≈ 5.7e-7 < 5.7e-5, and
  // the floor is inclusive, so the combined claim clears.
  const atFloor = evaluateEvidence(
    passingInput(registry, {
      resolvedN: 10000,
      eligibleN: 10000,
      observedMeanR: 0.05,
      calibration: { nResolved: 10000, brierSkillVsBaseRate: 0.05, meanForecastP: 0.32, eventRate: 0.3 },
    }),
  );
  assert.equal(atFloor.claimAllowed, true);
  assert.deepEqual(atFloor.reasons, []);
});

test("registry order must not contradict registeredAt: a reordered retune cannot claim", () => {
  // Honest registry: trial-2 is a retune on overlapping data,
  // registered after trial-1, claim-ineligible.
  const honest = registerTrial(
    oneTrialRegistry(),
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "tuned" }),
      dataWindow: { start: "2027-06-01", end: "2028-05-31" },
      registeredAt: "2027-05-01T00:00:00.000Z",
    }),
  ).registry;
  const [original, retuned] = honest;
  // Laundering attempt: move the retune first and swap the stored
  // eligibility to match the new array order (retune now has no
  // prior family trial; the original now looks like the retune).
  // Array order then contradicts registeredAt within the family.
  const reordered: TrialRecord[] = [
    { ...retuned, claimEligible: true, ineligibilityReasons: [] },
    { ...original, claimEligible: false, ineligibilityReasons: ["retuned_on_same_data"] },
  ];
  // n=3,000 clears the honest 2-trial bar (required 2,527), so
  // only the order contradiction can block this claim.
  const result = evaluateEvidence(
    passingInput(reordered, {
      trialId: "trial-2",
      resolvedN: 3000,
      eligibleN: 3000,
      calibration: { nResolved: 3000, brierSkillVsBaseRate: 0.05, meanForecastP: 0.32, eventRate: 0.3 },
    }),
  );
  assert.equal(result.claimAllowed, false);
  assert.equal(result.state, "research_mode");
  assert.ok(result.reasons.includes("registry_records_valid"));
  assert.match(
    result.checks.find((c) => c.id === "registry_records_valid")?.detail ?? "",
    /registry_order.*non-decreasing/,
  );
  assert.throws(() => countMultiplicity(reordered, "exp-1"), /registry_order/);
  assert.throws(
    () => registerTrial(reordered, trialInput({ trialId: "trial-3" })),
    /registry_order/,
  );

  // registerTrial must not create such a registry either: a new
  // family trial backdated before the family's latest registeredAt
  // is rejected, while an equal timestamp (non-decreasing) is fine.
  assert.throws(
    () =>
      registerTrial(
        oneTrialRegistry(),
        trialInput({
          trialId: "trial-2",
          config: config({ strategy: "gates-v3" }),
          dataWindow: { start: "2028-01-01", end: "2028-12-31" },
          registeredAt: "2026-12-01T00:00:00.000Z", // before trial-1's 2026-12-14
        }),
      ),
    /registry_order.*non-decreasing/,
  );
  const equalTimestamp = registerTrial(
    oneTrialRegistry(),
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "gates-v3" }),
      dataWindow: { start: "2028-01-01", end: "2028-12-31" },
      registeredAt: "2026-12-14T00:00:00.000Z", // equal to trial-1
    }),
  );
  assert.equal(equalTimestamp.record.claimEligible, true);
  // The order invariant is within a family (eligibility and
  // multiplicity are family-scoped): an earlier-registered trial
  // of another family may follow in the array.
  const otherFamily = registerTrial(
    oneTrialRegistry(),
    trialInput({ trialId: "trial-x", familyId: "exp-2", registeredAt: "2026-12-01T00:00:00.000Z" }),
  );
  assert.equal(countMultiplicity(otherFamily.registry, "exp-2").trialCount, 1);
});

test("whitespace / non-canonical trialId and familyId are rejected everywhere", () => {
  // Leading/trailing (trim mismatch) and internal whitespace: a
  // padded id must not become a distinct trial/family that splits
  // multiplicity or evades the retune rule.
  for (const bad of [" trial-1", "trial-1 ", "\ttrial-1", "trial 1", "trial\t1"]) {
    assert.throws(() => registerTrial([], trialInput({ trialId: bad })), /trialId.*whitespace/, bad);
  }
  for (const bad of [" exp-1", "exp-1 ", "exp-1\t", "exp 1", "\u00a0exp-1"]) {
    assert.throws(() => registerTrial([], trialInput({ familyId: bad })), /familyId.*whitespace/, bad);
  }
  assert.throws(() => countMultiplicity(oneTrialRegistry(), "exp-1 "), /familyId.*whitespace/);
  const paddedQuery = evaluateEvidence(passingInput(oneTrialRegistry(), { trialId: " trial-1" }));
  assert.equal(paddedQuery.claimAllowed, false);

  // Family-splitting forgery: the honest retune relabelled into a
  // padded "new" family and marked eligible. Previously that was
  // a 1-trial family clearing the bar at n=2,369; now the whole
  // registry is invalid.
  const honest = registerTrial(
    oneTrialRegistry(),
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "tuned" }),
      dataWindow: { start: "2027-06-01", end: "2028-05-31" },
      registeredAt: "2027-05-01T00:00:00.000Z",
    }),
  ).registry;
  const splitFamily = honest.map((r) =>
    r.trialId === "trial-2"
      ? { ...r, familyId: "exp-1 ", claimEligible: true, ineligibilityReasons: [] }
      : r,
  );
  const split = evaluateEvidence(passingInput(splitFamily, { trialId: "trial-2" }));
  assert.equal(split.claimAllowed, false);
  assert.ok(split.reasons.includes("registry_records_valid"));
  assert.throws(() => countMultiplicity(splitFamily, "exp-1"), /whitespace/);

  // A padded trialId in a stored record is likewise invalid.
  const [record] = oneTrialRegistry();
  const paddedRecord = evaluateEvidence(passingInput([{ ...record, trialId: "trial-1 " }]));
  assert.equal(paddedRecord.claimAllowed, false);
  assert.ok(paddedRecord.reasons.includes("registry_records_valid"));
});

test("evaluateEvidence is deterministic: same input, identical output", () => {
  const input = passingInput(oneTrialRegistry(), { resolvedN: 50, eligibleN: 50 });
  assert.deepEqual(evaluateEvidence(input), evaluateEvidence(input));
});
