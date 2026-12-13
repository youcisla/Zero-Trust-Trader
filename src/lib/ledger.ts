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
import { requireOperator } from "./guards";
import type { GateStatus } from "./types";

export const GATE_SET_VERSION = "gates-v2-2026-12";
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

export type BuildDecisionInput = Omit<
  DecisionRow,
  "id" | "schema_version" | "created_at" | "source" | "gate_set_version" | "strategy_note" | "verdict_gates_only" | "verdict_gates_deepseek" | "verdict_gates_jev" | "reasons" | "plain_reasons"
> & { id?: string; created_at?: string };

export function buildDecisionRow(input: BuildDecisionInput): DecisionRow {
  const cf = counterfactuals(
    input.deterministic_pass,
    input.deepseek.verdict === "BUY",
    input.jev.p != null && input.jev.p > input.jev.p_min,
  );
  // Full verdict must equal the counterfactual full verdict; the caller
  // may still downgrade afterwards (ledger write failure) and record why.
  const verdict = input.verdict;
  return {
    ...input,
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
    async appendDecision(row) {
      if (!isValidDecisionIdentity(row))
        return { ok: false, error: "invalid decision row: missing stable id — not stored" };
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
        ? append(DECISIONS, row.id, row)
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

/** Yahoo daily bars with adjclose (dividends/splits) where feasible.
 *  Returns [] on any failure — the caller records honest nulls/skips,
 *  never an invented price. */
export async function fetchDailyBars(ticker: string, fetchFn: FetchFn = fetch): Promise<DailyBar[]> {
  try {
    const res = await fetchFn(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=2y&interval=1d&events=div,splits`,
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
 *  does not exist yet) — no row is written, marking stays idempotent.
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
  const decisionDate = decision.created_at.slice(0, 10);
  const entryIdx = bars.findIndex((b) => b.date > decisionDate);
  if (entryIdx < 0) return null;
  const exitIdx = entryIdx + horizon;
  if (exitIdx >= bars.length) return null; // not due yet
  const entry = bars[entryIdx];
  const exit = bars[exitIdx];
  const reasons: string[] = [];
  // Zero/negative/non-finite bars can never produce a return: record
  // an explicit invalid_bar outcome instead of dividing by zero or
  // retrying forever (FIN-06).
  const badBar = (b: DailyBar) => !Number.isFinite(adj(b)) || adj(b) <= 0;
  if (badBar(entry) || badBar(exit)) {
    return {
      decision_id: decision.id, symbol: decision.symbol, horizon_bars: horizon,
      marked_at: now.toISOString(), entry_date: entry.date, entry_open: entry.open,
      entry_close_adj: Number.isFinite(adj(entry)) ? adj(entry) : null,
      exit_date: exit.date,
      exit_close_adj: Number.isFinite(adj(exit)) ? adj(exit) : null,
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

  const rawLocal = adj(exit) / adj(entry) - 1;

  const benchmarkSymbol =
    decision.category === "companies" || decision.category === "etfs" ? "ACWI" : "CASH";
  let benchUsd: number | null = 0; // CASH: 0, already EUR
  if (benchmarkSymbol === "ACWI") {
    const byDate = new Map(benchmarkBars.map((b) => [b.date, b]));
    const bEntry = byDate.get(entry.date);
    const bExit = byDate.get(exit.date);
    if (bEntry && bExit) benchUsd = adj(bExit) / adj(bEntry) - 1;
    else {
      benchUsd = null;
      reasons.push("benchmark_unavailable");
    }
  }

  // EURUSD=X is USD per EUR: a USD return r is worth (1+r)*fxEntry/fxExit-1
  // in EUR. Needed for the ACWI leg always, and for USD instruments.
  const currency = decision.currency?.toUpperCase() ?? null;
  const fx = new Map(fxBars.map((b) => [b.date, adj(b)]));
  const fxEntry = fx.get(entry.date);
  const fxExit = fx.get(exit.date);
  const fxFactor = fxEntry && fxExit ? fxEntry / fxExit : null;
  const toEur = (r: number) => (fxFactor == null ? null : (1 + r) * fxFactor - 1);

  let raw: number | null = rawLocal;
  let assetInEur = currency === "EUR";
  if (currency === "USD") {
    const converted = toEur(rawLocal);
    if (converted != null) {
      raw = converted;
      assetInEur = true;
    } else if (!reasons.includes("fx_unavailable")) reasons.push("fx_unavailable");
  } else if (currency !== "EUR") {
    reasons.push(currency == null ? "fx_unknown_currency" : "fx_not_supported_v1");
  }

  let bench: number | null = benchUsd;
  if (benchmarkSymbol === "ACWI" && benchUsd != null) {
    bench = toEur(benchUsd); // always, independent of instrument currency
    if (bench == null && !reasons.includes("fx_unavailable")) reasons.push("fx_unavailable");
  }

  const excess = assetInEur && bench != null ? raw - bench : null;
  const costBps = decision.cost_measurement.round_trip_bps_exact ?? decision.cost_measurement.round_trip_bps;
  const netExcess = excess != null && costBps != null ? excess - costBps / 10_000 : null;
  const paperBps = decision.cost_paper.round_trip_bps_exact ?? decision.cost_paper.round_trip_bps;
  const netExcessPaper = excess != null && paperBps != null ? excess - paperBps / 10_000 : null;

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
    if (eventBar && baseBar && adj(baseBar) > 0 && adj(eventBar) > 0) {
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
    entry_close_adj: adj(entry),
    exit_date: exit.date,
    exit_close_adj: adj(exit),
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

export type MarkResult = {
  deadline_exceeded?: boolean;
  remaining_pending?: number;
  /** Corrupt/duplicate rows excluded by the store reads (REL-09),
   *  when the store exposes detailed reads. */
  corrupt_decisions?: number;
  corrupt_outcomes?: number;
  duplicate_rows_excluded?: number;
  checked_decisions: number;
  marked: number;
  duplicates: number;
  skipped_not_due: number;
  skipped_unavailable: number;
  errors: number;
};

/** Bounded, idempotent marking run. Price fetcher injectable for tests.
 *  Missing bars => skip + count (no row), so a transient Yahoo failure
 *  never permanently poisons an outcome. */
export async function markOutcomes(opts: {
  store: LedgerStore;
  fetchBars?: (ticker: string) => Promise<DailyBar[]>;
  maxSymbols?: number;
  now?: Date;
  /** Wall-clock budget; marking stops cleanly and reports partial
   *  progress instead of being killed by maxDuration (AUTO-03). */
  deadlineMs?: number;
}): Promise<MarkResult> {
  const fetchBars = opts.fetchBars ?? ((t: string) => fetchDailyBars(t));
  const maxSymbols = opts.maxSymbols ?? 40;
  const decisionsRead = opts.store.listDecisionsDetailed
    ? await opts.store.listDecisionsDetailed()
    : { rows: await opts.store.listDecisions(), scanned: 0, corrupt: 0, duplicates: 0 };
  const outcomesRead = opts.store.listOutcomesDetailed
    ? await opts.store.listOutcomesDetailed()
    : { rows: await opts.store.listOutcomes(), scanned: 0, corrupt: 0, duplicates: 0 };
  const decisions = decisionsRead.rows;
  const existing = new Set(outcomesRead.rows.map((o) => outcomeKey(o)));
  const result: MarkResult = {
    corrupt_decisions: decisionsRead.corrupt,
    corrupt_outcomes: outcomesRead.corrupt,
    duplicate_rows_excluded: decisionsRead.duplicates + outcomesRead.duplicates,
    checked_decisions: decisions.length,
    marked: 0,
    duplicates: 0,
    skipped_not_due: 0,
    skipped_unavailable: 0,
    errors: 0,
  };
  // Oldest pending first (AUTO-06): listDecisions is newest-first, so
  // reverse before slicing or old symbols starve forever.
  const pending = decisions
    .filter((d) => OUTCOME_HORIZONS.some((h) => !existing.has(`${d.id}:${h}`)))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const symbols = [...new Set(pending.map((d) => d.symbol))].slice(0, maxSymbols);
  const inScope = pending.filter((d) => symbols.includes(d.symbol));

  const barsCache = new Map<string, DailyBar[]>();
  const getBars = async (t: string) => {
    if (!barsCache.has(t)) barsCache.set(t, await fetchBars(t).catch(() => []));
    return barsCache.get(t)!;
  };
  const benchBars = await getBars("ACWI");
  const fxBars = await getBars("EURUSD=X");

  const deadline = Date.now() + (opts.deadlineMs ?? 45_000);
  for (const d of inScope) {
    if (Date.now() > deadline) {
      result.deadline_exceeded = true;
      result.remaining_pending = pending.length;
      break;
    }
    const bars = await getBars(d.symbol);
    for (const h of OUTCOME_HORIZONS) {
      if (existing.has(`${d.id}:${h}`)) continue;
      if (!bars.length) {
        result.skipped_unavailable++;
        continue;
      }
      const outcome = computeOutcome(d, h, bars, benchBars, fxBars, opts.now);
      if (!outcome) {
        result.skipped_not_due++;
        continue;
      }
      const appended = await opts.store.appendOutcome(outcome);
      if (!appended.ok) result.errors++;
      else if (appended.duplicate) result.duplicates++;
      else result.marked++;
    }
  }
  return result;
}
