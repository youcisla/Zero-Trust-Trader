// Sprint 7 QUANT tests: persisted trial registry, anytime-valid
// Promote bar, paired ablation harness. Fixtures are constructed
// with hand-checkable answers; no strategy result is asserted and
// nothing here is evidence of an edge.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EVIDENCE_BAR,
  registerTrial,
  type TrialRegistrationInput,
} from "../src/lib/evidence-bar.ts";
import {
  PROMOTE_RULE_ID,
  eProcessMeanTest,
  evaluatePromotion,
  type PromotionInput,
} from "../src/lib/anytime-valid.ts";
import { evaluateAblation, type AblationRow } from "../src/lib/ablation.ts";
import {
  TRIAL_REGISTRY_CAS_LUA,
  TRIAL_REGISTRY_GENESIS_HASH,
  appendTrialToLog,
  createMemoryTrialRegistryStore,
  createRedisTrialRegistryStore,
  createTrialRegistryStore,
  decodeTrialRegistryLog,
  emptyTrialRegistryLog,
  encodeTrialRegistryLog,
  verifyTrialRegistryLog,
} from "../src/lib/trial-registry-store.ts";

const near = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b} (eps ${eps})`);

const config = (over: Record<string, unknown> = {}) => ({
  hypothesis: "gates+LLM beats gates-only among deterministic passers",
  cohort_definition: "all deterministic passers, 21-bar primary horizon",
  r_definition: "1R = net excess return of 1% at measurement notional",
  strategy: "gates-v3-challenger",
  promote_rule_id: PROMOTE_RULE_ID,
  anytime_valid_bound_r: 3,
  champion_id: "gates-v2-champion",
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

// --- e-process core ---------------------------------------------------------

test("e-process first factor is hand-checkable; losses shrink wealth", () => {
  // B=1, mu0=0 => m0=0.5; alternative 0.1R => m1=0.55.
  // lambda_1 = 0.05 / (0.5*0.5 + 0.05^2) = 0.05/0.2525 ≈ 0.19802.
  // x=+1 => y=1, factor 1 + 0.19802*0.5 = 1.09901, log ≈ 0.09441.
  const win = eProcessMeanTest([1], { boundR: 1 });
  near(win.eValue, 1.099009900990099);
  near(win.logEValue, 0.09440968447107477);
  near(win.anytimePValue, 1 / 1.099009900990099);
  // x=-1 => factor 1 - 0.09901 = 0.90099; sup wealth stays 1, p=1.
  const loss = eProcessMeanTest([-1], { boundR: 1 });
  near(loss.eValue, 0.9009900990099009);
  assert.equal(loss.anytimePValue, 1);
  assert.equal(loss.maxLogEValue, 0);
});

test("e-process: null-like alternating outcomes never reject; empty is p=1", () => {
  const alternating = Array.from({ length: 500 }, (_, i) => (i % 2 ? -1 : 1));
  const r = eProcessMeanTest(alternating, { boundR: 2, alpha: 0.05 });
  assert.equal(r.meanR, 0);
  assert.ok(r.logEValue < 0, `logE ${r.logEValue}`);
  // First outcome is a win, so sup wealth exceeds 1 slightly
  // (anytime p ≈ 0.976) — nowhere near rejection at alpha 0.05.
  assert.ok(r.anytimePValue > 0.9, `anytime p ${r.anytimePValue}`);
  assert.equal(r.firstCrossingN, null);
  const empty = eProcessMeanTest([], { boundR: 2, alpha: 0.05 });
  assert.equal(empty.n, 0);
  assert.equal(empty.meanR, null);
  assert.equal(empty.anytimePValue, 1);
});

test("e-process is anytime-valid: early crossing survives later losses", () => {
  // 60 outcomes of +1R at bound 2 cross alpha=0.05/877 (log threshold
  // ln(877/0.05) ≈ 9.77) at n=46; appending 200 losses of -1R drags
  // final wealth down but sup wealth — and the anytime p — stand.
  const wins = Array.from({ length: 60 }, () => 1);
  const alpha = 0.05 / 877;
  const atCrossing = eProcessMeanTest(wins, { boundR: 2, alpha });
  assert.equal(atCrossing.firstCrossingN, 46);
  assert.ok(atCrossing.anytimePValue <= alpha);
  const afterLosses = eProcessMeanTest(
    [...wins, ...Array.from({ length: 200 }, () => -1)],
    { boundR: 2, alpha },
  );
  assert.ok(afterLosses.logEValue < afterLosses.maxLogEValue);
  assert.equal(afterLosses.maxLogEValue, atCrossing.maxLogEValue);
  assert.equal(afterLosses.anytimePValue, atCrossing.anytimePValue);
  assert.equal(afterLosses.firstCrossingN, 46);
});

test("e-process rejects out-of-bound and invalid parameters, never clips", () => {
  assert.throws(() => eProcessMeanTest([3.01], { boundR: 3 }), /outside the pre-registered bound/);
  assert.throws(() => eProcessMeanTest([Number.NaN], { boundR: 3 }), /finite/);
  assert.throws(() => eProcessMeanTest([0], { boundR: 0 }), /boundR must be positive/);
  assert.throws(() => eProcessMeanTest([0], { boundR: 3, nullMeanR: 3 }), /strictly inside/);
  assert.throws(
    () => eProcessMeanTest([0], { boundR: 3, alternativeMeanR: 0 }),
    /alternativeMeanR/,
  );
  assert.throws(() => eProcessMeanTest([0], { boundR: 3, alpha: 1 }), /alpha must be in/);
});

// --- Promote evaluation -------------------------------------------------------

/** 500 outcomes alternating +1R / -0.6R: mean 0.2R, bound 3R.
 *  E-process log wealth ≈ 11.29, anytime p ≈ 1.24e-5, under the
 *  one-trial Bonferroni alpha 0.05/877 ≈ 5.70e-5; first crossing
 *  of that alpha at n=433 (peeking-safe by construction). */
const passingOutcomes = Array.from({ length: 500 }, (_, i) => (i % 2 ? -0.6 : 1));

const passingPromotion = (over: Partial<PromotionInput> = {}): PromotionInput => ({
  registry: registerTrial([], trialInput()).registry,
  challengerTrialId: "trial-1",
  championId: "gates-v2-champion",
  outcomesR: passingOutcomes,
  nonOverlappingOutcomes: true,
  outcomesInResolutionOrder: true,
  registryPersistence: "durable",
  eligibleN: 500,
  unresolvedN: 0,
  lostN: 0,
  horizonBars: 21,
  benchmarkBasisId: EVIDENCE_BAR.benchmarkBasisId,
  costBasis: {
    basisId: EVIDENCE_BAR.costBasisId,
    scheduleVersion: EVIDENCE_BAR.costScheduleVersion,
    scheduleVerified: true,
    measurementNotionalEur: 1000,
    paperAmountReported: true,
  },
  ...over,
});

test("promote: bar met on the constructed fixture, still no claim/live", () => {
  const r = evaluatePromotion(passingPromotion());
  assert.equal(r.verdict, "promotion_bar_met");
  assert.deepEqual(r.reasons, []);
  assert.equal(r.claimAllowed, false);
  assert.equal(r.liveTradingAllowed, false);
  near(r.alphaAdjusted!, 0.05 / 877, 1e-15);
  assert.equal(r.eProcess!.firstCrossingN, 433);
  near(r.eProcess!.meanR!, 0.2);
  assert.match(r.note, /not an edge claim/);
});

test("promote: prefix at first crossing already passes significance (anytime)", () => {
  const prefix = passingOutcomes.slice(0, 433);
  const r = evaluatePromotion(
    passingPromotion({ outcomesR: prefix, eligibleN: 433 }),
  );
  assert.equal(r.verdict, "promotion_bar_met");
  assert.equal(r.eProcess!.firstCrossingN, 433);
  // One outcome earlier it had not crossed: the rule is a stopping
  // rule, not a fixed-n test dressed up as sequential.
  const before = passingOutcomes.slice(0, 432);
  const rBefore = evaluatePromotion(
    passingPromotion({ outcomesR: before, eligibleN: 432 }),
  );
  assert.equal(rBefore.verdict, "keep_champion");
  assert.deepEqual(rBefore.reasons, ["anytime_valid_significance"]);
});

test("promote fails closed: ephemeral registry, unverified costs, overlap", () => {
  const ephemeral = evaluatePromotion(passingPromotion({ registryPersistence: "ephemeral" }));
  assert.equal(ephemeral.verdict, "keep_champion");
  assert.deepEqual(ephemeral.reasons, ["registry_durable"]);

  const unverified = evaluatePromotion(
    passingPromotion({
      costBasis: { ...passingPromotion().costBasis, scheduleVerified: false },
    }),
  );
  assert.deepEqual(unverified.reasons, ["cost_basis"]);

  const overlapping = evaluatePromotion(passingPromotion({ nonOverlappingOutcomes: false }));
  assert.deepEqual(overlapping.reasons, ["outcome_stream_declared"]);
});

test("promote fails closed: bound, materiality, floor, attrition, config", () => {
  const outOfBound = evaluatePromotion(
    passingPromotion({
      outcomesR: [...passingOutcomes.slice(0, 499), 3.5],
    }),
  );
  assert.ok(outOfBound.reasons.includes("outcomes_within_bound"));
  assert.equal(outOfBound.eProcess, null);

  // Constant +0.04R: below the 0.05R materiality floor however
  // significant a huge n might make it.
  const trivial = evaluatePromotion(
    passingPromotion({
      outcomesR: Array.from({ length: 500 }, () => 0.04),
    }),
  );
  assert.ok(trivial.reasons.includes("materiality_mean_r"));

  const tooFew = evaluatePromotion(
    passingPromotion({ outcomesR: passingOutcomes.slice(0, 49), eligibleN: 49 }),
  );
  assert.ok(tooFew.reasons.includes("descriptive_floor_n"));

  const lost = evaluatePromotion(
    passingPromotion({ eligibleN: 501, lostN: 1 }),
  );
  assert.deepEqual(lost.reasons, ["attrition_accounted"]);

  // Trial registered without the promote pre-registration fields.
  const bareRegistry = registerTrial(
    [],
    trialInput({
      config: {
        hypothesis: "h",
        cohort_definition: "c",
        r_definition: "r",
      },
    }),
  ).registry;
  const bare = evaluatePromotion(passingPromotion({ registry: bareRegistry }));
  assert.ok(bare.reasons.includes("promote_rule_preregistered"));
  assert.equal(bare.verdict, "keep_champion");

  const wrongChampion = evaluatePromotion(
    passingPromotion({ championId: "someone-else" }),
  );
  assert.ok(wrongChampion.reasons.includes("promote_rule_preregistered"));
});

test("promote charges multiplicity for every trial in the family", () => {
  const first = registerTrial([], trialInput());
  const second = registerTrial(
    first.registry,
    trialInput({
      trialId: "trial-2",
      config: config({ strategy: "gates-v4-challenger" }),
      dataWindow: { start: "2028-01-01", end: "2028-12-31" },
      registeredAt: "2026-12-15T00:00:00.000Z",
    }),
  );
  const r = evaluatePromotion(passingPromotion({ registry: second.registry }));
  assert.equal(r.multiplicity!.trialCount, 2);
  assert.equal(r.multiplicity!.tests, 877 * 2);
  near(r.alphaAdjusted!, 0.05 / (877 * 2), 1e-15);
});

test("promote never throws on malformed input; champion stays", () => {
  for (const bad of [null, undefined, 42, {}, { registry: "nope" }]) {
    const r = evaluatePromotion(bad as PromotionInput);
    assert.equal(r.verdict, "keep_champion");
    assert.equal(r.claimAllowed, false);
    assert.ok(r.reasons.length > 0);
  }
});

// --- persisted trial registry -------------------------------------------------

test("registry log: append, encode/decode round-trip, chain hashes", () => {
  const empty = emptyTrialRegistryLog();
  assert.equal(empty.headHash, TRIAL_REGISTRY_GENESIS_HASH);
  const one = appendTrialToLog(empty, trialInput());
  assert.equal(empty.count, 0); // input not mutated
  assert.equal(one.log.count, 1);
  assert.equal(one.log.entries[0].seq, 0);
  assert.equal(one.log.entries[0].prevHash, TRIAL_REGISTRY_GENESIS_HASH);
  assert.equal(one.log.headHash, one.log.entries[0].entryHash);
  assert.match(one.log.headHash, /^sha256:[0-9a-f]{64}$/);

  const two = appendTrialToLog(
    one.log,
    trialInput({
      trialId: "trial-2",
      familyId: "exp-2",
      registeredAt: "2026-12-15T00:00:00.000Z",
    }),
  );
  assert.equal(two.log.entries[1].prevHash, one.log.headHash);

  const decoded = decodeTrialRegistryLog(encodeTrialRegistryLog(two.log));
  assert.equal(decoded.registry.length, 2);
  assert.equal(decoded.log.headHash, two.log.headHash);
  assert.deepEqual(
    decoded.registry.map((r) => r.trialId),
    ["trial-1", "trial-2"],
  );
});

test("registry log: dropped, edited, reordered or truncated entries fail", () => {
  const one = appendTrialToLog(emptyTrialRegistryLog(), trialInput());
  const two = appendTrialToLog(
    one.log,
    trialInput({
      trialId: "trial-2",
      familyId: "exp-2",
      registeredAt: "2026-12-15T00:00:00.000Z",
    }),
  );
  const clone = () => JSON.parse(encodeTrialRegistryLog(two.log));

  const dropped = clone();
  dropped.entries = dropped.entries.slice(1);
  dropped.count = 1;
  assert.throws(() => verifyTrialRegistryLog(dropped), /seq|chain|headHash/);

  const edited = clone();
  edited.entries[0].record.universeSize = 900;
  assert.throws(() => verifyTrialRegistryLog(edited), /entryHash mismatch/);

  const reordered = clone();
  reordered.entries = [reordered.entries[1], reordered.entries[0]];
  assert.throws(() => verifyTrialRegistryLog(reordered), /seq|chain/);

  const truncated = clone();
  truncated.entries = truncated.entries.slice(0, 1);
  truncated.count = 1; // headHash still points at entry 2
  assert.throws(() => verifyTrialRegistryLog(truncated), /headHash/);

  const extraKey = clone();
  extraKey.surprise = true;
  assert.throws(() => verifyTrialRegistryLog(extraKey), /exactly the keys/);

  const wrongVersion = clone();
  wrongVersion.version = 2;
  assert.throws(() => verifyTrialRegistryLog(wrongVersion), /unsupported registry version/);

  assert.throws(() => decodeTrialRegistryLog("not json"), /not valid JSON/);
  assert.throws(() => decodeTrialRegistryLog(""), /1\.\./);
});

test("memory store: append is idempotent, conflicting id throws, honest health", async () => {
  const store = createMemoryTrialRegistryStore();
  assert.equal(store.health().durable, false);
  assert.match(store.health().note, /cannot support promotion/);

  const first = await store.append(trialInput());
  assert.equal(first.duplicate, false);
  assert.equal(first.durable, false);
  const retry = await store.append(trialInput());
  assert.equal(retry.duplicate, true);
  assert.equal(retry.registry.length, 1);
  assert.equal(retry.headHash, first.headHash);

  await assert.rejects(
    store.append(trialInput({ universeSize: 900 })),
    /already registered with different content/,
  );
  const loaded = await store.load();
  assert.equal(loaded.registry.length, 1);
  assert.equal(loaded.headHash, first.headHash);
});

/** Fake Upstash REST backend: one string key, GET + CAS EVAL. */
function fakeRedis(initial: string | null = null) {
  const state = { value: initial, evalCalls: 0, failNextEvalAfterApply: false };
  const fetchFn = (async (_url: string, init: { body: string }) => {
    const args = JSON.parse(init.body) as (string | number)[];
    let result: unknown;
    if (args[0] === "GET") {
      result = state.value;
    } else if (args[0] === "EVAL") {
      state.evalCalls += 1;
      assert.equal(args[1], TRIAL_REGISTRY_CAS_LUA);
      const expected = args[4] as string;
      const next = args[5] as string;
      if ((state.value ?? "") !== expected) {
        result = 0;
      } else {
        state.value = next;
        result = 1;
        if (state.failNextEvalAfterApply) {
          state.failNextEvalAfterApply = false;
          throw new Error("simulated timeout after apply");
        }
      }
    } else {
      throw new Error(`unexpected command ${String(args[0])}`);
    }
    return { ok: true, status: 200, json: async () => ({ result }) };
  }) as unknown as typeof fetch;
  return { state, fetchFn };
}

test("redis store: durable append, idempotent retry, CAS conflict loses no trial", async () => {
  const { state, fetchFn } = fakeRedis();
  const a = createRedisTrialRegistryStore("https://example.invalid", "test-token", fetchFn);
  const b = createRedisTrialRegistryStore("https://example.invalid", "test-token", fetchFn);
  assert.equal(a.health().durable, true);

  // Concurrent appends from the same empty head: one CAS wins, the
  // other conflicts, reloads and retries — both trials survive.
  const [ra, rb] = await Promise.all([
    a.append(trialInput()),
    b.append(
      trialInput({
        trialId: "trial-2",
        familyId: "exp-2",
        registeredAt: "2026-12-15T00:00:00.000Z",
      }),
    ),
  ]);
  assert.equal(ra.duplicate, false);
  assert.equal(rb.duplicate, false);
  const loaded = await a.load();
  assert.equal(loaded.durable, true);
  assert.deepEqual(
    loaded.registry.map((r) => r.trialId).sort(),
    ["trial-1", "trial-2"],
  );
  assert.ok(state.evalCalls >= 3, `expected a CAS retry, evalCalls=${state.evalCalls}`);

  const retry = await a.append(trialInput());
  assert.equal(retry.duplicate, true);
  assert.equal(retry.registry.length, 2);
});

test("redis store: ambiguous CAS failure reconciles by trial id", async () => {
  const { state, fetchFn } = fakeRedis();
  const store = createRedisTrialRegistryStore("https://example.invalid", "test-token", fetchFn);
  state.failNextEvalAfterApply = true;
  const r = await store.append(trialInput());
  assert.equal(r.duplicate, true); // landed server-side, reconciled
  assert.equal(r.registry.length, 1);
  assert.equal((await store.load()).registry.length, 1);
});

test("redis store: corrupt durable value fails closed and is never overwritten", async () => {
  const { state, fetchFn } = fakeRedis("{\"schema\":\"ztt-trial-registry\",\"version\":1}");
  const store = createRedisTrialRegistryStore("https://example.invalid", "test-token", fetchFn);
  await assert.rejects(store.load(), /exactly the keys/);
  await assert.rejects(store.append(trialInput()), /exactly the keys/);
  assert.equal(state.value, "{\"schema\":\"ztt-trial-registry\",\"version\":1}");
});

test("store selection: env pairs decide durability, half-pair is surfaced", () => {
  const none = createTrialRegistryStore({});
  assert.equal(none.health().mode, "ephemeral");
  assert.equal(none.health().configError, null);

  const half = createTrialRegistryStore({ UPSTASH_REDIS_REST_URL: "https://example.invalid" });
  assert.equal(half.health().mode, "ephemeral");
  assert.match(half.health().configError!, /only one of/);

  const { fetchFn } = fakeRedis();
  const durable = createTrialRegistryStore(
    {
      UPSTASH_REDIS_REST_URL: "https://example.invalid",
      UPSTASH_REDIS_REST_TOKEN: "test-token",
    },
    fetchFn,
  );
  assert.equal(durable.health().mode, "durable");
});

// --- paired ablation ------------------------------------------------------------

test("ablation: paired diff scores vetoes on the same denominator", () => {
  // 400 deterministic passers. gates_only trades every time:
  // even rows lose 0.8R, odd rows win 0.2R (mean -0.3R).
  // full (gates+LLM) vetoes everything: contribution 0R always.
  // Paired diff full-gates_only alternates +0.8 / -0.2, mean +0.3R:
  // the veto avoided losses and blocked winners, net +0.3R/decision.
  const rows: AblationRow[] = Array.from({ length: 400 }, (_, i) => ({
    id: `d-${i}`,
    arms: {
      gates_only: { contributionR: i % 2 ? 0.2 : -0.8, tookPosition: true },
      full: { contributionR: 0, tookPosition: false },
    },
  }));
  const r = evaluateAblation({
    rows,
    armIds: ["gates_only", "full"],
    comparisons: [{ id: "full-vs-gates", treatmentArmId: "full", controlArmId: "gates_only" }],
    boundR: 3,
    cohortId: "all-deterministic-passers-single-cohort",
  });
  assert.equal(r.claimAllowed, false);
  const gates = r.arms.find((a) => a.armId === "gates_only")!;
  const full = r.arms.find((a) => a.armId === "full")!;
  near(gates.meanContributionR!, -0.3);
  assert.equal(gates.nTookPosition, 400);
  assert.equal(full.meanContributionR, 0);
  assert.equal(full.meanWhenTradedR, null);
  const c = r.comparisons[0];
  assert.equal(c.pairedN, 400);
  assert.equal(c.excludedUnresolvedN, 0);
  near(c.meanDiffR!, 0.3);
  assert.equal(c.wins, 200);
  assert.equal(c.losses, 200);
  assert.equal(c.ties, 0);
  assert.equal(c.alphaAdjusted, 0.05);
  assert.equal(c.rejectsNull, true);
  assert.equal(c.descriptiveOnly, false);
  assert.match(r.estimand, /same denominator/);
});

test("ablation: unresolved rows are excluded and counted, never imputed", () => {
  const rows: AblationRow[] = Array.from({ length: 60 }, (_, i) => ({
    id: `d-${i}`,
    arms: {
      gates_only: { contributionR: -0.5, tookPosition: true },
      full:
        i < 10
          ? { contributionR: null, tookPosition: false }
          : { contributionR: 0, tookPosition: false },
    },
  }));
  const r = evaluateAblation({
    rows,
    armIds: ["gates_only", "full"],
    comparisons: [{ id: "full-vs-gates", treatmentArmId: "full", controlArmId: "gates_only" }],
    boundR: 3,
    externalTests: 877,
    cohortId: "all-deterministic-passers-single-cohort",
  });
  const c = r.comparisons[0];
  assert.equal(c.pairedN, 50);
  assert.equal(c.excludedUnresolvedN, 10);
  near(c.meanDiffR!, 0.5);
  near(c.alphaAdjusted, 0.05 / 877, 1e-15);
  const full = r.arms.find((a) => a.armId === "full")!;
  assert.equal(full.nResolved, 50);
  assert.equal(full.nUnresolved, 10);
});

test("ablation: multiplicity splits alpha across comparisons", () => {
  const rows: AblationRow[] = Array.from({ length: 10 }, (_, i) => ({
    id: `d-${i}`,
    arms: {
      gates_only: { contributionR: 0.1, tookPosition: true },
      gates_deepseek: { contributionR: 0, tookPosition: false },
      full: { contributionR: 0, tookPosition: false },
    },
  }));
  const r = evaluateAblation({
    rows,
    armIds: ["gates_only", "gates_deepseek", "full"],
    comparisons: [
      { id: "deepseek-vs-gates", treatmentArmId: "gates_deepseek", controlArmId: "gates_only" },
      { id: "full-vs-gates", treatmentArmId: "full", controlArmId: "gates_only" },
    ],
    boundR: 3,
    cohortId: "all-deterministic-passers-single-cohort",
  });
  for (const c of r.comparisons) {
    near(c.alphaAdjusted, 0.025, 1e-15);
    assert.equal(c.descriptiveOnly, true); // paired n=10 < 50
  }
});

test("ablation fails closed on malformed rows and declarations", () => {
  const base = {
    armIds: ["gates_only", "full"],
    comparisons: [{ id: "c1", treatmentArmId: "full", controlArmId: "gates_only" }],
    boundR: 3,
    cohortId: "cohort-1",
  };
  const row = (over: Partial<AblationRow> = {}): AblationRow => ({
    id: "d-1",
    arms: {
      gates_only: { contributionR: 0.1, tookPosition: true },
      full: { contributionR: 0, tookPosition: false },
    },
    ...over,
  });
  // NO_TRADE arm with non-zero contribution is a data bug.
  assert.throws(
    () =>
      evaluateAblation({
        ...base,
        rows: [row({ arms: {
          gates_only: { contributionR: 0.1, tookPosition: true },
          full: { contributionR: 0.2, tookPosition: false },
        } })],
      }),
    /must be exactly 0/,
  );
  assert.throws(
    () => evaluateAblation({ ...base, rows: [row(), row()] }),
    /duplicate row id/,
  );
  assert.throws(
    () =>
      evaluateAblation({
        ...base,
        rows: [row({ arms: {
          gates_only: { contributionR: 3.5, tookPosition: true },
          full: { contributionR: 0, tookPosition: false },
        } })],
      }),
    /outside ±3R bound/,
  );
  assert.throws(
    () =>
      evaluateAblation({
        ...base,
        rows: [row({ arms: {
          gates_only: { contributionR: 0.1, tookPosition: true },
          full: { contributionR: 0, tookPosition: false },
          surprise: { contributionR: 0, tookPosition: false },
        } })],
      }),
    /undeclared arm/,
  );
  assert.throws(
    () =>
      evaluateAblation({
        ...base,
        comparisons: [{ id: "c1", treatmentArmId: "full", controlArmId: "full" }],
        rows: [row()],
      }),
    /must differ/,
  );
  // Empty cohort: descriptive nulls, no rejection, no crash.
  const empty = evaluateAblation({ ...base, rows: [] });
  assert.equal(empty.comparisons[0].pairedN, 0);
  assert.equal(empty.comparisons[0].eProcess, null);
  assert.equal(empty.comparisons[0].rejectsNull, false);
});
