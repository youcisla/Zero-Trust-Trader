// Measurement ledger core (Swarm 2, bot-logic.md + ledger design).
//
// Records EVERY decision, including NO_TRADE, so the bot can prove or
// disprove an edge instead of asserting one. Paper trading only: a ledger
// row never places an order. No secrets, no eToro account identifiers,
// no session data, no raw AI text / headlines (hashes only) in rows.
//
// Storage: Upstash Redis REST via fetch when a complete env pair is
// set — UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN first, else
// the KV_REST_API_URL + KV_REST_API_TOKEN pair Vercel Marketplace
// Upstash/KV provisioning commonly injects — so provisioning via
// Vercel activates the durable ledger with no manual renaming.
// Otherwise an honest ephemeral in-memory store whose instance_id /
// since / dropped counts are surfaced on every response — it resets
// on cold start/redeploy and says so. Partial env config (exactly
// one var of a pair, including a cross-pair mix) = ephemeral +
// config_error surfaced, never silent. Env values are never logged
// or returned; only booleans / which pair matched are exposed.
//
// Write-failure policy (fail closed): if durable storage is configured
// but the append fails, a would-be BUY is downgraded to NO_TRADE by
// the decision route — an unmeasured BUY is not allowed.

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { CostBreakdown } from "./costs";
import {
  buildDecisionTrace,
  sanitizeAppVersion,
  sanitizeCommitSha,
  sanitizeDecisionLeg,
  sanitizeRequestId,
  DECISION_TRACE_SCHEMA_VERSION,
  REPLAY_LIMITS,
  type DecisionLegStatus,
  type DecisionTrace,
  type DecisionTraceInput,
} from "./decision-trace";
import { requireOperator } from "./guards";
import type { GateStatus } from "./types";

export type { DecisionTrace, DecisionTraceInput };

// gates-v3 (Sprint 7): risk_concentration gate added to the
// deterministic set — rows must not pool with gates-v2 evidence.
// gates-v4 (2026-12-25): company figures must share a currency and date and be
// under 550 days old, the daily loss limit is a gate, and a final-recheck veto counts as a deterministic
// refusal. v3 rows can record that veto as an AI refusal: never pool them in EXP-1.
export const GATE_SET_VERSION = "gates-v4-2026-12";
export const LEDGER_SCHEMA_VERSION = 1;
export const OUTCOME_HORIZONS = [1, 5, 21, 63] as const;
export type OutcomeHorizon = (typeof OUTCOME_HORIZONS)[number];
/** No evidence claim (lift / calibration) until this many resolved rows. */
export const EVIDENCE_MIN_N = 50;

export type GateRecord = {
  id: string;
  name: string;
  applicable: boolean;
  status: GateStatus; // not_applicable is distinct from fail
  value: number | null;
  threshold: number | null;
  detail: string;
  plain: string;
};

export type Verdict = "BUY" | "NO_TRADE";

export type DecisionRow = {
  id: string;
  schema_version: number;
  created_at: string;
  source: "on_demand";
  symbol: string;
  category: string;
  kind: string | null;
  gate_set_version: string;
  selected_strategy_id: string | null;
  strategy_note: string;
  amount_eur: number;
  measurement_notional_eur: number;
  price_at_decision: number | null;
  price_as_of: string | null;
  currency: string | null;
  bars: number | null;
  gates: GateRecord[];
  deterministic_pass: boolean;
  deepseek: { verdict: string; model: string; prompt_version: string; text_sha256: string | null };
  jev: {
    verdict: string;
    model: string;
    prompt_version: string;
    p: number | null;
    p_min: number;
    base_rate_in_context: string | null;
    event_definition: string;
  };
  verdict: Verdict;
  verdict_gates_only: Verdict;
  verdict_gates_deepseek: Verdict;
  verdict_gates_jev: Verdict;
  /** Failed gate ids (machine-readable), not prose. */
  reasons: string[];
  plain_reasons: string[];
  cost_paper: CostBreakdown;
  cost_measurement: CostBreakdown;
  context_sha256: string;
  news: { total: number; sentiment: number; headlines_sha256: string };
  fundamentals_status: string;
  durability: "durable" | "ephemeral";
  /** Provider usage/cost/latency when returned (AI-06). Optional. */
  ai_usage?: { deepseek: unknown; jev: unknown };
  risk_durability?: string;
  /** Sanitised decision-reconstruction metadata (OBS-02, Sprint 6):
   *  build identity, request id, per-leg status/latency — allowlist-
   *  only, no secrets/PII/raw payloads (see sanitizeLedgerDecisionTrace).
   *  Optional: rows written before Sprint 6 have no trace and stay
   *  valid; absence means "not recorded", never invented values.
   *  NOTE: ledger-backup.ts validates an exact key set — its
   *  DECISION_KEYS allowlist must gain "decision_trace" (with nested
   *  validation) before a route starts recording traces, or backup
   *  validation will reject traced rows as unknown-key. */
  decision_trace?: DecisionTrace;
};

export type OutcomeRow = {
  decision_id: string;
  symbol: string;
  horizon_bars: OutcomeHorizon;
  marked_at: string;
  entry_date: string | null;
  /** Entry bar's unadjusted open, recorded for reference only — NOT the
   *  return basis and NOT a fill price (see computeOutcome). */
  entry_open: number | null;
  /** Entry bar's adjusted close: the actual return basis (adjclose-to-
   *  adjclose). Optional for rows written before this field existed. */
  entry_close_adj?: number | null;
  exit_date: string | null;
  exit_close_adj: number | null;
  raw_return: number | null;
  benchmark_symbol: string; // "ACWI" | "CASH"
  benchmark_return: number | null;
  excess_return: number | null;
  net_excess_return: number | null;
  jev_event: boolean | null;
  /** Net excess at the actual suggested (paper) amount, not only the
   *  €1,000 measurement notional (FIN-01). Optional: older rows. */
  net_excess_return_paper_amount?: number | null;
  /** Jev event timing, labelled: base bar on/before decision date,
   *  event bar first on/after decision+30 calendar days. */
  jev_base_date?: string | null;
  jev_event_date?: string | null;
  jev_timing?: string;
  unavailable_reason: string | null;
};

export type LedgerEnvSource = "upstash" | "kv";

export type StoreHealth = {
  mode: "durable" | "ephemeral";
  configured: boolean;
  /** Which env pair activated durable storage; null when ephemeral.
   *  A name only — never a URL or token value. */
  env_source: LedgerEnvSource | null;
  config_error: string | null;
  instance_id: string;
  since: string;
  dropped_decisions: number;
  dropped_outcomes: number;
  /** Corrupt rows seen in the most recent list read of each kind
   *  (REL-09/FIN-07): unparseable, non-object, or missing identity.
   *  They are excluded from evidence counts — and counted here and in
   *  LedgerReadResult, never silently skipped. 0 before any read. */
  corrupt_decisions: number;
  corrupt_outcomes: number;
  /** Duplicate-identity rows excluded in the most recent list read. */
  duplicate_decisions: number;
  duplicate_outcomes: number;
  note: string;
};

/** Read result with evidence-loss accounting (REL-09). `rows` are the
 *  usable, identity-deduped rows; corrupt/duplicate rows are counted,
 *  not vanished. Existing listDecisions/listOutcomes keep returning
 *  just rows for compatibility. */
export type LedgerReadResult<T> = {
  rows: T[];
  scanned: number;
  corrupt: number;
  duplicates: number;
};

/** P1-3: explicit read-window metadata. Reads are capped; callers
 *  request limit+1 as a sentinel so truncation is detected and
 *  surfaced, never silent. */
export function readWindowMeta<T>(read: LedgerReadResult<T>, limit: number) {
  return {
    limit,
    scanned: read.scanned,
    returned: Math.min(read.rows.length, limit),
    corrupt: read.corrupt,
    duplicates: read.duplicates,
    truncated: read.scanned > limit || read.rows.length > limit,
    note: read.scanned > limit || read.rows.length > limit
      ? "TRUNCATED: more rows exist than this window returned; this is not a complete export/evidence set."
      : "Complete within the read window; corrupt/duplicate counts are for scanned rows.",
  };
}

export type AppendResult = {
  ok: boolean;
  duplicate?: boolean;
  /** True when an ambiguous failure (e.g. timeout after the write may
   *  have landed) was reconciled by finding the stored row by id. */
  reconciled?: boolean;
  /** Verdict of the row actually stored under this id, when known —
   *  callers must not return a different verdict unrecorded (P1-3). */
  stored_verdict?: string;
  error?: string;
};

export interface LedgerStore {
  health(): StoreHealth;
  appendDecision(row: DecisionRow): Promise<AppendResult>;
  appendOutcome(row: OutcomeRow): Promise<AppendResult>;
  listDecisions(limit?: number): Promise<DecisionRow[]>;
  listOutcomes(limit?: number): Promise<OutcomeRow[]>;
  listDecisionsDetailed?(limit?: number): Promise<LedgerReadResult<DecisionRow>>;
  listOutcomesDetailed?(limit?: number): Promise<LedgerReadResult<OutcomeRow>>;
}

/** Identity validation shared by append + read paths. A row without a
 *  stable identity cannot be deduped or marked — it is corrupt, and
 *  appending one is refused rather than stored as future evidence loss. */
export function isValidDecisionIdentity(row: unknown): row is DecisionRow {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  const id = (row as Record<string, unknown>).id;
  return typeof id === "string" && id.length > 0;
}
export function isValidOutcomeIdentity(row: unknown): row is OutcomeRow {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r.decision_id === "string" && r.decision_id.length > 0 &&
    typeof r.horizon_bars === "number" &&
    (OUTCOME_HORIZONS as readonly number[]).includes(r.horizon_bars)
  );
}
const outcomeKey = (o: OutcomeRow) => `${o.decision_id}:${o.horizon_bars}`;
/** limit<=0 / NaN means "read nothing", never "read everything"
 *  (LRANGE 0,-1 and slice(-0) would both return the whole ledger). */
function normaliseLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined) return fallback;
  return Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function newDecisionId(now = new Date()): string {
  // Time-ordered prefix + random suffix; no account/user data.
  return `dec_${now.getTime().toString(36)}_${randomUUID().slice(0, 8)}`;
}

/** Investability gate (adjudication Q2): scan/measure everything, but a
 *  BUY verdict is only possible for companies, unleveraged ETFs and
 *  non-meme crypto. Indices/FX/commodities/bonds are measured-only:
 *  verdict NO_TRADE (manual paper ticket behaviour is unchanged). */
export function investability(
  category: string,
  kind: string | null,
): { pass: boolean; detail: string; plain: string } {
  if (kind === "meme-coin")
    return { pass: false, detail: "meme coin — excluded from BUY eligibility (rug/liquidity risk)", plain: "This is a meme coin. The bot measures it but never suggests buying meme coins." };
  if (kind === "leveraged-inverse-vol-etf")
    return { pass: false, detail: "leveraged/inverse/volatility ETF — daily-reset decay, not buy-and-hold", plain: "This is a leveraged or volatility product that decays over time. The bot measures it but never suggests buying it." };
  if (kind === "yield" || kind === "volatility-index")
    return { pass: false, detail: `${kind} — a macro indicator, not a tradable instrument`, plain: "This is an indicator (like a yield or volatility gauge), not something you can buy." };
  switch (category) {
    case "companies":
    case "etfs":
    case "crypto":
      return { pass: true, detail: `${category} — eligible for a BUY verdict if every other gate passes`, plain: "This is the kind of instrument the bot is allowed to suggest buying, if all other checks pass." };
    case "indices":
      return { pass: false, detail: "index level, not a tradable instrument — measured only; an ETF proxy would be the tradable version", plain: "This is an index level, not something you can buy directly. The bot tracks it for measurement only." };
    case "forex":
      return { pass: false, detail: "forex pair (CFD-style, overnight/carry unknown) — measured only in this version", plain: "Currency pairs are tracked for measurement only in this version — the bot does not suggest buying them." };
    case "commodities":
      return { pass: false, detail: "commodity symbol with no verified tradable-instrument mapping — measured only", plain: "Commodities are tracked for measurement only in this version — the bot does not suggest buying them." };
    case "bonds":
      return { pass: false, detail: "bonds/rates symbol — measured only in this version", plain: "Bonds and rates are tracked for measurement only in this version — the bot does not suggest buying them." };
    default:
      return { pass: false, detail: `unknown category "${category}" — fail closed`, plain: "We do not know what kind of instrument this is, so the bot will not suggest buying it." };
  }
}

const PLAIN_FAIL: Record<string, string> = {
  scan: "Its recent price trend is not strong enough (the bot wants a rising trend above its 200-day average).",
  fundamentals: "The company's financial health check did not pass, or the data was not available — unknown counts as a fail.",
  news: "Recent news about it is missing or negative in a simple keyword count (noisy, but absence is not treated as good news).",
  risk: "Your risk limits block this (kill-switch on, or the amount is over your maximum).",
  risk_state_durability: "The safety-switch settings are not stored durably and could silently reset, so no buy suggestion is allowed yet.",
  risk_concentration: "The concentration check blocks this: the paper book would be too concentrated or too correlated, the market regime is stressed, or the data needed to prove otherwise is missing — missing data counts as a fail.",
  daily_loss: "Today's practice losses have reached your daily limit, or today's result cannot be worked out — unknown counts as a fail.",
  investability: "This kind of instrument is measured only — the bot never suggests buying it.",
  cost: "Estimated trading costs are too high, or cannot be estimated fully, so a buy would start too far behind.",
  deepseek: "DeepSeek, one of the two AI voters, did not vote BUY.",
  jev: "Jev, the probability AI voter, did not put the chance of a strong rise high enough.",
};
const PLAIN_PASS: Record<string, string> = {
  scan: "Its price trend check passed.",
  fundamentals: "The company financial health check passed.",
  news: "Recent news was present and not negative in the keyword count.",
  risk: "Your risk limits allow this amount.",
  risk_state_durability: "The safety-switch settings are stored durably.",
  risk_concentration: "The concentration, correlation and market-regime check passed against the pinned paper book and benchmark. That is not a buy signal on its own.",
  daily_loss: "Today's practice result is within your daily loss limit.",
  investability: "This is a kind of instrument the bot may suggest buying.",
  cost: "Estimated trading costs are under the limit (fees are estimates, not verified).",
  deepseek: "DeepSeek voted BUY (one vote only — not proof).",
  jev: "Jev put the chance of a strong rise above the required level (a forecast, not a fact).",
};

export function plainReasonForGate(gate: { id: string; status: GateStatus }): string {
  if (gate.status === "not_applicable")
    return gate.id === "fundamentals"
      ? "Company financial checks do not apply to this kind of instrument."
      : "This check does not apply to this kind of instrument.";
  if (gate.status === "not_run")
    return gate.id === "deepseek" || gate.id === "jev"
      ? "This AI vote was not run, because an earlier check already failed — no point spending on it."
      : "This check was not run.";
  if (gate.status === "pass") return PLAIN_PASS[gate.id] ?? "This check passed.";
  return PLAIN_FAIL[gate.id] ?? "This check did not pass.";
}

/** Plain-language reasons for a verdict: failures first, or the BUY note. */
export function buildPlainReasons(gates: GateRecord[], verdict: Verdict): string[] {
  if (verdict === "BUY")
    return [
      "Every check passed, including both AI votes. This is a paper-trading suggestion only — not a guarantee, and no order is placed.",
    ];
  const failed = gates.filter((g) => g.status === "fail" || g.status === "unknown");
  const reasons = failed.map((g) => g.plain);
  return reasons.length ? reasons : ["The evidence was not strong enough to suggest a paper buy."];
}

export function counterfactuals(
  deterministicPass: boolean,
  deepseekBuy: boolean,
  jevBuy: boolean,
): { gates_only: Verdict; gates_deepseek: Verdict; gates_jev: Verdict; full: Verdict } {
  const v = (ok: boolean): Verdict => (ok ? "BUY" : "NO_TRADE");
  return {
    gates_only: v(deterministicPass),
    gates_deepseek: v(deterministicPass && deepseekBuy),
    gates_jev: v(deterministicPass && jevBuy),
    full: v(deterministicPass && deepseekBuy && jevBuy),
  };
}

// ------------------------------------------------------- decision trace

const TRACE_LEG_STATUSES = new Set<DecisionLegStatus>([
  "ok", "pass", "fail", "error", "timeout", "rate_limited",
  "not_run", "not_applicable", "skipped", "unknown",
]);
/** Only these env keys may contribute build identity to a trace. */
const TRACE_ENV_KEYS = [
  "APP_VERSION", "npm_package_version",
  "VERCEL_GIT_COMMIT_SHA", "GIT_COMMIT_SHA", "COMMIT_SHA",
] as const;

const emptyDecisionTrace = (): DecisionTrace => ({
  schema_version: DECISION_TRACE_SCHEMA_VERSION,
  app_version: null,
  commit_sha: null,
  request_id: null,
  legs: [],
  leg_count: 0,
  legs_truncated: 0,
  legs_total_latency_ms: null,
  slowest_leg: null,
  status_counts: {},
  replay: { mode: "hash_only", exact_replay_possible: false, limits: [...REPLAY_LIMITS] },
});

/** Sanitise anything trace-shaped into the exact block that may be
 *  stored on a ledger row (OBS-02). Allowlist-only at every level:
 *  only named fields are read, env contributes only TRACE_ENV_KEYS,
 *  and the result is rebuilt field-by-field with aggregates
 *  recomputed from the cleaned legs — so extra/hostile fields,
 *  secret/PII-shaped values, and non-allowlisted leg statuses
 *  (including prototype-shaped ones like "constructor"/"__proto__",
 *  whatever decision-trace.ts does with them) cannot reach storage.
 *  Accepts a DecisionTraceInput or an already-stored DecisionTrace
 *  (idempotent; a stored legs_truncated count is preserved, bounded).
 *  Never throws: trace metadata must not break decision recording —
 *  unusable input degrades to the honest empty trace. */
export function sanitizeLedgerDecisionTrace(input: unknown): DecisionTrace {
  try {
    const rec =
      input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    const envRec =
      rec.env && typeof rec.env === "object" && !Array.isArray(rec.env)
        ? (rec.env as Record<string, unknown>)
        : null;
    const env: Record<string, string | undefined> = {};
    if (envRec)
      for (const k of TRACE_ENV_KEYS)
        if (typeof envRec[k] === "string") env[k] = envRec[k] as string;
    const built = buildDecisionTrace({
      appVersion: rec.appVersion ?? rec.app_version,
      commitSha: rec.commitSha ?? rec.commit_sha,
      requestId: rec.requestId ?? rec.request_id,
      env: envRec ? env : undefined,
      legs: Array.isArray(rec.legs) ? rec.legs : undefined,
    });
    const legs = built.legs.map((leg) => {
      const clean = sanitizeDecisionLeg(leg);
      return {
        ...clean,
        status: TRACE_LEG_STATUSES.has(clean.status) ? clean.status : ("unknown" as const),
      };
    });
    const statusCounts: DecisionTrace["status_counts"] = {};
    let totalLatency: number | null = null;
    let slowest: DecisionTrace["slowest_leg"] = null;
    for (const leg of legs) {
      statusCounts[leg.status] = (statusCounts[leg.status] ?? 0) + 1;
      if (leg.latency_ms !== null) {
        totalLatency = (totalLatency ?? 0) + leg.latency_ms;
        if (!slowest || leg.latency_ms > slowest.latency_ms)
          slowest = { leg: leg.leg, latency_ms: leg.latency_ms };
      }
    }
    const preservedTruncated =
      typeof rec.legs_truncated === "number" && Number.isFinite(rec.legs_truncated)
        ? Math.min(Math.max(Math.floor(rec.legs_truncated), 0), 1_000_000)
        : 0;
    return {
      schema_version: DECISION_TRACE_SCHEMA_VERSION,
      app_version: sanitizeAppVersion(built.app_version),
      commit_sha: sanitizeCommitSha(built.commit_sha),
      request_id: sanitizeRequestId(built.request_id),
      legs,
      leg_count: legs.length,
      legs_truncated: Math.max(built.legs_truncated, preservedTruncated),
      legs_total_latency_ms: totalLatency,
      slowest_leg: slowest,
      status_counts: statusCounts,
      replay: {
        mode: "hash_only",
        exact_replay_possible: false,
        limits: [...REPLAY_LIMITS],
      },
    };
  } catch {
    return emptyDecisionTrace();
  }
}

/** Copy of a row whose decision_trace (if present) is re-sanitised
 *  before storage, so even a hand-built row cannot smuggle an
 *  unsanitised trace past appendDecision. Rows without a trace are
 *  returned as-is (unchanged identity/behaviour for existing rows). */
function withSanitisedTrace(row: DecisionRow): DecisionRow {
  if (!row || typeof row !== "object" || row.decision_trace === undefined) return row;
  return { ...row, decision_trace: sanitizeLedgerDecisionTrace(row.decision_trace) };
}

export type BuildDecisionInput = Omit<
  DecisionRow,
  "id" | "schema_version" | "created_at" | "source" | "gate_set_version" | "strategy_note" | "verdict_gates_only" | "verdict_gates_deepseek" | "verdict_gates_jev" | "reasons" | "plain_reasons" | "decision_trace"
> & {
  id?: string;
  created_at?: string;
  /** Raw trace input (legs/request id/build); stored only after
   *  sanitizeLedgerDecisionTrace. Omit/null = no trace recorded
   *  (existing behaviour). When trace.env is undefined, build
   *  identity falls back to process.env's named build keys only;
   *  pass env: null to record no build identity. A raw
   *  `decision_trace` field is not accepted here and is stripped. */
  trace?: DecisionTraceInput | null;
};

export function buildDecisionRow(input: BuildDecisionInput): DecisionRow {
  const { trace, ...rest } = input;
  // Strip any runtime-smuggled raw trace; only `trace` input counts.
  delete (rest as Record<string, unknown>).decision_trace;
  const cf = counterfactuals(
    input.deterministic_pass,
    input.deepseek.verdict === "BUY",
    input.jev.p != null && input.jev.p > input.jev.p_min,
  );
  // Full verdict must equal the counterfactual full verdict; the caller
  // may still downgrade afterwards (ledger write failure) and record why.
  const verdict = input.verdict;
  return {
    ...rest,
    ...(trace != null
      ? {
          decision_trace: sanitizeLedgerDecisionTrace(
            trace.env === undefined ? { ...trace, env: process.env } : trace,
          ),
        }
      : {}),
    id: input.id ?? newDecisionId(),
    schema_version: LEDGER_SCHEMA_VERSION,
    created_at: input.created_at ?? new Date().toISOString(),
    source: "on_demand",
    gate_set_version: GATE_SET_VERSION,
    strategy_note: "selected strategy is recorded only; the fixed gate set drives the verdict",
    verdict_gates_only: cf.gates_only,
    verdict_gates_deepseek: cf.gates_deepseek,
    verdict_gates_jev: cf.gates_jev,
    reasons: input.gates.filter((g) => g.status === "fail" || g.status === "unknown").map((g) => g.id),
    plain_reasons: buildPlainReasons(input.gates, verdict),
  };
}

// ---------------------------------------------------------------- store

const EPHEMERAL_DECISION_CAP = 2000;
const EPHEMERAL_OUTCOME_CAP = 8000;

export function createEphemeralStore(
  caps = { decisions: EPHEMERAL_DECISION_CAP, outcomes: EPHEMERAL_OUTCOME_CAP },
  configError: string | null = null,
): LedgerStore {
  const instance_id = randomUUID().slice(0, 8);
  const since = new Date().toISOString();
  const decisions: DecisionRow[] = [];
  const outcomes: OutcomeRow[] = [];
  const decisionIds = new Set<string>();
  const outcomeKeys = new Set<string>();
  let droppedDecisions = 0;
  let droppedOutcomes = 0;
  return {
    health: () => ({
      mode: "ephemeral",
      configured: false,
      env_source: null,
      config_error: configError,
      instance_id,
      since,
      dropped_decisions: droppedDecisions,
      dropped_outcomes: droppedOutcomes,
      corrupt_decisions: 0,
      corrupt_outcomes: 0,
      duplicate_decisions: 0,
      duplicate_outcomes: 0,
      note: "Ephemeral in-memory ledger on this server instance only — it resets on cold start/redeploy. Export before it resets; provision Upstash Redis for durable evidence.",
    }),
    async appendDecision(rowIn) {
      if (!isValidDecisionIdentity(rowIn))
        return { ok: false, error: "invalid decision row: missing stable id — not stored" };
      const row = withSanitisedTrace(rowIn);
      if (decisionIds.has(row.id)) {
        const existing = decisions.find((d) => d.id === row.id);
        return { ok: true, duplicate: true, stored_verdict: existing?.verdict };
      }
      decisionIds.add(row.id);
      decisions.push(row);
      while (decisions.length > caps.decisions) {
        const dropped = decisions.shift()!;
        decisionIds.delete(dropped.id);
        droppedDecisions++;
      }
      return { ok: true };
    },
    async appendOutcome(row) {
      if (!isValidOutcomeIdentity(row))
        return { ok: false, error: "invalid outcome row: missing decision_id or horizon — not stored" };
      const key = outcomeKey(row);
      if (outcomeKeys.has(key)) return { ok: true, duplicate: true };
      outcomeKeys.add(key);
      outcomes.push(row);
      while (outcomes.length > caps.outcomes) {
        const dropped = outcomes.shift()!;
        outcomeKeys.delete(`${dropped.decision_id}:${dropped.horizon_bars}`);
        droppedOutcomes++;
      }
      return { ok: true };
    },
    async listDecisions(limit?: number) {
      const n = normaliseLimit(limit, 5000);
      return n === 0 ? [] : decisions.slice(-n).reverse();
    },
    async listOutcomes(limit?: number) {
      const n = normaliseLimit(limit, 20000);
      return n === 0 ? [] : outcomes.slice(-n);
    },
    async listDecisionsDetailed(limit?: number) {
      const n = normaliseLimit(limit, 5000);
      const rows = n === 0 ? [] : decisions.slice(-n).reverse();
      return { rows, scanned: rows.length, corrupt: 0, duplicates: 0 };
    },
    async listOutcomesDetailed(limit?: number) {
      const n = normaliseLimit(limit, 20000);
      const rows = n === 0 ? [] : outcomes.slice(-n);
      return { rows, scanned: rows.length, corrupt: 0, duplicates: 0 };
    },
  };
}

type FetchFn = typeof fetch;

/** Lua append script (exported for regression tests). Defensive type
 *  checks first, pcall + compensating SREM so SADD-then-LPUSH-error
 *  can never claim an id without its row. */
export const LEDGER_APPEND_LUA =
  "local t1 = redis.call('TYPE', KEYS[1]).ok " +
  "if t1 ~= 'none' and t1 ~= 'set' then return redis.error_reply('ERR ledger ids key has wrong type') end " +
  "local t2 = redis.call('TYPE', KEYS[2]).ok " +
  "if t2 ~= 'none' and t2 ~= 'list' then return redis.error_reply('ERR ledger list key has wrong type') end " +
  "if redis.call('SISMEMBER', KEYS[1], ARGV[1]) == 1 then return 0 end " +
  "redis.call('SADD', KEYS[1], ARGV[1]) " +
  "local res = redis.pcall('LPUSH', KEYS[2], ARGV[2]) " +
  "if type(res) == 'table' and res.err then " +
  "redis.call('SREM', KEYS[1], ARGV[1]) return redis.error_reply(res.err) end " +
  "return 1";

export function createRedisStore(
  url: string,
  token: string,
  fetchFn: FetchFn = fetch,
  envSource: LedgerEnvSource = "upstash",
): LedgerStore {
  const instance_id = randomUUID().slice(0, 8);
  const since = new Date().toISOString();
  const DECISIONS = "ztt:ledger:v1:decisions";
  const OUTCOMES = "ztt:ledger:v1:outcomes";
  const IDS = "ztt:ledger:v2:ids"; // v2: atomic Lua append (AUTO-04)
  // Evidence-loss counters from the most recent read of each kind,
  // surfaced via health() (REL-09). Updated by list reads and by the
  // append-reconcile scan, which reads the whole list.
  const readStats = {
    decisions: { corrupt: 0, duplicates: 0 },
    outcomes: { corrupt: 0, duplicates: 0 },
  };

  async function cmd(args: (string | number)[]): Promise<unknown> {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
    const j = (await res.json().catch(() => null)) as { result?: unknown; error?: string } | null;
    if (!j || j.error) throw new Error(`Upstash error: ${j?.error ?? "bad response"}`);
    return j.result;
  }

  // Atomic append (AUTO-04/FIN-07, P1-3). The Lua script type-checks
  // BOTH keys before any write (a WRONGTYPE list key used to error
  // after SADD had already claimed the id, leaving a permanent hole
  // retries reported as "duplicate"), and LPUSH runs via redis.pcall:
  // on error the id claim is compensated with SREM inside the same
  // script before erroring. Note honestly: a client-side timeout is
  // still ambiguous — the script may have completed server-side — so
  // append() reconciles by id before reporting failure.
  /** Parse raw list entries with evidence-loss accounting (REL-09/
   *  FIN-07). Corrupt = non-string entry, unparseable JSON, non-object,
   *  or missing stable identity. Duplicate identities (legacy/manual
   *  writes past the Lua id claim) keep the first entry in list order
   *  (newest write, LPUSH) and count the rest — evidence must not
   *  double-count a decision because its row was stored twice. */
  function parseRows<T extends DecisionRow | OutcomeRow>(
    raw: unknown,
    kind: "decisions" | "outcomes",
  ): LedgerReadResult<T> {
    const entries = Array.isArray(raw) ? raw : [];
    const rows: T[] = [];
    const seen = new Set<string>();
    let corrupt = 0;
    let duplicates = 0;
    for (const entry of entries) {
      let parsed: unknown = null;
      if (typeof entry === "string") {
        try { parsed = JSON.parse(entry); } catch { parsed = null; }
      }
      const valid = kind === "decisions"
        ? isValidDecisionIdentity(parsed)
        : isValidOutcomeIdentity(parsed);
      if (!valid) { corrupt++; continue; }
      const row = parsed as T;
      const key = kind === "decisions" ? (row as DecisionRow).id : outcomeKey(row as OutcomeRow);
      if (seen.has(key)) { duplicates++; continue; }
      seen.add(key);
      rows.push(row);
    }
    readStats[kind] = { corrupt, duplicates };
    return { rows, scanned: entries.length, corrupt, duplicates };
  }

  async function findStored(key: string, id: string): Promise<Record<string, unknown> | null> {
    const raw = await cmd(["LRANGE", key, 0, -1]);
    const kind = key === DECISIONS ? "decisions" : "outcomes";
    const { rows } = parseRows<DecisionRow | OutcomeRow>(raw, kind);
    for (const row of rows) {
      const rowId = kind === "decisions" ? (row as DecisionRow).id : outcomeKey(row as OutcomeRow);
      if (rowId === id) return row as unknown as Record<string, unknown>;
    }
    return null;
  }

  async function append(key: string, id: string, row: unknown): Promise<AppendResult> {
    try {
      const added = await cmd(["EVAL", LEDGER_APPEND_LUA, 2, IDS, key, id, JSON.stringify(row)]);
      if (added !== 0) return { ok: true };
      // Duplicate id: only "recorded" if the row is actually there.
      // A claimed id with no row is a legacy hole, not a duplicate.
      const stored = await findStored(key, id).catch(() => null);
      if (!stored)
        return { ok: false, error: "ledger id already claimed but no stored row found (legacy hole) — not counted as recorded" };
      return {
        ok: true, duplicate: true,
        stored_verdict: typeof stored.verdict === "string" ? stored.verdict : undefined,
      };
    } catch (e) {
      void e; // SEC-12: raw provider error text is not returned to callers
      // Ambiguous failure: the write may have landed (timeout after
      // server-side completion). Reconcile by id before failing —
      // downgrading a BUY that IS stored as BUY would make the
      // returned verdict differ from the recorded one (P1-3).
      try {
        const stored = await findStored(key, id);
        if (stored)
          return {
            ok: true, duplicate: true, reconciled: true,
            stored_verdict: typeof stored.verdict === "string" ? stored.verdict : undefined,
          };
      } catch { /* reconcile read failed too: report ambiguous */ }
      return { ok: false, error: "ledger append failed or ambiguous; row not confirmed stored" };
    }
  }

  async function listDetailed<T extends DecisionRow | OutcomeRow>(
    key: string,
    kind: "decisions" | "outcomes",
    limit: number | undefined,
    fallback: number,
  ): Promise<LedgerReadResult<T>> {
    const n = normaliseLimit(limit, fallback);
    if (n === 0) return { rows: [], scanned: 0, corrupt: 0, duplicates: 0 };
    const raw = await cmd(["LRANGE", key, 0, n - 1]);
    return parseRows<T>(raw, kind);
  }

  return {
    health: () => ({
      mode: "durable",
      configured: true,
      env_source: envSource,
      config_error: null,
      instance_id,
      since,
      dropped_decisions: 0,
      dropped_outcomes: 0,
      corrupt_decisions: readStats.decisions.corrupt,
      corrupt_outcomes: readStats.outcomes.corrupt,
      duplicate_decisions: readStats.decisions.duplicates,
      duplicate_outcomes: readStats.outcomes.duplicates,
      note: "Durable ledger in Upstash Redis (REST). Rows are append-only; outcomes are separate rows. Corrupt/duplicate counts reflect the most recent read of each kind.",
    }),
    appendDecision: (row) =>
      isValidDecisionIdentity(row)
        ? append(DECISIONS, row.id, withSanitisedTrace(row))
        : Promise.resolve({ ok: false, error: "invalid decision row: missing stable id — not stored" }),
    appendOutcome: (row) =>
      isValidOutcomeIdentity(row)
        ? append(OUTCOMES, outcomeKey(row), row)
        : Promise.resolve({ ok: false, error: "invalid outcome row: missing decision_id or horizon — not stored" }),
    listDecisions: async (limit?: number) =>
      (await listDetailed<DecisionRow>(DECISIONS, "decisions", limit, 5000)).rows,
    listOutcomes: async (limit?: number) =>
      (await listDetailed<OutcomeRow>(OUTCOMES, "outcomes", limit, 20000)).rows.reverse(),
    listDecisionsDetailed: (limit?: number) =>
      listDetailed<DecisionRow>(DECISIONS, "decisions", limit, 5000),
    listOutcomesDetailed: async (limit?: number) => {
      const r = await listDetailed<OutcomeRow>(OUTCOMES, "outcomes", limit, 20000);
      return { ...r, rows: r.rows.reverse() };
    },
  };
}

const g = globalThis as unknown as { __zttLedger?: LedgerStore };

export type LedgerStoreConfig =
  | { kind: "durable"; source: LedgerEnvSource; url: string; token: string }
  | { kind: "ephemeral"; config_error: string | null };

/** Pure env-pair selection (exported for tests). A complete
 *  UPSTASH_REDIS_REST_* pair wins; otherwise a complete KV_REST_API_*
 *  pair (the names Vercel Marketplace Upstash/KV provisioning injects)
 *  is used, so provisioning in Vercel needs no manual renaming.
 *  Pairs are never mixed: exactly one var of either pair — including
 *  a cross-pair mix like UPSTASH url + KV token, or a complete pair
 *  beside a dangling half of the other — is a config_error and the
 *  store stays ephemeral (fail closed, fix or remove the half pair).
 *  Neither pair set (empty/whitespace counts as unset) => ephemeral,
 *  no error. Values are trimmed and never logged or returned by any
 *  API; callers may expose only `source` / booleans. */
export function resolveLedgerStoreConfig(
  env: NodeJS.ProcessEnv = process.env,
): LedgerStoreConfig {
  const clean = (v: string | undefined) => {
    const t = v?.trim();
    return t ? t : undefined;
  };
  const pairs: { source: LedgerEnvSource; urlName: string; tokenName: string; url?: string; token?: string }[] = [
    {
      source: "upstash",
      urlName: "UPSTASH_REDIS_REST_URL",
      tokenName: "UPSTASH_REDIS_REST_TOKEN",
      url: clean(env.UPSTASH_REDIS_REST_URL),
      token: clean(env.UPSTASH_REDIS_REST_TOKEN),
    },
    {
      source: "kv",
      urlName: "KV_REST_API_URL",
      tokenName: "KV_REST_API_TOKEN",
      url: clean(env.KV_REST_API_URL),
      token: clean(env.KV_REST_API_TOKEN),
    },
  ];
  const partial = pairs.filter((p) => Boolean(p.url) !== Boolean(p.token));
  if (partial.length) {
    const names = partial
      .map((p) => `only one of ${p.urlName} / ${p.tokenName} is set`)
      .join("; ");
    return {
      kind: "ephemeral",
      config_error: `Ledger storage misconfigured: ${names} — durable ledger NOT active, using ephemeral store. Set both vars of one pair (UPSTASH_REDIS_REST_* or KV_REST_API_*) or remove the lone var.`,
    };
  }
  const complete = pairs.find((p) => p.url && p.token);
  if (complete)
    return { kind: "durable", source: complete.source, url: complete.url!, token: complete.token! };
  return { kind: "ephemeral", config_error: null };
}

/** Booleans-only config summary for health/status responses.
 *  Never includes a URL, token, or secret value. */
export function ledgerConfigBooleans(env: NodeJS.ProcessEnv = process.env): {
  durable_configured: boolean;
  cron_secret_configured: boolean;
  env_source: LedgerEnvSource | null;
} {
  const config = resolveLedgerStoreConfig(env);
  return {
    durable_configured: config.kind === "durable",
    cron_secret_configured: Boolean(env.CRON_SECRET?.trim()),
    env_source: config.kind === "durable" ? config.source : null,
  };
}

/** Store selection, once per instance. Complete pair => durable;
 *  neither => ephemeral; half a pair => ephemeral + config_error. */
export function getLedgerStore(env: NodeJS.ProcessEnv = process.env): LedgerStore {
  if (g.__zttLedger) return g.__zttLedger;
  const config = resolveLedgerStoreConfig(env);
  g.__zttLedger =
    config.kind === "durable"
      ? createRedisStore(config.url, config.token, fetch, config.source)
      : createEphemeralStore(undefined, config.config_error);
  return g.__zttLedger;
}

/** Test hook: forget the cached store (env changes between tests). */
export function resetLedgerStoreForTests(): void {
  delete g.__zttLedger;
}

// ----------------------------------------------------------------- auth

/** Cron proof: Authorization: Bearer <CRON_SECRET>, timing-safe.
 *  No secret configured => never authorized by cron. */
export function hasCronAuth(req: Request, secret = process.env.CRON_SECRET): boolean {
  if (!secret) return false;
  const auth = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(auth), Buffer.from(expected));
  } catch {
    return false;
  }
}

/** Export: cron secret OR the operator session. When OWNER_ETORO_SUB
 *  is set, a merely-connected non-owner session is NOT enough (P2);
 *  unset keeps the labelled single-operator assumption. */
export function isLedgerAuthorized(
  req: Request,
  sessionCookie: string | undefined | null,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return hasCronAuth(req, env.CRON_SECRET) || requireOperator(sessionCookie, env).ok;
}

// ------------------------------------------------------------- evidence

export type EvidenceSummary = {
  /** Rows excluded before counting (REL-09): corrupt shape or
   *  duplicate identity. Surfaced so denominators are honest. */
  corrupt_rows_excluded: number;
  duplicate_rows_excluded: number;
  n_decisions: number;
  n_buy: number;
  n_no_trade: number;
  n_deterministic_pass: number;
  n_outcomes: number;
  by_category: Record<string, { n: number; buy: number }>;
  top_failed_gates: { gate: string; n: number }[];
  ablation: {
    note: string;
    counts: { gates_only_buy: number; gates_deepseek_buy: number; gates_jev_buy: number; full_buy: number };
    resolved_21d: {
      n: number;
      cohorts: Record<string, { n: number; hit_rate: number | null; mean_net_excess: number | null; mean_net_excess_paper_amount: number | null }>;
      cohort_restriction: string;
    };
  };
  jev: {
    n_resolved: number;
    brier: number | null;
    base_rate: number | null;
    brier_skill_vs_base_rate: number | null;
    buckets: { range: string; n: number; mean_p: number | null; event_rate: number | null; too_few: boolean }[];
  };
  enough_evidence: boolean;
  claim: string;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Minimal shape a decision row needs before evidence counting may
 *  touch it. Anything else is corrupt evidence: excluded + counted,
 *  never crashed on and never silently counted. */
function isCountableDecision(d: unknown): d is DecisionRow {
  if (!isValidDecisionIdentity(d)) return false;
  const r = d as unknown as Record<string, unknown>;
  return (
    (r.verdict === "BUY" || r.verdict === "NO_TRADE") &&
    typeof r.category === "string" &&
    Array.isArray(r.reasons) &&
    !!r.jev && typeof r.jev === "object"
  );
}

export function evidenceSummary(decisionsIn: DecisionRow[], outcomesIn: OutcomeRow[]): EvidenceSummary {
  // Dedupe by stable identity + exclude corrupt rows, counted
  // (FIN-03/REL-09). First occurrence wins, matching store reads.
  let corruptRowsExcluded = 0;
  let duplicateRowsExcluded = 0;
  const seenDecisions = new Set<string>();
  const decisions: DecisionRow[] = [];
  for (const d of decisionsIn ?? []) {
    if (!isCountableDecision(d)) { corruptRowsExcluded++; continue; }
    if (seenDecisions.has(d.id)) { duplicateRowsExcluded++; continue; }
    seenDecisions.add(d.id);
    decisions.push(d);
  }
  const seenOutcomes = new Set<string>();
  const outcomes: OutcomeRow[] = [];
  for (const o of outcomesIn ?? []) {
    if (!isValidOutcomeIdentity(o)) { corruptRowsExcluded++; continue; }
    const key = outcomeKey(o);
    if (seenOutcomes.has(key)) { duplicateRowsExcluded++; continue; }
    seenOutcomes.add(key);
    outcomes.push(o);
  }
  // fast-anything profile (2026-12-13): this was 21.6% of the workload,
  // mostly repeated filter/map passes over every decision. One pass now
  // accumulates the same counts and sums in the same order, so floating
  // point results are identical. See docs/fast-anything.md.
  const byCategory: EvidenceSummary["by_category"] = {};
  const failed = new Map<string, number>();
  const outcome21 = new Map<string, OutcomeRow>();
  for (const o of outcomes) if (o.horizon_bars === 21) outcome21.set(o.decision_id, o);

  let nBuy = 0, nNoTrade = 0, nDetPass = 0;
  let gatesOnlyBuy = 0, gatesDeepseekBuy = 0, gatesJevBuy = 0;
  let resolvedN = 0, resolvedDetPass = 0;
  const cohorts = {
    gates_only: { n: 0, hits: 0, sum: 0, paperSum: 0, paperN: 0 },
    gates_deepseek: { n: 0, hits: 0, sum: 0, paperSum: 0, paperN: 0 },
    gates_jev: { n: 0, hits: 0, sum: 0, paperSum: 0, paperN: 0 },
    full: { n: 0, hits: 0, sum: 0, paperSum: 0, paperN: 0 },
  };
  const bucketDefs: [string, number, number][] = [
    ["0–50%", 0, 0.5], ["50–55%", 0.5, 0.55], ["55–65%", 0.55, 0.65],
    ["65–80%", 0.65, 0.8], ["80–100%", 0.8, 1.0001],
  ];
  const bucketAcc = bucketDefs.map(() => ({ n: 0, pSum: 0, eventSum: 0 }));
  let jevN = 0, eventSum = 0, brierSum = 0;
  const events: number[] = [];

  for (const d of decisions) {
    byCategory[d.category] ??= { n: 0, buy: 0 };
    byCategory[d.category].n++;
    if (d.verdict === "BUY") { byCategory[d.category].buy++; nBuy++; }
    if (d.verdict === "NO_TRADE") nNoTrade++;
    if (d.deterministic_pass) nDetPass++;
    if (d.verdict_gates_only === "BUY") gatesOnlyBuy++;
    if (d.verdict_gates_deepseek === "BUY") gatesDeepseekBuy++;
    if (d.verdict_gates_jev === "BUY") gatesJevBuy++;
    for (const r of d.reasons) failed.set(r, (failed.get(r) ?? 0) + 1);

    const o = outcome21.get(d.id);
    if (o?.net_excess_return != null) {
      resolvedN++;
      if (d.deterministic_pass) resolvedDetPass++;
      const net = o.net_excess_return;
      const add = (c: { n: number; hits: number; sum: number; paperSum: number; paperN: number }, v: Verdict) => {
        if (v === "BUY") {
          c.n++; if (net > 0) c.hits++; c.sum += net;
          if (o.net_excess_return_paper_amount != null) { c.paperSum += o.net_excess_return_paper_amount; c.paperN++; }
        }
      };
      add(cohorts.gates_only, d.verdict_gates_only);
      add(cohorts.gates_deepseek, d.verdict_gates_deepseek);
      add(cohorts.gates_jev, d.verdict_gates_jev);
      add(cohorts.full, d.verdict);
    }
    // Jev calibration: only rows where Jev ran and the event resolved.
    if (d.jev.p != null && o?.jev_event != null) {
      const event = o.jev_event ? 1 : 0;
      events.push(event);
      jevN++; eventSum += event; brierSum += (d.jev.p - event) ** 2;
      for (let b = 0; b < bucketDefs.length; b++) {
        if (d.jev.p >= bucketDefs[b][1] && d.jev.p < bucketDefs[b][2]) {
          bucketAcc[b].n++; bucketAcc[b].pSum += d.jev.p; bucketAcc[b].eventSum += event;
          break;
        }
      }
    }
  }

  const cohortOut = (c: { n: number; hits: number; sum: number; paperSum: number; paperN: number }) => ({
    n: c.n,
    hit_rate: c.n ? c.hits / c.n : null,
    mean_net_excess: c.n ? c.sum / c.n : null,
    mean_net_excess_paper_amount: c.paperN ? c.paperSum / c.paperN : null,
  });
  const baseRate = jevN ? eventSum / jevN : null;
  const brier = jevN ? brierSum / jevN : null;
  const baseBrier = baseRate != null && jevN
    ? mean(events.map((e) => (baseRate - e) ** 2)) : null;
  const buckets = bucketDefs.map(([range], b) => ({
    range,
    n: bucketAcc[b].n,
    mean_p: bucketAcc[b].n ? bucketAcc[b].pSum / bucketAcc[b].n : null,
    event_rate: bucketAcc[b].n ? bucketAcc[b].eventSum / bucketAcc[b].n : null,
    too_few: bucketAcc[b].n < 10,
  }));
  const enough = resolvedDetPass >= EVIDENCE_MIN_N && jevN >= EVIDENCE_MIN_N;
  return {
    corrupt_rows_excluded: corruptRowsExcluded,
    duplicate_rows_excluded: duplicateRowsExcluded,
    n_decisions: decisions.length,
    n_buy: nBuy,
    n_no_trade: nNoTrade,
    n_deterministic_pass: nDetPass,
    n_outcomes: outcomes.length,
    by_category: byCategory,
    top_failed_gates: [...failed.entries()]
      .map(([gate, n]) => ({ gate, n }))
      .sort((a, b) => b.n - a.n)
      .slice(0, 5),
    ablation: {
      note: "Conditional ablation: AI votes only run when deterministic gates pass, so this measures whether AI vetoes helped among deterministic passers — not whether AI is good in general. Primary horizon 21 bar-days, net of estimated costs, vs benchmark.",
      counts: {
        gates_only_buy: gatesOnlyBuy,
        gates_deepseek_buy: gatesDeepseekBuy,
        gates_jev_buy: gatesJevBuy,
        full_buy: nBuy,
      },
      resolved_21d: {
        n: resolvedN,
        cohorts: {
          gates_only: cohortOut(cohorts.gates_only),
          gates_deepseek: cohortOut(cohorts.gates_deepseek),
          gates_jev: cohortOut(cohorts.gates_jev),
          full: cohortOut(cohorts.full),
        },
        cohort_restriction:
          "BUY cohorts only include decisions that passed the deterministic gates (AI votes are not spent otherwise) and, since the risk-durability gate, only while risk state was durable or ephemeral research was explicitly allowed. Mean net excess is shown at the €1,000 measurement notional and at the actual suggested paper amount; the paper-amount figure is lower when fixed fees bite.",
      },
    },
    jev: {
      n_resolved: jevN,
      brier,
      base_rate: baseRate,
      brier_skill_vs_base_rate:
        brier != null && baseBrier != null && baseBrier > 0 ? 1 - brier / baseBrier : null,
      buckets,
    },
    enough_evidence: enough,
    claim: enough
      ? "Enough resolved rows for descriptive comparison (still not proof of a profitable edge)."
      : `n too small, no claim: ${resolvedDetPass} resolved deterministic passers and ${jevN} resolved Jev forecasts; need ${EVIDENCE_MIN_N} of each before any lift or calibration claim. Counts only until then.`,
  };
}

// --------------------------------------------------------------- export

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return s.includes(",") || s.includes('"') || s.includes("\n")
    ? `"${s.replace(/"/g, '""')}"` : s;
};

export function decisionsToCsv(decisions: DecisionRow[]): string {
  const head = [
    "id", "created_at", "symbol", "category", "kind", "verdict",
    "verdict_gates_only", "verdict_gates_deepseek", "verdict_gates_jev",
    "deterministic_pass", "amount_eur", "price_at_decision", "currency",
    "deepseek_verdict", "deepseek_model", "deepseek_prompt_version",
    "jev_p", "jev_p_min", "jev_model", "jev_prompt_version",
    "cost_measurement_bps", "cost_measurement_complete", "cost_schedule_version",
    "failed_gates", "gate_set_version", "durability",
  ];
  // Corrupt rows (no stable id) are omitted from the export rather
  // than crashing it; callers surface the count via the detailed
  // read / health corrupt counters (REL-09).
  const lines = decisions.filter(isValidDecisionIdentity).map((d) =>
    [
      d.id, d.created_at, d.symbol, d.category, d.kind, d.verdict,
      d.verdict_gates_only, d.verdict_gates_deepseek, d.verdict_gates_jev,
      d.deterministic_pass, d.amount_eur, d.price_at_decision, d.currency,
      d.deepseek?.verdict, d.deepseek?.model, d.deepseek?.prompt_version,
      d.jev?.p, d.jev?.p_min, d.jev?.model, d.jev?.prompt_version,
      d.cost_measurement?.round_trip_bps, d.cost_measurement?.complete,
      d.cost_measurement?.schedule_version,
      Array.isArray(d.reasons) ? d.reasons.join("|") : "",
      d.gate_set_version, d.durability,
    ].map(csvCell).join(","),
  );
  return [head.join(","), ...lines].join("\n") + "\n";
}

// -------------------------------------------------------------- marking

export type DailyBar = {
  date: string; // YYYY-MM-DD (UTC)
  open: number | null;
  close: number;
  adjClose: number | null; // null => unadjusted fallback, flagged
};

/** Entry bar must be the first bar after the decision AND close to
 *  it: a first-available bar months later (halt/delist gap, or a fetch
 *  window that starts after the decision) is not the decision's entry
 *  and must not be measured as if it were (P1-2). 14 calendar days
 *  covers weekends, holiday closures and short halts. */
export const ENTRY_BAR_MAX_GAP_DAYS = 14;

const DAY_MS = 86_400_000;
/** Whole calendar days from date `a` to date `b` (YYYY-MM-DD, UTC). */
function calendarDaysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Yahoo daily bars with adjclose (dividends/splits) where feasible.
 *  Returns [] on any failure — the caller records honest nulls/skips,
 *  never an invented price. `fromDate` (YYYY-MM-DD) switches from the
 *  default 2y range to an explicit period covering that date, so
 *  marking can fetch back to the oldest pending decision instead of
 *  silently measuring from the start of a too-short window (P1-2). */
export async function fetchDailyBars(
  ticker: string,
  fetchFn: FetchFn = fetch,
  opts?: { fromDate?: string; now?: Date },
): Promise<DailyBar[]> {
  try {
    const fromMs =
      opts?.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.fromDate)
        ? Date.parse(`${opts.fromDate}T00:00:00Z`)
        : Number.NaN;
    const range = Number.isFinite(fromMs)
      ? `period1=${Math.floor(fromMs / 1000)}&period2=${Math.floor(((opts?.now ?? new Date()).getTime() + DAY_MS) / 1000)}`
      : "range=2y";
    const res = await fetchFn(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${range}&interval=1d&events=div,splits`,
      { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) },
    );
    if (!res.ok) return [];
    const j = (await res.json().catch(() => null)) as {
      chart?: { result?: { timestamp?: number[]; indicators?: { quote?: { open?: unknown[]; close?: unknown[] }[]; adjclose?: { adjclose?: unknown[] }[] } }[] };
    } | null;
    const result = j?.chart?.result?.[0];
    const ts = result?.timestamp ?? [];
    const q = result?.indicators?.quote?.[0] ?? {};
    const adj = result?.indicators?.adjclose?.[0]?.adjclose ?? [];
    const bars: DailyBar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const close = q.close?.[i];
      if (typeof close !== "number" || !Number.isFinite(close) || typeof ts[i] !== "number") continue;
      const open = q.open?.[i];
      const a = adj[i];
      bars.push({
        date: new Date(ts[i] * 1000).toISOString().slice(0, 10),
        open: typeof open === "number" && Number.isFinite(open) ? open : null,
        close,
        adjClose: typeof a === "number" && Number.isFinite(a) ? a : null,
      });
    }
    return bars.sort((x, y) => x.date.localeCompare(y.date));
  } catch {
    return [];
  }
}

const adj = (b: DailyBar) => b.adjClose ?? b.close;

/** Pure outcome computation. Returns null when not yet due (exit bar
 *  does not exist yet), when there is no entry bar within
 *  ENTRY_BAR_MAX_GAP_DAYS of the decision (P1-2 — marking classifies
 *  that as no_entry_bar), or when the decision row is too corrupt to
 *  date. No row is written for null, marking stays idempotent.
 *  Transient gaps (benchmark/FX bars missing, adjclose missing) are
 *  reported in unavailable_reason; markOutcomes defers those instead
 *  of appending a permanent row that would block re-marking (P1-1).
 *  Only genuinely invalid stored data (invalid_bar, unsupported/
 *  unknown currency) is meant to be appended as a permanent honest
 *  null.
 *
 *  PRICE BASIS (one basis, stated honestly): adjclose-to-adjclose.
 *  Entry reference = adjusted close of the first bar strictly after the
 *  decision date; exit = adjusted close entry+horizon bar-days later.
 *  This is a measurement convention, NOT a next-open paper fill: no
 *  fill price is claimed (`entry_open` is recorded for reference only
 *  and never enters the return). The Jev event uses the same basis:
 *  adjclose of the first bar >= decision+30 calendar days vs adjclose
 *  of the last bar on/before the decision date — never the unadjusted
 *  `price_at_decision`.
 *
 *  CURRENCY: excess is measured in EUR. The ACWI benchmark is priced
 *  in USD, so its leg is ALWAYS converted USD->EUR via EURUSD=X,
 *  whatever the instrument currency (correction to bot-logic.md
 *  §8.2, which converted only for USD instruments and so let EURUSD
 *  movement contaminate excess for EUR instruments — the primary
 *  BUY cohort). USD instruments are likewise converted to EUR; EUR
 *  instruments need no asset conversion; other/unknown currencies
 *  keep their local raw return with excess = null (honest gap), while
 *  the benchmark leg is still recorded EUR-converted. CASH benchmark
 *  is 0 in EUR and needs no conversion. Missing FX for a leg that
 *  needs it => that leg / excess is null with `fx_unavailable`,
 *  never silently unconverted. */
export function computeOutcome(
  decision: DecisionRow,
  horizon: OutcomeHorizon,
  bars: DailyBar[],
  benchmarkBars: DailyBar[],
  fxBars: DailyBar[],
  now = new Date(),
): OutcomeRow | null {
  if (typeof decision.created_at !== "string") return null;
  const decisionDate = decision.created_at.slice(0, 10);
  const entryIdx = bars.findIndex((b) => b.date > decisionDate);
  if (entryIdx < 0) return null;
  if (calendarDaysBetween(decisionDate, bars[entryIdx].date) > ENTRY_BAR_MAX_GAP_DAYS)
    return null; // first bar after the decision is too far away to be its entry
  const exitIdx = entryIdx + horizon;
  if (exitIdx >= bars.length) return null; // not due yet
  const entry = bars[entryIdx];
  const exit = bars[exitIdx];
  const reasons: string[] = [];
  // A present-but-zero/negative/non-finite adjclose can never produce
  // a return: record an explicit invalid_bar outcome instead of
  // dividing by zero or retrying forever (FIN-06). A *missing*
  // adjclose is different — it may be a transient provider gap, so it
  // is flagged unadjusted_close and marking defers it (P1-1) rather
  // than poisoning the outcome with an unadjusted-close return.
  const badBar = (b: DailyBar) =>
    b.adjClose != null && (!Number.isFinite(b.adjClose) || b.adjClose <= 0);
  if (badBar(entry) || badBar(exit)) {
    return {
      decision_id: decision.id, symbol: decision.symbol, horizon_bars: horizon,
      marked_at: now.toISOString(), entry_date: entry.date, entry_open: entry.open,
      entry_close_adj: entry.adjClose != null && Number.isFinite(entry.adjClose) ? entry.adjClose : null,
      exit_date: exit.date,
      exit_close_adj: exit.adjClose != null && Number.isFinite(exit.adjClose) ? exit.adjClose : null,
      raw_return: null,
      benchmark_symbol: decision.category === "companies" || decision.category === "etfs" ? "ACWI" : "CASH",
      benchmark_return: null, excess_return: null, net_excess_return: null,
      net_excess_return_paper_amount: null, jev_event: null,
      jev_base_date: null, jev_event_date: null,
      jev_timing: "not computed: invalid entry/exit bar",
      unavailable_reason: "invalid_bar",
    };
  }
  if (entry.adjClose == null || exit.adjClose == null) reasons.push("unadjusted_close");

  // Fallback-close arithmetic is only for direct callers inspecting a
  // deferred row; guard it so a zero/missing close yields null, never
  // Infinity/NaN dressed as a return.
  const rawLocalRaw = adj(exit) / adj(entry) - 1;
  const rawLocal = Number.isFinite(rawLocalRaw) ? rawLocalRaw : null;

  const benchmarkSymbol =
    decision.category === "companies" || decision.category === "etfs" ? "ACWI" : "CASH";
  let benchUsd: number | null = 0; // CASH: 0, already EUR
  if (benchmarkSymbol === "ACWI") {
    const byDate = new Map(benchmarkBars.map((b) => [b.date, b]));
    const bEntry = byDate.get(entry.date);
    const bExit = byDate.get(exit.date);
    if (!bEntry || !bExit || badBar(bEntry) || badBar(bExit) || !(adj(bEntry) > 0) || !(adj(bExit) > 0)) {
      // Missing exact-date benchmark bars (provider gap or calendar
      // mismatch) and invalid benchmark bars are deferred by marking,
      // never appended as a permanent benchmark-less outcome (P1-1).
      benchUsd = null;
      reasons.push("benchmark_unavailable");
    } else {
      if (bEntry.adjClose == null || bExit.adjClose == null) {
        if (!reasons.includes("unadjusted_close")) reasons.push("unadjusted_close");
      }
      const benchRaw = adj(bExit) / adj(bEntry) - 1;
      benchUsd = Number.isFinite(benchRaw) ? benchRaw : null;
      if (benchUsd == null) reasons.push("benchmark_unavailable");
    }
  }

  // EURUSD=X is USD per EUR: a USD return r is worth (1+r)*fxEntry/fxExit-1
  // in EUR. Needed for the ACWI leg always, and for USD instruments.
  // (FX has no dividends/splits, so its close is the rate; a missing,
  // zero or non-finite rate is fx_unavailable and marking defers.)
  const currency = typeof decision.currency === "string" ? decision.currency.toUpperCase() : null;
  const fx = new Map(fxBars.map((b) => [b.date, adj(b)]));
  const fxEntry = fx.get(entry.date);
  const fxExit = fx.get(exit.date);
  const fxFactor =
    fxEntry != null && fxExit != null && Number.isFinite(fxEntry) && Number.isFinite(fxExit) && fxEntry > 0 && fxExit > 0
      ? fxEntry / fxExit
      : null;
  const toEur = (r: number) => (fxFactor == null ? null : (1 + r) * fxFactor - 1);

  let raw: number | null = rawLocal;
  let assetInEur = currency === "EUR";
  if (currency === "USD") {
    const converted = rawLocal == null ? null : toEur(rawLocal);
    if (converted != null) {
      raw = converted;
      assetInEur = true;
    } else if (rawLocal != null && !reasons.includes("fx_unavailable")) reasons.push("fx_unavailable");
  } else if (currency !== "EUR") {
    reasons.push(currency == null ? "fx_unknown_currency" : "fx_not_supported_v1");
  }

  let bench: number | null = benchUsd;
  if (benchmarkSymbol === "ACWI" && benchUsd != null) {
    bench = toEur(benchUsd); // always, independent of instrument currency
    if (bench == null && !reasons.includes("fx_unavailable")) reasons.push("fx_unavailable");
  }

  const excess = assetInEur && bench != null && raw != null ? raw - bench : null;
  // Defensive access: a corrupt stored row missing its cost objects
  // must not throw here (P1-3). markOutcomes validates shape first
  // and counts such rows invalid_decision_row without marking them;
  // a direct caller gets honest null nets instead of a crash.
  const costBps = decision.cost_measurement?.round_trip_bps_exact ?? decision.cost_measurement?.round_trip_bps ?? null;
  const netExcess = excess != null && costBps != null && Number.isFinite(costBps) ? excess - costBps / 10_000 : null;
  const paperBps = decision.cost_paper?.round_trip_bps_exact ?? decision.cost_paper?.round_trip_bps ?? null;
  const netExcessPaper = excess != null && paperBps != null && Number.isFinite(paperBps) ? excess - paperBps / 10_000 : null;

  // Jev event on the 21-bar row, same adjclose basis as the returns:
  // first bar >= decision + 30 calendar days vs last bar on/before the
  // decision date, > +5%. No decision-day bar => null, never a guess
  // from the unadjusted price_at_decision.
  let jevEvent: boolean | null = null;
  let jevBaseDate: string | null = null;
  let jevEventDate: string | null = null;
  if (horizon === 21) {
    const target = new Date(`${decisionDate}T00:00:00Z`);
    target.setUTCDate(target.getUTCDate() + 30);
    const targetDate = target.toISOString().slice(0, 10);
    const eventBar = bars.find((b) => b.date >= targetDate);
    const baseBar = [...bars].reverse().find((b) => b.date <= decisionDate);
    if (eventBar && baseBar && (eventBar.adjClose == null || baseBar.adjClose == null)) {
      // Jev event on unadjusted closes could flip on a split/dividend;
      // flag it so marking defers the 21-bar row (P1-1) instead of
      // permanently recording a wrong-basis event.
      if (!reasons.includes("unadjusted_close")) reasons.push("unadjusted_close");
    } else if (eventBar && baseBar && adj(baseBar) > 0 && adj(eventBar) > 0) {
      jevEvent = adj(eventBar) / adj(baseBar) - 1 > 0.05;
      jevBaseDate = baseBar.date;
      jevEventDate = eventBar.date;
    }
  }

  return {
    decision_id: decision.id,
    symbol: decision.symbol,
    horizon_bars: horizon,
    marked_at: now.toISOString(),
    entry_date: entry.date,
    entry_open: entry.open,
    entry_close_adj: entry.adjClose ?? null,
    exit_date: exit.date,
    exit_close_adj: exit.adjClose ?? null,
    raw_return: raw,
    benchmark_symbol: benchmarkSymbol,
    benchmark_return: bench,
    excess_return: excess,
    net_excess_return: netExcess,
    net_excess_return_paper_amount: netExcessPaper,
    jev_event: jevEvent,
    jev_base_date: jevBaseDate,
    jev_event_date: jevEventDate,
    jev_timing:
      "base = last bar on/before decision date; event = first bar on/after decision+30 calendar days; >+5% adjusted close",
    unavailable_reason: reasons.length ? reasons.join(";") : null,
  };
}

/** Why a pending horizon was not marked this run. Every attempted
 *  horizon that is not marked is counted under exactly one reason —
 *  unmarkable outcomes are reported, never silently skipped
 *  (AUTO-06/EXE-04). `not_due` is expected to resolve with time;
 *  `no_bars`/`fetch_error`/`benchmark_unavailable`/`fx_unavailable`/
 *  `adjclose_unavailable` may be transient provider failure and are
 *  deferred WITHOUT appending an outcome, so a later run can still
 *  mark the horizon properly (P1-1); `no_entry_bar`/`invalid_*`/
 *  long-overdue `not_due` is dead-letter material (see
 *  dead_letter_candidates). */
export type MarkUnmarkableReason =
  | "not_due"
  | "no_bars"
  | "fetch_error"
  | "no_entry_bar"
  | "benchmark_unavailable"
  | "fx_unavailable"
  | "adjclose_unavailable"
  | "invalid_decision_date"
  | "invalid_symbol"
  | "invalid_decision_row"
  | "append_failed"
  | "deadline_exceeded";

/** A pending decision that looks permanently unmarkable as stored
 *  (invalid date/symbol/row shape, no proximate entry bar, or a
 *  horizon still not due long past its age bound — e.g. delisted
 *  after entry). Reporting only: rows are never deleted or rewritten
 *  by marking; an operator decides whether the symbol is dead. */
export type DeadLetterCandidate = {
  decision_id: string;
  symbol: string | null;
  created_at: string;
  reason: MarkUnmarkableReason;
};

export type MarkResult = {
  deadline_exceeded: boolean;
  /** Corrupt/duplicate rows excluded by the store reads (REL-09),
   *  when the store exposes detailed reads. */
  corrupt_decisions: number;
  corrupt_outcomes: number;
  duplicate_rows_excluded: number;
  checked_decisions: number;
  marked: number;
  /** Marked rows whose unavailable_reason is set. Only genuinely
   *  invalid/unsupported stored data lands here now (invalid_bar,
   *  unknown/unsupported currency): transient benchmark/FX/adjclose
   *  gaps are deferred unappended instead (P1-1). These rows are not
   *  usable evidence and must not be read as clean marks. */
  marked_unavailable: number;
  duplicates: number;
  /** Attempted horizons not yet due (exit bar does not exist yet). */
  skipped_not_due: number;
  /** Attempted horizons blocked by unavailable/invalid data
   *  (no_bars + fetch_error + no_entry_bar + benchmark/fx/adjclose
   *  unavailable + invalid_*). */
  skipped_unavailable: number;
  errors: number;
  /** Pending before the run: decisions missing >=1 horizon, the
   *  missing horizons, and their distinct symbols. Lower bounds when
   *  read_window reports truncation. */
  pending_decisions: number;
  pending_outcomes: number;
  pending_symbols: number;
  /** Earliest valid-dated pending decision, or null when none. */
  oldest_pending: { decision_id: string; symbol: string; created_at: string } | null;
  /** Symbols actually attempted vs pending symbols left for a later
   *  run (slice budget, attempt cap, or deadline). */
  symbols_attempted: number;
  symbols_deferred: number;
  decisions_deferred: number;
  /** Still pending after the run (always reported, not only on
   *  deadline): decisions missing >=1 horizon, and missing horizons. */
  remaining_pending: number;
  remaining_pending_outcomes: number;
  /** Per-reason counts of horizons not marked among attempted
   *  decisions (unattempted work is in the deferred counts). */
  unmarkable: Record<MarkUnmarkableReason, number>;
  /** Capped sample of dead-letter candidates; dead_letter_total is
   *  the full count even when the sample is capped. */
  dead_letter_candidates: DeadLetterCandidate[];
  dead_letter_total: number;
  /** False when the benchmark/FX fetch returned no bars: affected
   *  horizons were deferred unappended this run (P1-1), not marked
   *  benchmark/fx-less. */
  benchmark_bars_available: boolean;
  fx_bars_available: boolean;
  /** Read-window accounting (EXE-04/P1-4): the store API is
   *  newest-first with a limit and no offset/cursor, so marking
   *  expands its read window (doubling, sentinel cap+1) up to a hard
   *  cap until the whole ledger is in view, then attempts the oldest
   *  pending first. Beyond the hard cap the window is the newest
   *  slice only: truncation is reported, pending counts are lower
   *  bounds, and the oldest pending overall may sit outside the
   *  window — `note` says so explicitly. */
  read_window: {
    decisions_scanned: number;
    outcomes_scanned: number;
    decisions_limit: number;
    outcomes_limit: number;
    decisions_truncated: boolean;
    outcomes_truncated: boolean;
    note: string;
  };
};

/** Store read defaults (see createEphemeralStore/createRedisStore).
 *  The store API has no offset/cursor (newest-first + limit), so
 *  marking starts at these caps and doubles its window — sentinel
 *  cap+1 each time — until the ledger fits or the hard cap is hit
 *  (P1-4). Every row read is considered; truncation past the hard
 *  cap is reported, never silent. */
const MARK_DECISION_READ_CAP = 5000;
const MARK_OUTCOME_READ_CAP = 20000;
const MARK_DECISION_READ_HARD_CAP = 20000;
const MARK_OUTCOME_READ_HARD_CAP = 80000;
const DEAD_LETTER_SAMPLE_CAP = 20;
/** A decision older than this with no entry bar / no bars at all is
 *  a dead-letter candidate: 63 trading days is ~91 calendar days,
 *  so 120 leaves buffer for halts and data lag before flagging. */
const DEAD_LETTER_AGE_DAYS = 120;
/** Horizon still not due this long after the decision is dead-letter
 *  material (delisted-after-entry, P1-4): entry-gap allowance +
 *  horizon bar-days at 7/5 calendar days each + 30d halt/lag buffer. */
const notDueDeadLetterAgeDays = (h: OutcomeHorizon) =>
  ENTRY_BAR_MAX_GAP_DAYS + Math.ceil((h * 7) / 5) + 30;
/** Bar fetches cover from this many days before the oldest pending
 *  decision (Jev base bar + entry proximity need pre-decision bars),
 *  floored at ~10 years back so a corrupt ancient date cannot demand
 *  an unbounded history fetch (P1-2). */
const MARK_FETCH_LOOKBACK_DAYS = 45;
const MARK_FETCH_MAX_AGE_DAYS = 3653;

/** Shape marking actually needs from a stored decision row. Anything
 *  else is corrupt as stored (P1-3): counted invalid_decision_row +
 *  dead-lettered per decision, never thrown into the whole run and
 *  never marked with invented costs/benchmark. Cost bps may be null
 *  (honest unknown at decision time); they may not be strings/NaN. */
function hasMarkableShape(d: DecisionRow): boolean {
  const bpsOk = (c: unknown) => {
    if (!c || typeof c !== "object" || Array.isArray(c)) return false;
    const r = c as Record<string, unknown>;
    return [r.round_trip_bps, r.round_trip_bps_exact].every(
      (v) => v == null || (typeof v === "number" && Number.isFinite(v) && v >= 0),
    );
  };
  return (
    ["forex","crypto","companies","etfs","indices","commodities","bonds"].includes(d.category as string) &&
    (d.currency == null || typeof d.currency === "string") &&
    bpsOk(d.cost_measurement) && bpsOk(d.cost_paper)
  );
}

/** Bounded, idempotent marking run. Price fetcher injectable for tests.
 *  Missing/transient data (no bars, fetch error, benchmark/FX/adjclose
 *  unavailable) => skip + count with a reason, NO row appended, so a
 *  transient Yahoo failure never permanently poisons an outcome and
 *  a later run can still mark it (P1-1). Only genuinely invalid
 *  stored data is appended as a permanent honest null. A corrupt
 *  decision row is contained per decision (P1-3): the rest of the
 *  run still makes and reports its partial progress.
 *
 *  Ordering / anti-starvation (AUTO-06/P1-4): pending decisions are
 *  attempted oldest-first, grouped by symbol in order of each
 *  symbol's oldest pending decision. The maxSymbols budget counts
 *  only "productive" symbols — those that actually resolved at least
 *  one horizon this run. A symbol whose horizons are all not-due
 *  (recent, or delisted after entry), transiently unavailable, or
 *  failing appends does not consume a slice slot and cannot starve
 *  every symbol behind it run after run; long-overdue not-due
 *  horizons are dead-lettered. Total symbol attempts are still
 *  hard-capped (4x maxSymbols) and deadline-bounded, and whatever is
 *  not attempted is reported as deferred — so the bound is explicit,
 *  never a silent truncation. Without persistent attempt state a
 *  queue of >4x maxSymbols dead symbols can still delay the tail;
 *  dead_letter_candidates exists to surface exactly that. */
export async function markOutcomes(opts: {
  store: LedgerStore;
  /** Second arg carries the fetch window start (oldest pending
   *  decision minus lookback) so real fetches cover old decisions. */
  fetchBars?: (ticker: string, opts?: { fromDate: string }) => Promise<DailyBar[]>;
  maxSymbols?: number;
  now?: Date;
  /** Wall-clock budget from run start (reads and benchmark/FX
   *  fetches included); marking stops cleanly and reports partial
   *  progress instead of being killed by maxDuration (AUTO-03). */
  deadlineMs?: number;
}): Promise<MarkResult> {
  const startedAt = Date.now();
  const now = opts.now ?? new Date();
  const fetchBars =
    opts.fetchBars ?? ((t: string, o?: { fromDate: string }) => fetchDailyBars(t, fetch, o));
  // Fail closed on a nonsense budget: slice(0, -1) would otherwise
  // mean "almost every symbol". Invalid => attempt nothing, report
  // everything deferred.
  const maxSymbols =
    opts.maxSymbols === undefined
      ? 40
      : Number.isFinite(opts.maxSymbols) && opts.maxSymbols > 0
        ? Math.floor(opts.maxSymbols)
        : 0;
  const attemptCap = maxSymbols * 4;
  const deadlineMs =
    opts.deadlineMs === undefined
      ? 45_000
      : Number.isFinite(opts.deadlineMs) && opts.deadlineMs >= 0
        ? opts.deadlineMs
        : 0;
  const pastDeadline = () => Date.now() - startedAt >= deadlineMs;

  // Expanding read window (P1-4): no offset/cursor in the store API,
  // so double the newest-first window until it holds the whole
  // ledger or hits the hard cap. Oldest-pending-first then applies
  // to the full ledger in the normal case; past the hard cap the
  // truncation + lower-bound counts are reported honestly.
  let readDeadlineExceeded = false;
  async function readExpanding<T extends DecisionRow | OutcomeRow>(
    detailed: ((limit: number) => Promise<LedgerReadResult<T>>) | undefined,
    plain: (limit: number) => Promise<T[]>,
    startCap: number,
    hardCap: number,
  ): Promise<{ read: LedgerReadResult<T>; scanned: number; limit: number; truncated: boolean }> {
    let cap = startCap;
    for (;;) {
      const read = detailed
        ? await detailed(cap + 1)
        : { rows: await plain(cap + 1), scanned: 0, corrupt: 0, duplicates: 0 };
      const scanned = read.scanned || read.rows.length;
      if (scanned <= cap || cap >= hardCap)
        return { read, scanned, limit: cap, truncated: scanned > cap };
      if (pastDeadline()) {
        readDeadlineExceeded = true;
        return { read, scanned, limit: cap, truncated: true };
      }
      cap = Math.min(cap * 2, hardCap);
    }
  }
  const decisionsWindow = await readExpanding<DecisionRow>(
    opts.store.listDecisionsDetailed?.bind(opts.store),
    (limit) => opts.store.listDecisions(limit),
    MARK_DECISION_READ_CAP, MARK_DECISION_READ_HARD_CAP,
  );
  const outcomesWindow = await readExpanding<OutcomeRow>(
    opts.store.listOutcomesDetailed?.bind(opts.store),
    (limit) => opts.store.listOutcomes(limit),
    MARK_OUTCOME_READ_CAP, MARK_OUTCOME_READ_HARD_CAP,
  );
  const decisionsRead = decisionsWindow.read;
  const outcomesRead = outcomesWindow.read;
  // Identity-corrupt rows from a fallback store are excluded +
  // counted here, never crashed on (P1-3); detailed stores already
  // excluded and counted theirs, so valid rows pass straight through.
  let inRunCorruptOutcomes = 0;
  const existing = new Set<string>();
  for (const o of outcomesRead.rows) {
    if (isValidOutcomeIdentity(o)) existing.add(outcomeKey(o));
    else inRunCorruptOutcomes++;
  }

  const unmarkable: Record<MarkUnmarkableReason, number> = {
    not_due: 0, no_bars: 0, fetch_error: 0, no_entry_bar: 0,
    benchmark_unavailable: 0, fx_unavailable: 0, adjclose_unavailable: 0,
    invalid_decision_date: 0, invalid_symbol: 0, invalid_decision_row: 0,
    append_failed: 0, deadline_exceeded: 0,
  };
  const deadLetter: DeadLetterCandidate[] = [];
  let deadLetterTotal = 0;
  const addDeadLetter = (d: DecisionRow, reason: MarkUnmarkableReason) => {
    deadLetterTotal++;
    if (deadLetter.length < DEAD_LETTER_SAMPLE_CAP)
      deadLetter.push({
        decision_id: d.id,
        symbol: typeof d.symbol === "string" && d.symbol ? d.symbol : null,
        created_at: typeof d.created_at === "string" ? d.created_at : "",
        reason,
      });
  };

  // Dedupe by id in-run too: a fallback store may return duplicate
  // rows, and marking must stay idempotent regardless of the store.
  // Identity-less rows are corrupt: excluded + counted, never a
  // whole-run crash on d.id of a null/garbage entry (P1-3).
  const seenIds = new Set<string>();
  let inRunDuplicates = 0;
  let inRunCorruptDecisions = 0;
  const decisions: DecisionRow[] = [];
  for (const d of decisionsRead.rows) {
    if (!isValidDecisionIdentity(d)) { inRunCorruptDecisions++; continue; }
    if (seenIds.has(d.id)) { inRunDuplicates++; continue; }
    seenIds.add(d.id);
    decisions.push(d);
  }

  const missingByDecision = new Map<string, OutcomeHorizon[]>();
  const pendingAll: DecisionRow[] = [];
  for (const d of decisions) {
    const missing = OUTCOME_HORIZONS.filter((h) => !existing.has(`${d.id}:${h}`));
    if (missing.length) {
      missingByDecision.set(d.id, missing);
      pendingAll.push(d);
    }
  }

  const readTruncated = decisionsWindow.truncated || outcomesWindow.truncated;
  const result: MarkResult = {
    deadline_exceeded: readDeadlineExceeded,
    corrupt_decisions: decisionsRead.corrupt + inRunCorruptDecisions,
    corrupt_outcomes: outcomesRead.corrupt + inRunCorruptOutcomes,
    duplicate_rows_excluded:
      decisionsRead.duplicates + outcomesRead.duplicates + inRunDuplicates,
    checked_decisions: decisions.length,
    marked: 0,
    marked_unavailable: 0,
    duplicates: 0,
    skipped_not_due: 0,
    skipped_unavailable: 0,
    errors: 0,
    pending_decisions: pendingAll.length,
    pending_outcomes: [...missingByDecision.values()].reduce((n, m) => n + m.length, 0),
    pending_symbols: 0,
    oldest_pending: null,
    symbols_attempted: 0,
    symbols_deferred: 0,
    decisions_deferred: 0,
    remaining_pending: pendingAll.length,
    remaining_pending_outcomes: 0,
    unmarkable,
    dead_letter_candidates: deadLetter,
    dead_letter_total: 0,
    benchmark_bars_available: false,
    fx_bars_available: false,
    read_window: {
      decisions_scanned: decisionsWindow.scanned,
      outcomes_scanned: outcomesWindow.scanned,
      decisions_limit: decisionsWindow.limit,
      outcomes_limit: outcomesWindow.limit,
      decisions_truncated: decisionsWindow.truncated,
      outcomes_truncated: outcomesWindow.truncated,
      note: readTruncated
        ? "TRUNCATED: ledger exceeds the marking read hard cap (or the deadline stopped window expansion); the window is the newest slice, pending counts are lower bounds, the oldest pending overall may be outside the window, and the oldest pending inside the window was attempted first."
        : "Complete ledger within the expanded read window; oldest pending attempted first.",
    },
  };
  result.remaining_pending_outcomes = result.pending_outcomes;

  // Fail closed, per decision, on rows that can never be marked as
  // stored: an unparseable created_at would otherwise sort/compare
  // as garbage and could mark against the wrong entry bar; a missing
  // symbol has nothing to fetch; a corrupt shape (missing
  // cost_measurement/cost_paper/category, non-numeric bps) must not
  // throw the whole run or be marked with invented values (P1-3).
  // Counted + dead-lettered, never attempted, no slice budget used;
  // every other decision still marks and reports partial progress.
  const validPending: DecisionRow[] = [];
  for (const d of pendingAll) {
    const missing = missingByDecision.get(d.id)!.length;
    const dateOk = (() => {
      if (typeof d.created_at !== "string") return false;
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d.created_at);
      if (!m || Number.isNaN(Date.parse(d.created_at))) return false;
      const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      return dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === +m[2] - 1 && dt.getUTCDate() === +m[3];
    })();
    const invalidReason: MarkUnmarkableReason | null = !dateOk
      ? "invalid_decision_date"
      : typeof d.symbol !== "string" || !d.symbol.trim()
        ? "invalid_symbol"
        : !hasMarkableShape(d)
          ? "invalid_decision_row"
          : null;
    if (invalidReason) {
      unmarkable[invalidReason] += missing;
      result.skipped_unavailable += missing;
      addDeadLetter(d, invalidReason);
    } else {
      validPending.push(d);
    }
  }

  // Oldest pending first (AUTO-06): listDecisions is newest-first, so
  // sort explicitly (id tie-break for determinism) before slicing or
  // old symbols starve forever.
  validPending.sort(
    (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
  if (validPending.length) {
    const oldest = validPending[0];
    result.oldest_pending = {
      decision_id: oldest.id, symbol: oldest.symbol, created_at: oldest.created_at,
    };
  }
  const bySymbol = new Map<string, DecisionRow[]>();
  for (const d of validPending) {
    const group = bySymbol.get(d.symbol);
    if (group) group.push(d);
    else bySymbol.set(d.symbol, [d]);
  }
  result.pending_symbols = bySymbol.size;

  // Fetch window covers the oldest pending decision (P1-2): without
  // it, a fixed 2y fetch silently starts after an old decision and
  // the first bar in-window masquerades as its entry. Floored ~10y
  // back; entry-proximity + dead-letter rules handle anything older.
  const fetchFromDate = validPending.length
    ? new Date(Math.min(now.getTime(), Math.max(
        Date.parse(validPending[0].created_at) - MARK_FETCH_LOOKBACK_DAYS * DAY_MS,
        now.getTime() - MARK_FETCH_MAX_AGE_DAYS * DAY_MS,
      ))).toISOString().slice(0, 10)
    : null;

  const barsCache = new Map<string, { bars: DailyBar[]; error: boolean }>();
  const getBars = async (t: string) => {
    if (!barsCache.has(t)) {
      try {
        const raw = await fetchBars(t, fetchFromDate ? { fromDate: fetchFromDate } : undefined);
        if (!Array.isArray(raw)) throw new Error("bars payload is not an array");
        // Normalise provider rows: drop garbage entries, sort, and
        // dedupe dates so index-based horizons cannot be shifted by
        // duplicates or crash on a null bar (P1-3 containment).
        const byDate = new Map<string, DailyBar>();
        for (const b of raw) {
          if (!b || typeof b !== "object") continue;
          if (typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) continue;
          if (typeof b.close !== "number" || !Number.isFinite(b.close)) continue;
          if (byDate.has(b.date)) continue;
          byDate.set(b.date, {
            date: b.date,
            open: typeof b.open === "number" && Number.isFinite(b.open) ? b.open : null,
            close: b.close,
            adjClose: typeof b.adjClose === "number" && Number.isFinite(b.adjClose) ? b.adjClose : null,
          });
        }
        const bars = [...byDate.values()].sort((x, y) => x.date.localeCompare(y.date));
        barsCache.set(t, { bars, error: false });
      } catch {
        barsCache.set(t, { bars: [], error: true });
      }
    }
    return barsCache.get(t)!;
  };

  let benchBars: DailyBar[] = [];
  let fxBars: DailyBar[] = [];
  if (validPending.length && maxSymbols > 0 && !pastDeadline()) {
    benchBars = (await getBars("ACWI")).bars;
    fxBars = (await getBars("EURUSD=X")).bars;
    result.benchmark_bars_available = benchBars.length > 0;
    result.fx_bars_available = fxBars.length > 0;
  }

  const resolvedByDecision = new Map<string, number>();
  const fullyAttempted = new Set<string>();
  let productiveSymbols = 0;

  for (const [symbol, group] of bySymbol) {
    if (productiveSymbols >= maxSymbols || result.symbols_attempted >= attemptCap) break;
    if (pastDeadline()) { result.deadline_exceeded = true; break; }
    result.symbols_attempted++;
    const { bars, error: fetchError } = await getBars(symbol);
    // Productive = resolved at least one horizon this run (P1-4).
    // Entry-bar existence alone (all not-due / transiently blocked /
    // append-failing) must not consume the slice budget.
    let madeProgress = false;
    for (const d of group) {
      const missing = missingByDecision.get(d.id)!;
      const classified = new Set<OutcomeHorizon>();
      let deadLettered = false;
      let attemptedAll = true;
      const deadLetterOnce = (reason: MarkUnmarkableReason) => {
        if (!deadLettered) { addDeadLetter(d, reason); deadLettered = true; }
      };
      try {
        const decisionDate = d.created_at.slice(0, 10);
        const entryIdx = bars.findIndex((b) => b.date > decisionDate);
        const entryGapDays =
          entryIdx >= 0 ? calendarDaysBetween(decisionDate, bars[entryIdx].date) : null;
        const ageDays = (now.getTime() - Date.parse(d.created_at)) / DAY_MS;
        for (const h of missing) {
          if (existing.has(`${d.id}:${h}`)) { classified.add(h); continue; } // resolved in-run
          if (pastDeadline()) {
            result.deadline_exceeded = true;
            unmarkable.deadline_exceeded++;
            attemptedAll = false;
            classified.add(h);
            continue;
          }
          if (fetchError || !bars.length) {
            const reason = fetchError ? "fetch_error" : "no_bars";
            unmarkable[reason]++;
            result.skipped_unavailable++;
            if (ageDays > DEAD_LETTER_AGE_DAYS) deadLetterOnce(reason);
            classified.add(h);
            continue;
          }
          if (entryIdx < 0 || (entryGapDays != null && entryGapDays > ENTRY_BAR_MAX_GAP_DAYS)) {
            // No entry bar, or the first bar after the decision is
            // too far away to be its entry (P1-2): never measure
            // from that distant bar. Dead-letter when old, or when
            // bars on/before the decision prove the gap is real
            // coverage, not a truncated fetch window.
            unmarkable.no_entry_bar++;
            result.skipped_unavailable++;
            if (ageDays > DEAD_LETTER_AGE_DAYS || entryIdx > 0) deadLetterOnce("no_entry_bar");
            classified.add(h);
            continue;
          }
          if (entryIdx + h >= bars.length) {
            unmarkable.not_due++;
            result.skipped_not_due++;
            // Delisted-after-entry must not sit not_due forever
            // (P1-4): past the horizon's age bound it is surfaced
            // as a dead-letter candidate (reporting only).
            if (ageDays > notDueDeadLetterAgeDays(h)) deadLetterOnce("not_due");
            classified.add(h);
            continue;
          }
          const outcome = computeOutcome(d, h, bars, benchBars, fxBars, now);
          if (!outcome) { // defensive: classification above says due
            unmarkable.not_due++;
            result.skipped_not_due++;
            classified.add(h);
            continue;
          }
          // Transient gaps defer WITHOUT appending (P1-1): an appended
          // benchmark/fx/adjclose-less row would permanently block
          // re-marking this horizon once the provider recovers.
          const transient: MarkUnmarkableReason | null =
            outcome.unavailable_reason?.split(";").includes("benchmark_unavailable")
              ? "benchmark_unavailable"
              : outcome.unavailable_reason?.split(";").includes("fx_unavailable")
                ? "fx_unavailable"
                : outcome.unavailable_reason?.split(";").includes("unadjusted_close")
                  ? "adjclose_unavailable"
                  : null;
          if (transient) {
            unmarkable[transient]++;
            result.skipped_unavailable++;
            if (ageDays > DEAD_LETTER_AGE_DAYS) deadLetterOnce(transient);
            classified.add(h);
            continue;
          }
          let appended: AppendResult;
          try {
            appended = await opts.store.appendOutcome(outcome);
          } catch {
            appended = { ok: false };
          }
          classified.add(h);
          if (!appended.ok) {
            result.errors++;
            unmarkable.append_failed++;
            continue;
          }
          existing.add(`${d.id}:${h}`);
          resolvedByDecision.set(d.id, (resolvedByDecision.get(d.id) ?? 0) + 1);
          madeProgress = true;
          if (appended.duplicate) result.duplicates++;
          else {
            result.marked++;
            if (outcome.unavailable_reason) result.marked_unavailable++;
          }
        }
      } catch {
        // Per-decision containment (P1-3): an unexpected throw on one
        // corrupt row counts its unclassified horizons and the run
        // continues with truthful partial progress — never a
        // whole-run failure after earlier appends.
        attemptedAll = false;
        for (const h of missing) {
          if (classified.has(h) || existing.has(`${d.id}:${h}`)) continue;
          unmarkable.invalid_decision_row++;
          result.skipped_unavailable++;
        }
        deadLetterOnce("invalid_decision_row");
      }
      if (attemptedAll) fullyAttempted.add(d.id);
    }
    if (madeProgress) productiveSymbols++;
  }
  if (pastDeadline() && result.symbols_attempted < bySymbol.size)
    result.deadline_exceeded = true;

  result.symbols_deferred = bySymbol.size - result.symbols_attempted;
  result.decisions_deferred = validPending.filter((d) => !fullyAttempted.has(d.id)).length;
  let resolvedOutcomes = 0;
  let remainingDecisions = 0;
  for (const d of pendingAll) {
    const resolved = resolvedByDecision.get(d.id) ?? 0;
    resolvedOutcomes += resolved;
    if (resolved < missingByDecision.get(d.id)!.length) remainingDecisions++;
  }
  result.remaining_pending = remainingDecisions;
  result.remaining_pending_outcomes = result.pending_outcomes - resolvedOutcomes;
  result.dead_letter_total = deadLetterTotal;
  return result;
}
