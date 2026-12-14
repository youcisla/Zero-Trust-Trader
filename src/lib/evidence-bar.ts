// Pre-registered evidence bar + trial registry (QUANT-12/13, DOC-11;
// supports QUANT-09/10/11, AI-09). Methodology only.
//
// Effective model for this task: Muse Spark (owner-approved
// latest-top-model-available; see docs/ztt-2.0/README.md model policy).
//
// WHAT THIS IS: the frozen bar a future edge/calibration claim must
// clear, a pure (immutable, caller-persisted) registry of every trial
// tried, and a fail-closed evaluator. It replaces the legacy n>=50
// rule *for claims*: at sd 1R, alpha 0.05 two-sided, power 0.8, n=50
// detects only ~0.40R; a plausible 0.1R mean needs n=785 independent
// resolved outcomes, and n=2,369 after Bonferroni over the 877-symbol
// universe that was screened to find the cohort (validation.ts power
// helpers; normal approximation, iid — a floor, not a promise).
// n>=50 remains descriptive-only (counts/cohort tables, no claim).
//
// WHAT THIS IS NOT: evidence of an edge, and not wired into the
// ledger, routes, or UI by this slice. The evaluator checks a
// caller-supplied evidence summary against the bar; it cannot verify
// that the summary was computed honestly from point-in-time rows,
// that familyId was not gamed to split multiplicity, or that costs
// were really incurred. It does re-derive every registry record
// (config hash vs canonical config, required config fields,
// registeredAt, eligibility vs window and prior family trials,
// unique trialIds) so an internally inconsistent / forged record
// cannot claim — but a perfectly self-consistent fabrication is
// indistinguishable from a real pre-registration in a pure
// function. Those need durable storage + audit (G3/G4).
// Today: n=0 resolved outcomes and the cost schedule is unverified,
// so every real evaluation is research mode. No live trading.

import {
  bonferroniThreshold,
  detectableMeanEffect,
  minimumSampleSizeForMeanEffect,
  normalCdf,
} from "./validation";

// ---------------------------------------------------------------------------
// Frozen pre-registration. Changing any value is a new version and a
// new trial family — never an edit after seeing outcomes.
// ---------------------------------------------------------------------------

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

export const EVIDENCE_BAR = deepFreeze({
  version: "evidence-bar-v1-2026-12",
  /** Mean net excess (R per resolved outcome) the study is powered
   *  for. R is the per-trade risk unit declared as `r_definition`
   *  in each trial config; the caller converts net excess to R. */
  effectR: 0.1,
  /** Materiality floor: a claim also requires the *observed* mean
   *  to be at least 0.05R (half the powered effect). At a huge n a
   *  trivial mean (e.g. 0.01R) can be Bonferroni-significant yet
   *  economically meaningless after any cost-model error; that is
   *  not an edge claim. Chosen bar, frozen with the rest. */
  minObservedMeanR: 0.05,
  /** Assumed sd of per-outcome R at registration. If the observed sd
   *  is larger, the precision bar in evaluateEvidence raises n. */
  sdR: 1,
  alpha: 0.05,
  power: 0.8,
  sided: "two" as const,
  /** Symbols screened to select the cohort at registration
   *  (/api/universe counts are authoritative and may drift; a trial
   *  records its own universeSize and multiplicity uses the family
   *  maximum, so a growing universe only raises the bar). This is
   *  also a hard floor: registration rejects universeSize < 877,
   *  and multiplicity is floored at 877 even for a hand-crafted
   *  registry record claiming a smaller screened universe, so the
   *  Bonferroni bar can never drop below the 877-symbol screen. */
  universeSizeAtRegistration: 877,
  /** Legacy EXP-1/EXP-2 threshold: descriptive comparison only. */
  descriptiveOnlyMinN: 50,
  primaryHorizonBars: 21,
  /** Recorded/marked, descriptive only — claiming on a secondary
   *  horizon is a new pre-registration (and new multiplicity). */
  secondaryHorizonsBars: [1, 5, 63],
  benchmarkBasisId: "acwi-eur-for-companies-etfs_else-cash",
  costBasisId: "net-excess-after-estimated-round-trip-costs",
  /** Must match src/lib/costs.ts COST_SCHEDULE_VERSION at claim time
   *  and be verified against the broker schedule; the v1 schedule is
   *  labelled unverified, which alone blocks any claim today. */
  costScheduleVersion: "etoro-fr-estimate-2026-12-v1",
  measurementNotionalEur: 1000,
  /** Both the €1,000 measurement notional and the actual paper
   *  amount must be reported (FIN-01 fixed-fee wedge). */
  paperAmountMustBeReported: true,
  selectionRuleId: "all-deterministic-passers-single-cohort",
  /** Attrition bars (QUANT-09/10/11): eligible outcomes past their
   *  horizon must be accounted for exactly; silently lost rows = 0;
   *  unresolved share of eligible <= 10% (chosen bar, not derived). */
  maxUnresolvedShareOfEligible: 0.1,
  maxLostOutcomes: 0,
  calibration: {
    /** Jev +5%/30-day event (EXP-2). Same multiplicity-adjusted n
     *  bar as the edge claim (chosen bar: Brier-skill power is not
     *  derived here, so this is a floor, not a significance test). */
    minResolved: "same-as-edge" as const,
    /** Brier skill vs the cohort base rate must be strictly > 0. */
    minBrierSkillVsBaseRateExclusive: 0,
    /** Calibration-in-the-large: |mean forecast p - event rate|. */
    maxAbsMeanForecastMinusEventRate: 0.05,
  },
  noClaimStates: [
    "research_mode",
    "descriptive_only_below_bar",
    "trial_not_registered",
    "retuned_on_same_data",
    "registered_after_window_start",
  ],
});

/** Derived once from the frozen config via validation.ts helpers. */
export const EVIDENCE_BAR_DERIVED = deepFreeze({
  /** 785: one pre-registered test, no selection. */
  minResolvedNUnadjusted: minimumSampleSizeForMeanEffect(
    EVIDENCE_BAR.effectR,
    EVIDENCE_BAR.sdR,
    { alpha: EVIDENCE_BAR.alpha, power: EVIDENCE_BAR.power, sided: EVIDENCE_BAR.sided, tests: 1 },
  ),
  /** 2,369: Bonferroni over the 877-symbol screened universe. */
  minResolvedNUniverseOnly: minimumSampleSizeForMeanEffect(
    EVIDENCE_BAR.effectR,
    EVIDENCE_BAR.sdR,
    {
      alpha: EVIDENCE_BAR.alpha,
      power: EVIDENCE_BAR.power,
      sided: EVIDENCE_BAR.sided,
      tests: EVIDENCE_BAR.universeSizeAtRegistration,
    },
  ),
  bonferroniAlphaUniverseOnly: bonferroniThreshold(
    EVIDENCE_BAR.alpha,
    EVIDENCE_BAR.universeSizeAtRegistration,
  ),
  /** ~0.396R: what the legacy n=50 could actually detect. */
  detectableEffectRAtLegacyN50: detectableMeanEffect(
    EVIDENCE_BAR.descriptiveOnlyMinN,
    EVIDENCE_BAR.sdR,
    { alpha: EVIDENCE_BAR.alpha, power: EVIDENCE_BAR.power, sided: EVIDENCE_BAR.sided, tests: 1 },
  ),
});

/** Resolved n needed for `tests` Bonferroni tests at sd `sdR`. */
export function requiredResolvedN(tests: number, sdR: number = EVIDENCE_BAR.sdR): number {
  return minimumSampleSizeForMeanEffect(EVIDENCE_BAR.effectR, sdR, {
    alpha: EVIDENCE_BAR.alpha,
    power: EVIDENCE_BAR.power,
    sided: EVIDENCE_BAR.sided,
    tests,
  });
}

// ---------------------------------------------------------------------------
// Trial registry (pure functions; caller persists the returned array).
//
// A trial is one configuration/cohort definition evaluated on one
// data window, in one family. Multiplicity for a family is
//   tests = max(877, max universeSize in family) x trials in family
// because each configuration screened the universe to pick its
// cohort (QUANT-13), and the screen at registration was 877
// symbols — a smaller claimed universe never lowers the bar.
// Every trial counts, including discarded and claim-ineligible
// ones — you cannot un-try a trial. Registry array order is
// registration order; eligibility is re-derived against the
// family trials earlier in the array, never trusted from the
// stored claimEligible flag. Array order must not contradict
// registeredAt: timestamps are non-decreasing within a family,
// so a retune cannot be laundered into eligibility by moving it
// ahead of the trial it retuned (equal timestamps are allowed —
// simultaneous pre-registration). trialId/familyId must be
// canonical (no whitespace), so a padded id cannot split a
// family or duplicate a trial under a variant spelling.
//
// Re-tuning rule: a different config in the same family on an
// overlapping window is *recorded* (so it counts toward
// multiplicity) but claim-ineligible on that data; it needs a fresh
// disjoint out-of-sample window. The same applies to a trial
// registered after its window started, and to reusing an identical
// config on a partially overlapping window (repetition gaming,
// AI-09). Exact duplicates (same trialId, or same family + window +
// config) are rejected outright so they cannot inflate or launder
// the count. Invalid input throws (fail closed, as validation.ts).
// ---------------------------------------------------------------------------

export type TrialRegistrationInput = {
  trialId: string;
  familyId: string;
  /** Strategy/cohort configuration. Must declare non-empty string
   *  fields `hypothesis`, `cohort_definition`, `r_definition`;
   *  everything else is free-form JSON. Hashed canonically. */
  config: Record<string, unknown>;
  /** Inclusive ISO dates (YYYY-MM-DD) of the data/observation
   *  window the trial will be judged on. */
  dataWindow: { start: string; end: string };
  universeSize: number;
  /** ISO timestamp with timezone (e.g. Date#toISOString output);
   *  must precede the window start (UTC) to be eligible. */
  registeredAt: string;
};

export type TrialRecord = {
  trialId: string;
  familyId: string;
  configHash: string;
  canonicalConfig: string;
  dataWindow: { start: string; end: string };
  universeSize: number;
  registeredAt: string;
  claimEligible: boolean;
  ineligibilityReasons: string[];
};

const MAX_REGISTRY_TRIALS = 10_000;
const MAX_CANONICAL_CONFIG_CHARS = 20_000;

function fail(message: string): never {
  throw new RangeError(`evidence-bar: ${message}`);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Canonical JSON: sorted keys, finite numbers only, no functions /
 *  undefined / cycles. Deterministic across key insertion order. */
export function canonicalizeTrialConfig(config: unknown): string {
  const seen = new Set<object>();
  const encode = (v: unknown): string => {
    if (v === null) return "null";
    if (typeof v === "number") {
      if (!Number.isFinite(v)) fail("config numbers must be finite");
      return JSON.stringify(v);
    }
    if (typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
    if (Array.isArray(v)) {
      if (seen.has(v)) fail("config must not contain cycles");
      seen.add(v);
      const out = `[${v.map(encode).join(",")}]`;
      seen.delete(v);
      return out;
    }
    if (isPlainObject(v)) {
      if (seen.has(v)) fail("config must not contain cycles");
      seen.add(v);
      const out = `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${encode(v[k])}`)
        .join(",")}}`;
      seen.delete(v);
      return out;
    }
    return fail(`config values must be JSON data, got ${typeof v}`);
  };
  const canonical = encode(config);
  if (canonical.length > MAX_CANONICAL_CONFIG_CHARS) {
    fail(`canonical config exceeds ${MAX_CANONICAL_CONFIG_CHARS} chars`);
  }
  return canonical;
}

/** FNV-1a 64-bit fingerprint of the canonical config. Identity /
 *  dedupe aid only — NOT cryptographic; exact-duplicate detection
 *  compares the canonical string itself, so a hash collision cannot
 *  create or hide a duplicate. */
function hashCanonicalConfig(canonicalConfig: string): string {
  const bytes = new TextEncoder().encode(canonicalConfig);
  // BigInt() calls, not literals: tsconfig target is ES2017.
  let hash = BigInt("0xcbf29ce484222325");
  for (const b of bytes) {
    hash ^= BigInt(b);
    hash = (hash * BigInt("0x100000001b3")) & BigInt("0xffffffffffffffff");
  }
  return `fnv1a64:${hash.toString(16).padStart(16, "0")}`;
}

export function hashTrialConfig(config: unknown): string {
  return hashCanonicalConfig(canonicalizeTrialConfig(config));
}

const REQUIRED_CONFIG_FIELDS = ["hypothesis", "cohort_definition", "r_definition"] as const;

function assertRequiredConfigFields(config: Record<string, unknown>): void {
  for (const field of REQUIRED_CONFIG_FIELDS) {
    const v = config[field];
    if (typeof v !== "string" || v.trim() === "") {
      fail(`config.${field} must be a non-empty string (pre-registration is incomplete without it)`);
    }
  }
}

function assertId(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value === "" || value.length > 128) {
    fail(`${name} must be a non-empty string of at most 128 chars`);
  }
  // Canonical ids only: any whitespace (leading/trailing trim
  // mismatch or internal) would make e.g. "exp-1 " a distinct
  // family from "exp-1", splitting multiplicity and evading the
  // retune rule, and " trial-1" a distinct trialId.
  if (/\s/.test(value)) {
    fail(`${name} must be canonical with no whitespace, got ${JSON.stringify(value)}`);
  }
}

function parseIsoDate(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail(`${name} must be an ISO date YYYY-MM-DD, got ${String(value)}`);
  }
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    fail(`${name} is not a real calendar date: ${value}`);
  }
  return value;
}

/** Strict ISO timestamp with timezone. Date.parse alone accepts
 *  "Dec 14 2026", date-only strings (timezone-ambiguous) and
 *  overflow dates; none of those may stand as a pre-registration
 *  time. Returns epoch ms. */
function parseRegisteredAt(value: unknown, name: string): number {
  const m =
    typeof value === "string"
      ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.exec(
          value,
        )
      : null;
  if (!m) fail(`${name} must be an ISO timestamp with timezone, got ${String(value)}`);
  parseIsoDate(m[1], `${name} date`);
  const [, , hh, mm, ss, zone] = m;
  if (
    Number(hh) > 23 ||
    Number(mm) > 59 ||
    (ss !== undefined && Number(ss) > 59) ||
    (zone !== "Z" && (Number(zone.slice(1, 3)) > 14 || Number(zone.slice(4, 6)) > 59))
  ) {
    fail(`${name} is not a real time of day: ${String(value)}`);
  }
  const ms = Date.parse(value as string);
  if (Number.isNaN(ms)) fail(`${name} must be an ISO timestamp with timezone`);
  return ms;
}

const INELIGIBILITY_REASONS = new Set([
  "registered_after_window_start",
  "config_reused_on_overlapping_window",
  "retuned_on_same_data",
]);

/** Full single-record validation: nothing stored is trusted.
 *  canonicalConfig must parse, be exactly the canonical form of
 *  its parsed config (sorted keys, canonical numbers), carry the
 *  required pre-registration fields, and hash to configHash.
 *  universeSize below the 877 floor is not rejected here — count-
 *  Multiplicity floors it, so a hand-crafted small universe is
 *  corrected upward rather than trusted; registerTrial rejects
 *  it at input. Eligibility vs other trials is assertRegistry. */
function assertTrialRecord(v: unknown): asserts v is TrialRecord {
  if (!isPlainObject(v)) fail("registry entries must be trial records");
  assertId(v.trialId, "registry trialId");
  assertId(v.familyId, "registry familyId");
  if (typeof v.canonicalConfig !== "string" || typeof v.configHash !== "string") {
    fail("registry entry is missing its config hash/canonical form");
  }
  if (v.canonicalConfig.length > MAX_CANONICAL_CONFIG_CHARS) {
    fail(`registry canonical config exceeds ${MAX_CANONICAL_CONFIG_CHARS} chars`);
  }
  let parsedConfig: unknown;
  try {
    parsedConfig = JSON.parse(v.canonicalConfig);
  } catch {
    fail("registry canonicalConfig is not valid JSON");
  }
  if (!isPlainObject(parsedConfig) || Object.keys(parsedConfig).length === 0) {
    fail("registry canonicalConfig must be a non-empty config object");
  }
  if (canonicalizeTrialConfig(parsedConfig) !== v.canonicalConfig) {
    fail("registry canonicalConfig is not the canonical form of its config");
  }
  assertRequiredConfigFields(parsedConfig);
  if (hashCanonicalConfig(v.canonicalConfig) !== v.configHash) {
    fail("registry configHash does not match canonicalConfig");
  }
  if (!isPlainObject(v.dataWindow)) fail("registry entry is missing its data window");
  const start = parseIsoDate(v.dataWindow.start, "registry window start");
  const end = parseIsoDate(v.dataWindow.end, "registry window end");
  if (start > end) fail("registry window start must be on or before window end");
  if (
    !Number.isInteger(v.universeSize) ||
    (v.universeSize as number) < 1 ||
    (v.universeSize as number) > 1_000_000
  ) {
    fail("registry entry universeSize must be an integer in [1, 1000000]");
  }
  parseRegisteredAt(v.registeredAt, "registry registeredAt");
  if (typeof v.claimEligible !== "boolean" || !Array.isArray(v.ineligibilityReasons)) {
    fail("registry entry is missing claim eligibility");
  }
  const reasons = v.ineligibilityReasons as unknown[];
  if (
    reasons.some((r) => typeof r !== "string" || !INELIGIBILITY_REASONS.has(r)) ||
    new Set(reasons).size !== reasons.length
  ) {
    fail("registry ineligibilityReasons must be unique known reason codes");
  }
  if (v.claimEligible !== (reasons.length === 0)) {
    fail("registry claimEligible is inconsistent with ineligibilityReasons");
  }
}

const windowsOverlap = (
  a: { start: string; end: string },
  b: { start: string; end: string },
) => a.start <= b.end && b.start <= a.end;

/** Re-derive ineligibility from first principles: registration
 *  time vs window start, and config identity vs earlier family
 *  trials on overlapping windows. Exact duplicates throw — they
 *  were never registrable, so their presence means a forged or
 *  corrupted registry. */
function deriveIneligibilityReasons(
  priorFamily: readonly TrialRecord[],
  canonicalConfig: string,
  window: { start: string; end: string },
  registeredMs: number,
): string[] {
  const reasons: string[] = [];
  if (registeredMs >= Date.parse(`${window.start}T00:00:00.000Z`)) {
    reasons.push("registered_after_window_start");
  }
  for (const prior of priorFamily) {
    if (
      prior.canonicalConfig === canonicalConfig &&
      prior.dataWindow.start === window.start &&
      prior.dataWindow.end === window.end
    ) {
      fail("duplicate_trial: identical config already registered for this family and window");
    }
    if (!windowsOverlap(prior.dataWindow, window)) continue;
    const reason =
      prior.canonicalConfig === canonicalConfig
        ? "config_reused_on_overlapping_window"
        : "retuned_on_same_data";
    if (!reasons.includes(reason)) reasons.push(reason);
  }
  return reasons;
}

/** Validate a whole registry: every record fully (above), unique
 *  trialIds across all families, registeredAt non-decreasing
 *  within each family (array order must not contradict the
 *  timestamps — otherwise reordering a retune ahead of the
 *  original, with eligibility flags swapped to match, would make
 *  the retune claim-eligible), and each record's stored
 *  eligibility exactly matching the re-derived reasons against
 *  the family trials earlier in the array. A forged
 *  claimEligible:true on a late/retuned/reused trial fails here. */
function assertRegistry(registry: unknown): asserts registry is TrialRecord[] {
  if (!Array.isArray(registry) || registry.length > MAX_REGISTRY_TRIALS) {
    fail(`registry must be an array of at most ${MAX_REGISTRY_TRIALS} trials`);
  }
  for (const r of registry) assertTrialRecord(r);
  const records = registry as TrialRecord[];
  if (new Set(records.map((r) => r.trialId)).size !== records.length) {
    fail("duplicate_trial_id: trialIds must be unique across the registry");
  }
  const priorByFamily = new Map<string, TrialRecord[]>();
  const lastRegisteredMsByFamily = new Map<string, number>();
  for (const record of records) {
    const priorFamily = priorByFamily.get(record.familyId) ?? [];
    const registeredMs = parseRegisteredAt(record.registeredAt, "registry registeredAt");
    const lastRegisteredMs = lastRegisteredMsByFamily.get(record.familyId);
    if (lastRegisteredMs !== undefined && registeredMs < lastRegisteredMs) {
      fail(
        `registry_order: trial ${record.trialId} registeredAt ${record.registeredAt} is earlier ` +
          `than a prior ${record.familyId} trial; registeredAt must be non-decreasing within ` +
          `a family (registry order must not contradict registeredAt)`,
      );
    }
    lastRegisteredMsByFamily.set(record.familyId, registeredMs);
    const expected = deriveIneligibilityReasons(
      priorFamily,
      record.canonicalConfig,
      record.dataWindow,
      registeredMs,
    );
    const stored = [...record.ineligibilityReasons].sort();
    if (JSON.stringify(stored) !== JSON.stringify([...expected].sort())) {
      fail(
        `registry trial ${record.trialId} eligibility is inconsistent: stored ` +
          `[${record.ineligibilityReasons.join(", ")}], re-derived [${expected.join(", ")}]`,
      );
    }
    priorFamily.push(record);
    priorByFamily.set(record.familyId, priorFamily);
  }
}

export function registerTrial(
  registry: readonly TrialRecord[],
  input: TrialRegistrationInput,
): { registry: TrialRecord[]; record: TrialRecord } {
  if (!Array.isArray(registry) || registry.length >= MAX_REGISTRY_TRIALS) {
    fail(`registry must be an array of fewer than ${MAX_REGISTRY_TRIALS} trials`);
  }
  // The prior registry must itself re-derive cleanly; appending to
  // a forged/corrupted registry would launder it.
  assertRegistry(registry);
  if (!isPlainObject(input)) fail("trial input must be an object");
  assertId(input.trialId, "trialId");
  assertId(input.familyId, "familyId");
  if (!isPlainObject(input.config) || Object.keys(input.config).length === 0) {
    fail("config must be a non-empty object");
  }
  assertRequiredConfigFields(input.config);
  if (!isPlainObject(input.dataWindow)) fail("dataWindow must be {start, end}");
  const start = parseIsoDate(input.dataWindow.start, "dataWindow.start");
  const end = parseIsoDate(input.dataWindow.end, "dataWindow.end");
  if (start > end) fail("dataWindow.start must be on or before dataWindow.end");
  if (
    !Number.isInteger(input.universeSize) ||
    input.universeSize < EVIDENCE_BAR.universeSizeAtRegistration ||
    input.universeSize > 1_000_000
  ) {
    fail(
      `universeSize must be an integer in [${EVIDENCE_BAR.universeSizeAtRegistration}, 1000000] ` +
        `(the ${EVIDENCE_BAR.universeSizeAtRegistration}-symbol screen at registration is the floor)`,
    );
  }
  const registeredMs = parseRegisteredAt(input.registeredAt, "registeredAt");

  const canonicalConfig = canonicalizeTrialConfig(input.config);
  const window = { start, end };

  if (registry.some((r) => r.trialId === input.trialId)) {
    fail(`duplicate_trial_id: ${input.trialId} is already registered`);
  }
  const family = registry.filter((r) => r.familyId === input.familyId);
  // Appending must preserve the registry-order invariant
  // (assertRegistry): a family trial cannot be backdated before
  // the family's latest registeredAt. The prior registry already
  // re-derived cleanly above, so its last family trial is latest.
  const lastFamilyTrial = family[family.length - 1];
  if (
    lastFamilyTrial &&
    registeredMs < parseRegisteredAt(lastFamilyTrial.registeredAt, "registry registeredAt")
  ) {
    fail(
      `registry_order: trial ${input.trialId} registeredAt ${input.registeredAt} is earlier ` +
        `than prior ${input.familyId} trial ${lastFamilyTrial.trialId} ` +
        `(${lastFamilyTrial.registeredAt}); registeredAt must be non-decreasing within a family`,
    );
  }
  // Throws duplicate_trial on an exact family+window+config repeat;
  // a changed config on overlapping data is recorded for
  // multiplicity but claim-ineligible on that window.
  const ineligibilityReasons = deriveIneligibilityReasons(
    family,
    canonicalConfig,
    window,
    registeredMs,
  );

  const record: TrialRecord = {
    trialId: input.trialId,
    familyId: input.familyId,
    configHash: hashTrialConfig(input.config),
    canonicalConfig,
    dataWindow: window,
    universeSize: input.universeSize,
    registeredAt: input.registeredAt,
    claimEligible: ineligibilityReasons.length === 0,
    ineligibilityReasons,
  };
  return { registry: [...registry, record], record };
}

export type Multiplicity = {
  familyId: string;
  trialCount: number;
  /** Family maximum universeSize, floored at the 877-symbol
   *  screen at registration — never below it. */
  universeSize: number;
  /** Bonferroni test count: floored universe screened x trials. */
  tests: number;
  bonferroniAlpha: number;
  requiredResolvedN: number;
};

function multiplicityFor(familyId: string, family: readonly TrialRecord[]): Multiplicity {
  const universeSize = Math.max(
    EVIDENCE_BAR.universeSizeAtRegistration,
    ...family.map((r) => r.universeSize),
  );
  const tests = universeSize * family.length;
  return {
    familyId,
    trialCount: family.length,
    universeSize,
    tests,
    bonferroniAlpha: bonferroniThreshold(EVIDENCE_BAR.alpha, tests),
    requiredResolvedN: requiredResolvedN(tests),
  };
}

export function countMultiplicity(
  registry: readonly TrialRecord[],
  familyId: string,
): Multiplicity {
  assertRegistry(registry);
  assertId(familyId, "familyId");
  const family = registry.filter((r) => r.familyId === familyId);
  if (family.length === 0) fail(`no trials registered for family ${familyId}`);
  return multiplicityFor(familyId, family);
}

// ---------------------------------------------------------------------------
// Evaluation. Never throws on a malformed evidence summary: invalid
// input is a failed bar with a reason, state stays research mode.
// ---------------------------------------------------------------------------

export type EvidenceEvaluationInput = {
  registry: readonly TrialRecord[];
  trialId: string;
  evidenceBarVersion: string;
  /** Resolved primary-horizon outcomes in the cohort. */
  resolvedN: number;
  /** True if holding periods overlap (e.g. daily sampling of 21-bar
   *  outcomes); then effectiveN (independence-adjusted) is required
   *  and the smaller of the two is what counts. */
  overlappingOutcomes: boolean;
  effectiveN?: number | null;
  /** Outcomes eligible past their horizon: must equal
   *  resolvedN + unresolvedN + lostN exactly. */
  eligibleN: number;
  unresolvedN: number;
  /** Eligible outcomes silently missing (marking/ledger loss). */
  lostN: number;
  horizonBars: number;
  observedMeanR: number;
  observedSdR: number;
  benchmarkBasisId: string;
  costBasis: {
    basisId: string;
    scheduleVersion: string;
    scheduleVerified: boolean;
    measurementNotionalEur: number;
    paperAmountReported: boolean;
  };
  cohort: { cohortCount: number; selectionRuleId: string };
  calibration: {
    nResolved: number;
    brierSkillVsBaseRate: number;
    meanForecastP: number;
    eventRate: number;
  } | null;
};

export type EvidenceCheck = {
  id: string;
  group: "registration" | "edge" | "calibration";
  passed: boolean;
  detail: string;
};

export type EvidenceEvaluation = {
  state: "claim_allowed" | "research_mode";
  /** Combined claim: every bar, edge and calibration, met. */
  claimAllowed: boolean;
  /** Component bars only — a standalone claim still needs its own
   *  pre-registration wording; combined is the default claim. */
  edgeBarsMet: boolean;
  calibrationBarsMet: boolean;
  descriptiveOnly: boolean;
  /** Failed check ids, in fixed bar order. */
  reasons: string[];
  checks: EvidenceCheck[];
  multiplicity: Multiplicity | null;
  requiredResolvedN: number | null;
  effectiveNUsed: number;
  pValueTwoSided: number | null;
  detectableEffectR: number | null;
};

const isIntAtLeast = (v: unknown, min: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min;
const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

export function evaluateEvidence(input: EvidenceEvaluationInput): EvidenceEvaluation {
  const checks: EvidenceCheck[] = [];
  const add = (id: string, group: EvidenceCheck["group"], passed: boolean, detail: string) =>
    checks.push({ id, group, passed, detail });
  const raw = (isPlainObject(input) ? input : {}) as Record<string, unknown>;

  // Registration / multiplicity. Every record is fully re-derived
  // (assertRegistry): config hash vs canonical config, required
  // config fields, registeredAt, eligibility vs window and prior
  // family trials, unique trialIds. Any inconsistency — a forged
  // claimEligible, a doctored hash, a duplicate id — invalidates
  // the registry and no claim can come from it.
  let trial: TrialRecord | null = null;
  let multiplicity: Multiplicity | null = null;
  let registryError: string | null = null;
  try {
    assertRegistry(raw.registry);
    assertId(raw.trialId, "trialId");
    const registry = raw.registry as TrialRecord[];
    trial = registry.find((r) => r.trialId === raw.trialId) ?? null;
    if (trial) {
      multiplicity = multiplicityFor(
        trial.familyId,
        registry.filter((r) => r.familyId === trial!.familyId),
      );
    }
  } catch (e) {
    trial = null;
    multiplicity = null;
    registryError = e instanceof Error ? e.message : String(e);
  }
  add(
    "registry_records_valid",
    "registration",
    registryError === null,
    registryError === null
      ? "every trial record re-derived: hash, config fields, registeredAt (non-decreasing within family), eligibility, unique canonical trialIds"
      : `registry invalid: ${registryError}`,
  );
  add(
    "trial_registered",
    "registration",
    trial !== null,
    trial ? `trial ${trial.trialId} in family ${trial.familyId}` : "trial_not_registered",
  );
  add(
    "evidence_bar_version",
    "registration",
    raw.evidenceBarVersion === EVIDENCE_BAR.version,
    `expected ${EVIDENCE_BAR.version}, got ${String(raw.evidenceBarVersion)}`,
  );
  add(
    "trial_claim_eligible",
    "registration",
    trial !== null && trial.claimEligible,
    trial
      ? trial.claimEligible
        ? "pre-registered before its window, no re-tuning on overlapping data"
        : trial.ineligibilityReasons.join(", ")
      : "trial_not_registered",
  );

  // Sample size / overlap / precision.
  const resolvedOk = isIntAtLeast(raw.resolvedN, 0);
  const resolvedN = resolvedOk ? (raw.resolvedN as number) : 0;
  const overlapping = raw.overlappingOutcomes === true;
  const effectiveOk =
    !overlapping ||
    (isFiniteNumber(raw.effectiveN) &&
      (raw.effectiveN as number) > 0 &&
      (raw.effectiveN as number) <= resolvedN);
  const effectiveNUsed = !resolvedOk
    ? 0
    : overlapping
      ? effectiveOk
        ? Math.floor(Math.min(resolvedN, raw.effectiveN as number))
        : 0
      : resolvedN;
  add(
    "overlap_accounted",
    "edge",
    typeof raw.overlappingOutcomes === "boolean" && effectiveOk,
    overlapping
      ? effectiveOk
        ? `overlapping outcomes; effective n=${effectiveNUsed}`
        : "overlapping outcomes without a valid effectiveN in (0, resolvedN]"
      : "non-overlapping outcomes declared",
  );
  const required = multiplicity?.requiredResolvedN ?? null;
  add(
    "resolved_n_bar",
    "edge",
    required !== null && effectiveNUsed >= required,
    required === null
      ? "multiplicity unknown (no registered trial), so no n can clear the bar"
      : `effective resolved n=${effectiveNUsed}, required ${required} ` +
          `(${multiplicity!.tests} Bonferroni tests = ${multiplicity!.universeSize} universe x ` +
          `${multiplicity!.trialCount} trial(s); legacy n=${EVIDENCE_BAR.descriptiveOnlyMinN} is descriptive only)`,
  );
  const sdOk = isFiniteNumber(raw.observedSdR) && (raw.observedSdR as number) > 0;
  const precisionRequired =
    multiplicity !== null && sdOk
      ? Math.max(required!, requiredResolvedN(multiplicity.tests, raw.observedSdR as number))
      : null;
  add(
    "precision_at_observed_sd",
    "edge",
    precisionRequired !== null && effectiveNUsed >= precisionRequired,
    precisionRequired === null
      ? "observed sd missing/invalid or multiplicity unknown"
      : `at observed sd=${String(raw.observedSdR)}R, required n=${precisionRequired}`,
  );

  // Horizon, benchmark, costs, cohort, attrition.
  add(
    "primary_horizon",
    "edge",
    raw.horizonBars === EVIDENCE_BAR.primaryHorizonBars,
    `expected ${EVIDENCE_BAR.primaryHorizonBars} bars, got ${String(raw.horizonBars)} ` +
      "(secondary horizons are descriptive only)",
  );
  add(
    "benchmark_basis",
    "edge",
    raw.benchmarkBasisId === EVIDENCE_BAR.benchmarkBasisId,
    `expected ${EVIDENCE_BAR.benchmarkBasisId}, got ${String(raw.benchmarkBasisId)}`,
  );
  const cost = isPlainObject(raw.costBasis) ? raw.costBasis : {};
  add(
    "cost_basis",
    "edge",
    cost.basisId === EVIDENCE_BAR.costBasisId &&
      cost.scheduleVersion === EVIDENCE_BAR.costScheduleVersion &&
      cost.scheduleVerified === true &&
      cost.measurementNotionalEur === EVIDENCE_BAR.measurementNotionalEur &&
      cost.paperAmountReported === true,
    "net of estimated round-trip costs, verified schedule " +
      `${EVIDENCE_BAR.costScheduleVersion}, €${EVIDENCE_BAR.measurementNotionalEur} measurement ` +
      "notional and actual paper amount both reported; got " +
      `basis=${String(cost.basisId)} schedule=${String(cost.scheduleVersion)} ` +
      `verified=${String(cost.scheduleVerified)} notional=${String(cost.measurementNotionalEur)} ` +
      `paperAmountReported=${String(cost.paperAmountReported)}`,
  );
  const cohort = isPlainObject(raw.cohort) ? raw.cohort : {};
  add(
    "single_cohort_selection",
    "edge",
    cohort.cohortCount === 1 && cohort.selectionRuleId === EVIDENCE_BAR.selectionRuleId,
    `expected one cohort, rule ${EVIDENCE_BAR.selectionRuleId}; got count=` +
      `${String(cohort.cohortCount)} rule=${String(cohort.selectionRuleId)} ` +
      "(repetition/self-selection across cohorts is not a claim sample)",
  );
  const eligibleOk = isIntAtLeast(raw.eligibleN, 0);
  const unresolvedOk = isIntAtLeast(raw.unresolvedN, 0);
  const lostOk = isIntAtLeast(raw.lostN, 0);
  const accountingOk =
    resolvedOk &&
    eligibleOk &&
    unresolvedOk &&
    lostOk &&
    (raw.eligibleN as number) ===
      resolvedN + (raw.unresolvedN as number) + (raw.lostN as number);
  const unresolvedShare =
    accountingOk && (raw.eligibleN as number) > 0
      ? (raw.unresolvedN as number) / (raw.eligibleN as number)
      : null;
  add(
    "attrition_accounted",
    "edge",
    accountingOk &&
      (raw.lostN as number) <= EVIDENCE_BAR.maxLostOutcomes &&
      unresolvedShare !== null &&
      unresolvedShare <= EVIDENCE_BAR.maxUnresolvedShareOfEligible,
    accountingOk
      ? `eligible=${String(raw.eligibleN)} resolved=${resolvedN} ` +
          `unresolved=${String(raw.unresolvedN)} lost=${String(raw.lostN)}; ` +
          `lost must be 0 and unresolved share <= ${EVIDENCE_BAR.maxUnresolvedShareOfEligible}`
      : "eligibleN must equal resolvedN + unresolvedN + lostN (non-negative integers)",
  );

  // Materiality + significance at the Bonferroni alpha (normal
  // approximation, as the power calc). The observed mean must be
  // at least minObservedMeanR (0.05R, half the powered effect):
  // significance alone at a huge n does not make a trivial mean
  // an edge. A significant loss is likewise not an edge claim.
  const meanOk = isFiniteNumber(raw.observedMeanR);
  add(
    "materiality_mean_r",
    "edge",
    meanOk && (raw.observedMeanR as number) >= EVIDENCE_BAR.minObservedMeanR,
    `observed mean must be >= ${EVIDENCE_BAR.minObservedMeanR}R (materiality floor, ` +
      `half the ${EVIDENCE_BAR.effectR}R powered effect), got ${String(raw.observedMeanR)}R`,
  );
  let pValueTwoSided: number | null = null;
  if (meanOk && sdOk && effectiveNUsed > 0) {
    const z =
      ((raw.observedMeanR as number) / (raw.observedSdR as number)) *
      Math.sqrt(effectiveNUsed);
    pValueTwoSided = 2 * (1 - normalCdf(Math.abs(z)));
  }
  add(
    "significance_bonferroni",
    "edge",
    meanOk &&
      (raw.observedMeanR as number) > 0 &&
      pValueTwoSided !== null &&
      multiplicity !== null &&
      pValueTwoSided <= multiplicity.bonferroniAlpha,
    pValueTwoSided === null || multiplicity === null
      ? "mean/sd/effective n/multiplicity missing or invalid"
      : `mean=${String(raw.observedMeanR)}R, two-sided p=${pValueTwoSided.toExponential(3)}, ` +
          `Bonferroni alpha=${multiplicity.bonferroniAlpha.toExponential(3)}`,
  );

  // Calibration (EXP-2 bar; see config note on what it does not prove).
  const cal = isPlainObject(raw.calibration) ? raw.calibration : null;
  add(
    "calibration_n_bar",
    "calibration",
    cal !== null &&
      required !== null &&
      isIntAtLeast(cal.nResolved, 0) &&
      (cal.nResolved as number) >= required,
    cal === null
      ? "calibration summary missing"
      : `resolved Jev forecasts=${String(cal.nResolved)}, required ${String(required)}`,
  );
  add(
    "calibration_brier_skill",
    "calibration",
    cal !== null &&
      isFiniteNumber(cal.brierSkillVsBaseRate) &&
      (cal.brierSkillVsBaseRate as number) >
        EVIDENCE_BAR.calibration.minBrierSkillVsBaseRateExclusive &&
      (cal.brierSkillVsBaseRate as number) <= 1,
    `Brier skill vs base rate must be in (0, 1], got ${String(cal?.brierSkillVsBaseRate)}`,
  );
  const calLargeOk =
    cal !== null &&
    isFiniteNumber(cal.meanForecastP) &&
    isFiniteNumber(cal.eventRate) &&
    (cal.meanForecastP as number) >= 0 &&
    (cal.meanForecastP as number) <= 1 &&
    (cal.eventRate as number) >= 0 &&
    (cal.eventRate as number) <= 1 &&
    Math.abs((cal.meanForecastP as number) - (cal.eventRate as number)) <=
      EVIDENCE_BAR.calibration.maxAbsMeanForecastMinusEventRate;
  add(
    "calibration_in_the_large",
    "calibration",
    calLargeOk,
    `|mean p - event rate| must be <= ` +
      `${EVIDENCE_BAR.calibration.maxAbsMeanForecastMinusEventRate}, got mean p=` +
      `${String(cal?.meanForecastP)} event rate=${String(cal?.eventRate)}`,
  );

  const registrationOk = checks
    .filter((c) => c.group === "registration")
    .every((c) => c.passed);
  const edgeBarsMet =
    registrationOk && checks.filter((c) => c.group === "edge").every((c) => c.passed);
  const calibrationBarsMet =
    registrationOk &&
    checks.filter((c) => c.group === "calibration").every((c) => c.passed);
  const claimAllowed = edgeBarsMet && calibrationBarsMet;
  return {
    state: claimAllowed ? "claim_allowed" : "research_mode",
    claimAllowed,
    edgeBarsMet,
    calibrationBarsMet,
    descriptiveOnly: !claimAllowed && resolvedN >= EVIDENCE_BAR.descriptiveOnlyMinN,
    reasons: checks.filter((c) => !c.passed).map((c) => c.id),
    checks,
    multiplicity,
    requiredResolvedN: required,
    effectiveNUsed,
    pValueTwoSided,
    detectableEffectR:
      multiplicity !== null && effectiveNUsed > 0
        ? detectableMeanEffect(effectiveNUsed, EVIDENCE_BAR.sdR, {
            alpha: EVIDENCE_BAR.alpha,
            power: EVIDENCE_BAR.power,
            sided: EVIDENCE_BAR.sided,
            tests: multiplicity.tests,
          })
        : null,
  };
}
