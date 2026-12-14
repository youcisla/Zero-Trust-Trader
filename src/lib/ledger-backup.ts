// Ledger backup envelope, dry-run restore planning, and the
// owner-gated insert-only restore apply (REL-06, ARCH-04, FIN-07,
// AUTO-04).
//
// Scope, honestly: this makes an export *verifiable* (versioned
// envelope, counts, completeness flags, sha256 over canonical JSON),
// a restore *plannable* (insert / skip / conflict diff, conflicts
// block, nothing is ever overwritten silently), and — Sprint 7 —
// *applicable* through restoreLedgerBackup() below: dry-run by
// default, apply only with a confirmation bound to the exact backup
// checksum, only into a durable store, insert-only (never update or
// delete), idempotent on re-apply, and verified by re-reading the
// store afterwards. The HTTP boundary (POST /api/ledger/restore)
// additionally requires the configured owner session; cron auth is
// never accepted for restore. Scheduled/off-site backup is design
// code only (resolveLedgerBackupSchedule / planBackupRetention /
// backupObjectKey): nothing here uploads, schedules, or deletes.
//
// A backup whose source read was truncated, or which excluded
// corrupt/duplicate/dropped rows, can still be exported for forensics
// (completeness flags say so) but validateBackup() rejects it as
// restorable evidence — a partial ledger must never pose as complete.
// That labelled-incomplete envelope is the ONLY validateBackup-
// rejected envelope createBackup() will mint: an invalid exported_at,
// malformed completeness, over-cap row counts, or an invalid (e.g.
// legacy) row is a clear createBackup() error instead, so a caller
// never receives a silently-unrestorable backup. Orphan outcomes
// (decision absent from the envelope) keep validateBackup() ok with
// a warning, but restorePlan() blocks on them (can_apply false).

import { createHash, timingSafeEqual } from "node:crypto";
import {
  isValidDecisionIdentity,
  isValidOutcomeIdentity,
  LEDGER_SCHEMA_VERSION,
  OUTCOME_HORIZONS,
  sanitizeLedgerDecisionTrace,
  type DecisionRow,
  type LedgerStore,
  type OutcomeRow,
} from "./ledger";

export const LEDGER_BACKUP_KIND = "ztt-ledger-backup";
export const LEDGER_BACKUP_SCHEMA_VERSION = 1;

/** Row caps mirror the export read window; validateBackup rejects
 *  larger envelopes instead of planning an unbounded restore. */
export const LEDGER_BACKUP_MAX_DECISIONS = 5000;
export const LEDGER_BACKUP_MAX_OUTCOMES = 20000;

/** Retention guidance only — no scheduler, upload, or deletion is
 *  implemented. The operator (or a future approved job) owns copies. */
export const LEDGER_BACKUP_RETENTION = {
  daily_keep: 14,
  weekly_keep: 8,
  monthly_keep: 12,
  min_verified_copies: 2,
  verify_checksum_before_restore: true,
  test_restore_plan_cadence_days: 30,
  note: "Guidance only: keep at least two checksum-verified copies in separate locations, run a dry-run restore monthly, and never delete the last verified copy. planBackupRetention() only plans. No automated backup, upload, retention, or deletion exists yet.",
} as const;

export type LedgerBackupCompleteness = {
  truncated: boolean;
  corrupt_rows: number;
  duplicate_rows: number;
  dropped_rows: number;
};

export type LedgerBackup = {
  kind: typeof LEDGER_BACKUP_KIND;
  schema_version: typeof LEDGER_BACKUP_SCHEMA_VERSION;
  ledger_schema_version: number;
  exported_at: string;
  counts: { decisions: number; outcomes: number; total: number };
  completeness: LedgerBackupCompleteness;
  rows: { decisions: DecisionRow[]; outcomes: OutcomeRow[] };
  checksum: { algorithm: "sha256"; value: string };
};

type BackupWithoutChecksum = Omit<LedgerBackup, "checksum">;

/** Deterministic JSON: object keys sorted recursively, array order
 *  preserved. Throws on values JSON cannot faithfully represent
 *  (undefined, functions, symbol, bigint, non-finite numbers,
 *  cycles) and on non-plain objects (Date, Map, Set, RegExp, class
 *  instances, boxed primitives — Object.keys would silently encode
 *  most of them as {}), symbol/non-enumerable keys, sparse arrays,
 *  and arrays carrying extra properties, so a checksum can never
 *  silently cover different data than was shown. Only plain objects
 *  (Object.prototype or null prototype), dense arrays, and JSON
 *  primitives are accepted. */
export function canonicalJson(value: unknown): string {
  const seen = new Set<object>();
  const encode = (v: unknown): string => {
    if (v === null) return "null";
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new Error("canonicalJson: non-finite number");
      return JSON.stringify(v === 0 ? 0 : v); // normalise -0
    }
    if (typeof v === "string") return JSON.stringify(v);
    if (Array.isArray(v)) {
      if (seen.has(v)) throw new Error("canonicalJson: circular structure");
      // Extra own properties / symbol keys / holes would be dropped
      // by JSON encoding — reject instead of covering less data.
      if (Object.getOwnPropertySymbols(v).length > 0 ||
          Object.keys(v).length !== v.length)
        throw new Error("canonicalJson: array with holes or extra properties");
      seen.add(v);
      const out = `[${v.map(encode).join(",")}]`;
      seen.delete(v);
      return out;
    }
    if (typeof v === "object") {
      const proto: unknown = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) {
        const name = (v as { constructor?: { name?: unknown } }).constructor?.name;
        throw new Error(
          `canonicalJson: non-plain object${typeof name === "string" && name ? ` (${name})` : ""} — only plain JSON objects are allowed`);
      }
      if (Object.getOwnPropertySymbols(v).length > 0 ||
          Object.getOwnPropertyNames(v).length !== Object.keys(v).length)
        throw new Error("canonicalJson: object with symbol or non-enumerable keys");
      if (seen.has(v)) throw new Error("canonicalJson: circular structure");
      seen.add(v);
      const rec = v as Record<string, unknown>;
      const out = `{${Object.keys(rec)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${encode(rec[k])}`)
        .join(",")}}`;
      seen.delete(v);
      return out;
    }
    throw new Error(`canonicalJson: unsupported type ${typeof v}`);
  };
  return encode(value);
}

/** sha256 over the canonical JSON of the envelope minus its checksum. */
export function computeBackupChecksum(envelope: BackupWithoutChecksum): string {
  return createHash("sha256").update(canonicalJson(envelope), "utf8").digest("hex");
}

const outcomeKey = (o: Pick<OutcomeRow, "decision_id" | "horizon_bars">) =>
  `${o.decision_id}:${o.horizon_bars}`;

export function createBackup(input: {
  decisions: DecisionRow[];
  outcomes: OutcomeRow[];
  exported_at?: string;
  completeness?: Partial<LedgerBackupCompleteness>;
}): LedgerBackup {
  // Fail closed at export time too: never mint an envelope
  // validateBackup would reject, except the one explicitly labelled
  // case — completeness flags saying the source read was truncated
  // or excluded corrupt/duplicate/dropped rows. That envelope is
  // exported for forensics and rejected as restorable, rather than
  // hidden or silently "fixed". Everything else validateBackup
  // rejects (invalid exported_at, malformed completeness values,
  // unknown input/completeness keys a typo could hide behind,
  // over-cap row counts, invalid/legacy rows, non-plain values the
  // checksum cannot cover) is refused here with a clear error; the
  // caller still has the raw JSON/CSV export for those rows.
  if (!isRecord(input))
    throw new Error("createBackup refused: input must be a plain object");
  const errors = [
    ...unknownKeyErrors(input, CREATE_INPUT_KEYS, "createBackup input"),
    ...validateDecisionRows(input.decisions),
    ...validateOutcomeRows(input.outcomes),
  ];
  if (input.exported_at !== undefined && !isIsoDateTime(input.exported_at))
    errors.push("exported_at must be an ISO date-time string");
  errors.push(...validateCompletenessInput(input.completeness));
  if (Array.isArray(input.decisions) && input.decisions.length > LEDGER_BACKUP_MAX_DECISIONS)
    errors.push(`rows.decisions exceeds cap ${LEDGER_BACKUP_MAX_DECISIONS} (${input.decisions.length} rows)`);
  if (Array.isArray(input.outcomes) && input.outcomes.length > LEDGER_BACKUP_MAX_OUTCOMES)
    errors.push(`rows.outcomes exceeds cap ${LEDGER_BACKUP_MAX_OUTCOMES} (${input.outcomes.length} rows)`);
  if (errors.length) throw new Error(`createBackup refused: ${errors.join("; ")}`);
  const envelope: BackupWithoutChecksum = {
    kind: LEDGER_BACKUP_KIND,
    schema_version: LEDGER_BACKUP_SCHEMA_VERSION,
    ledger_schema_version: LEDGER_SCHEMA_VERSION,
    exported_at: input.exported_at ?? new Date().toISOString(),
    counts: {
      decisions: input.decisions.length,
      outcomes: input.outcomes.length,
      total: input.decisions.length + input.outcomes.length,
    },
    completeness: {
      truncated: input.completeness?.truncated ?? false,
      corrupt_rows: input.completeness?.corrupt_rows ?? 0,
      duplicate_rows: input.completeness?.duplicate_rows ?? 0,
      dropped_rows: input.completeness?.dropped_rows ?? 0,
    },
    rows: { decisions: input.decisions, outcomes: input.outcomes },
  };
  let backup: LedgerBackup;
  try {
    backup = {
      ...envelope,
      checksum: { algorithm: "sha256", value: computeBackupChecksum(envelope) },
    };
  } catch (e) {
    throw new Error(
      `createBackup refused: rows are not plain JSON the checksum can cover (${e instanceof Error ? e.message : "canonicalisation failed"})`);
  }
  // Self-check so create/validate can never drift apart: the only
  // validation errors allowed out of here are the labelled
  // completeness-incomplete ones.
  const labelled = new Set(completenessRejectionErrors(backup.completeness));
  const unlabelled = validateBackup(backup).errors.filter((e) => !labelled.has(e));
  if (unlabelled.length)
    throw new Error(`createBackup refused: ${unlabelled.join("; ")}`);
  return backup;
}

const CREATE_INPUT_KEYS = new Set(["decisions", "outcomes", "exported_at", "completeness"]);
const COMPLETENESS_KEYS = new Set(["truncated", "corrupt_rows", "duplicate_rows", "dropped_rows"]);

/** Shape-check the caller-supplied completeness partial: unknown
 *  keys (a typo must not silently mint a "complete" backup),
 *  non-boolean truncated, and negative/fractional/NaN counts all
 *  refuse. Valid values that merely report incompleteness
 *  (truncated: true, counts > 0) are accepted and labelled. */
function validateCompletenessInput(c: unknown): string[] {
  if (c === undefined) return [];
  if (!isRecord(c)) return ["completeness must be a plain object"];
  const errors = unknownKeyErrors(c, COMPLETENESS_KEYS, "completeness");
  if (c.truncated !== undefined && typeof c.truncated !== "boolean")
    errors.push("completeness.truncated must be boolean");
  for (const f of ["corrupt_rows", "duplicate_rows", "dropped_rows"] as const)
    if (c[f] !== undefined && !(Number.isInteger(c[f]) && (c[f] as number) >= 0))
      errors.push(`completeness.${f} must be a non-negative integer`);
  return errors;
}

/** The validateBackup errors a labelled-incomplete envelope is
 *  expected to carry — shared so createBackup's self-check allows
 *  exactly these and nothing else. */
function completenessRejectionErrors(c: LedgerBackupCompleteness): string[] {
  const errors: string[] = [];
  if (c.truncated)
    errors.push("backup is truncated: the export window did not cover the whole ledger — not restorable as complete evidence");
  for (const f of ["corrupt_rows", "duplicate_rows", "dropped_rows"] as const)
    if (c[f] > 0)
      errors.push(`backup source excluded ${c[f]} ${f.replace("_rows", "")} row(s) — not restorable as complete evidence`);
  return errors;
}

// ------------------------------------------------------------ validation

/** Plain objects only — a Date/Map/Set/class instance is not a
 *  record the checksum (canonicalJson) could faithfully cover. */
const isRecord = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/** Strict ISO calendar check (Date.parse alone rolls 2026-02-30
 *  over to March and accepts "Dec 14 2026"). */
function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  return d <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}
const isIsoDateTime = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(v);
  if (!m) return false;
  const [, y, mo, d, h, mi, s] = m.map(Number) as unknown as number[];
  return isValidCalendarDate(y, mo, d) && h <= 23 && mi <= 59 && s <= 59 &&
    !Number.isNaN(Date.parse(v));
};
const isIsoDateOnly = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return !!m && isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
};
/** Bar dates are date-only; accept a full date-time too (legacy). */
const isIsoDateOrDateTime = (v: unknown): v is string =>
  isIsoDateOnly(v) || isIsoDateTime(v);
const isNonEmptyString = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0;
const isStringOrNull = (v: unknown) => v === null || typeof v === "string";
const isFiniteOrNull = (v: unknown) =>
  v === null || (typeof v === "number" && Number.isFinite(v));
const isStringArray = (v: unknown) =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** Unknown keys are rejected at every nesting level: an extra field
 *  is data the schema does not define, and silently carrying it
 *  through a restore would invent meaning for it. */
function unknownKeyErrors(
  rec: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): string[] {
  return Object.keys(rec)
    .filter((k) => !allowed.has(k))
    .map((k) => `${label}: unknown key "${k}"`);
}

const VERDICTS = new Set(["BUY", "NO_TRADE"]);
const GATE_STATUSES = new Set(["pass", "fail", "not_applicable", "not_run", "unknown"]);

// Exact field sets mirroring DecisionRow / OutcomeRow (src/lib/ledger.ts)
// and CostBreakdown (src/lib/costs.ts), optional fields included.
const DECISION_KEYS = new Set([
  "id", "schema_version", "created_at", "source", "symbol", "category",
  "kind", "gate_set_version", "selected_strategy_id", "strategy_note",
  "amount_eur", "measurement_notional_eur", "price_at_decision",
  "price_as_of", "currency", "bars", "gates", "deterministic_pass",
  "deepseek", "jev", "verdict", "verdict_gates_only",
  "verdict_gates_deepseek", "verdict_gates_jev", "reasons",
  "plain_reasons", "cost_paper", "cost_measurement", "context_sha256",
  "news", "fundamentals_status", "durability", "ai_usage",
  "risk_durability", "decision_trace",
]);
const GATE_KEYS = new Set([
  "id", "name", "applicable", "status", "value", "threshold", "detail", "plain",
]);
const DEEPSEEK_KEYS = new Set(["verdict", "model", "prompt_version", "text_sha256"]);
const JEV_KEYS = new Set([
  "verdict", "model", "prompt_version", "p", "p_min",
  "base_rate_in_context", "event_definition",
]);
const COST_KEYS = new Set([
  "schedule_version", "amount_eur", "commission_eur", "fx_conversion_eur",
  "spread_stress_eur", "slippage_stress_eur", "overnight_eur",
  "round_trip_eur", "round_trip_bps", "round_trip_bps_exact", "complete",
  "assumptions", "label",
]);
const NEWS_KEYS = new Set(["total", "sentiment", "headlines_sha256"]);
const AI_USAGE_KEYS = new Set(["deepseek", "jev"]);
const OUTCOME_KEYS = new Set([
  "decision_id", "symbol", "horizon_bars", "marked_at", "entry_date",
  "entry_open", "entry_close_adj", "exit_date", "exit_close_adj",
  "raw_return", "benchmark_symbol", "benchmark_return", "excess_return",
  "net_excess_return", "jev_event", "net_excess_return_paper_amount",
  "jev_base_date", "jev_event_date", "jev_timing", "unavailable_reason",
]);

function validateCostBreakdown(v: unknown, label: string): string[] {
  if (!isRecord(v)) return [`${label} must be a plain object`];
  const errors = unknownKeyErrors(v, COST_KEYS, label);
  if (!isNonEmptyString(v.schedule_version) || typeof v.label !== "string" ||
      typeof v.complete !== "boolean" || !isStringArray(v.assumptions))
    errors.push(`${label} is malformed (schedule_version/label/complete/assumptions)`);
  for (const f of ["amount_eur", "commission_eur", "fx_conversion_eur",
    "spread_stress_eur", "slippage_stress_eur", "overnight_eur",
    "round_trip_eur", "round_trip_bps"] as const)
    if (!isFiniteOrNull(v[f])) errors.push(`${label}.${f} must be finite or null`);
  if (v.round_trip_bps_exact !== undefined && !isFiniteOrNull(v.round_trip_bps_exact))
    errors.push(`${label}.round_trip_bps_exact must be finite or null`);
  return errors;
}

function validateDecisionRows(rows: unknown): string[] {
  if (!Array.isArray(rows)) return ["rows.decisions must be an array"];
  const errors: string[] = [];
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const at = `decisions[${i}]`;
    if (!isRecord(row) || !isValidDecisionIdentity(row)) {
      errors.push(`${at}: invalid decision row (missing stable id)`);
      return;
    }
    if (seen.has(row.id)) errors.push(`${at}: duplicate decision id "${row.id}"`);
    seen.add(row.id);
    const r = row as unknown as Record<string, unknown>;
    errors.push(...unknownKeyErrors(r, DECISION_KEYS, `${at} (${row.id})`));
    if (r.schema_version !== LEDGER_SCHEMA_VERSION)
      errors.push(`${at} (${row.id}): schema_version must be ${LEDGER_SCHEMA_VERSION}`);
    if (!isIsoDateTime(r.created_at)) errors.push(`${at} (${row.id}): created_at must be an ISO date-time`);
    if (r.source !== "on_demand") errors.push(`${at} (${row.id}): source must be "on_demand"`);
    for (const f of ["symbol", "category", "gate_set_version", "context_sha256", "fundamentals_status"] as const)
      if (!isNonEmptyString(r[f])) errors.push(`${at} (${row.id}): ${f} must be a non-empty string`);
    for (const f of ["kind", "selected_strategy_id", "currency"] as const)
      if (!isStringOrNull(r[f])) errors.push(`${at} (${row.id}): ${f} must be a string or null`);
    if (typeof r.strategy_note !== "string")
      errors.push(`${at} (${row.id}): strategy_note must be a string`);
    if (!(r.price_as_of === null || isIsoDateTime(r.price_as_of)))
      errors.push(`${at} (${row.id}): price_as_of must be an ISO date-time or null`);
    if (!(r.bars === null || (Number.isInteger(r.bars) && (r.bars as number) >= 0)))
      errors.push(`${at} (${row.id}): bars must be a non-negative integer or null`);
    for (const f of ["verdict", "verdict_gates_only", "verdict_gates_deepseek", "verdict_gates_jev"] as const)
      if (!VERDICTS.has(r[f] as string)) errors.push(`${at} (${row.id}): ${f} must be BUY or NO_TRADE`);
    if (typeof r.deterministic_pass !== "boolean")
      errors.push(`${at} (${row.id}): deterministic_pass must be boolean`);
    for (const f of ["amount_eur", "measurement_notional_eur"] as const)
      if (typeof r[f] !== "number" || !Number.isFinite(r[f]) || (r[f] as number) < 0)
        errors.push(`${at} (${row.id}): ${f} must be a finite number >= 0`);
    if (!isFiniteOrNull(r.price_at_decision))
      errors.push(`${at} (${row.id}): price_at_decision must be finite or null`);
    if (!Array.isArray(r.gates)) {
      errors.push(`${at} (${row.id}): gates must be an array of gate records`);
    } else {
      r.gates.forEach((g, gi) => {
        const gat = `${at} (${row.id}) gates[${gi}]`;
        if (!isRecord(g)) { errors.push(`${gat}: gate record must be a plain object`); return; }
        errors.push(...unknownKeyErrors(g, GATE_KEYS, gat));
        if (!isNonEmptyString(g.id) || typeof g.name !== "string" ||
            typeof g.applicable !== "boolean" || !GATE_STATUSES.has(g.status as string) ||
            !isFiniteOrNull(g.value) || !isFiniteOrNull(g.threshold) ||
            typeof g.detail !== "string" || typeof g.plain !== "string")
          errors.push(`${gat}: gate record is malformed`);
      });
    }
    if (!isStringArray(r.reasons) || !isStringArray(r.plain_reasons))
      errors.push(`${at} (${row.id}): reasons/plain_reasons must be string arrays`);
    const ds = r.deepseek;
    if (!isRecord(ds)) {
      errors.push(`${at} (${row.id}): deepseek vote record is malformed`);
    } else {
      errors.push(...unknownKeyErrors(ds, DEEPSEEK_KEYS, `${at} (${row.id}) deepseek`));
      if (!isNonEmptyString(ds.verdict) || !isNonEmptyString(ds.model) ||
          !isNonEmptyString(ds.prompt_version) || !isStringOrNull(ds.text_sha256))
        errors.push(`${at} (${row.id}): deepseek vote record is malformed`);
    }
    const jev = r.jev;
    if (!isRecord(jev)) {
      errors.push(`${at} (${row.id}): jev vote record is malformed`);
    } else {
      errors.push(...unknownKeyErrors(jev, JEV_KEYS, `${at} (${row.id}) jev`));
      if (!isNonEmptyString(jev.verdict) || !isNonEmptyString(jev.model) ||
          !isNonEmptyString(jev.prompt_version) ||
          !(jev.p === null || (typeof jev.p === "number" && jev.p >= 0 && jev.p <= 1)) ||
          typeof jev.p_min !== "number" || !Number.isFinite(jev.p_min) ||
          !isStringOrNull(jev.base_rate_in_context) ||
          typeof jev.event_definition !== "string")
        errors.push(`${at} (${row.id}): jev vote record is malformed`);
    }
    errors.push(...validateCostBreakdown(r.cost_paper, `${at} (${row.id}) cost_paper`));
    errors.push(...validateCostBreakdown(r.cost_measurement, `${at} (${row.id}) cost_measurement`));
    const news = r.news;
    if (!isRecord(news)) {
      errors.push(`${at} (${row.id}): news must be a plain object`);
    } else {
      errors.push(...unknownKeyErrors(news, NEWS_KEYS, `${at} (${row.id}) news`));
      if (!(Number.isInteger(news.total) && (news.total as number) >= 0) ||
          typeof news.sentiment !== "number" || !Number.isFinite(news.sentiment) ||
          !isNonEmptyString(news.headlines_sha256))
        errors.push(`${at} (${row.id}): news record is malformed`);
    }
    if (r.ai_usage !== undefined) {
      // Values are provider usage blobs (unknown by design); the
      // key set is fixed and canonicalJson still requires them to
      // be plain JSON before any checksum covers them.
      if (!isRecord(r.ai_usage) || !("deepseek" in r.ai_usage) || !("jev" in r.ai_usage))
        errors.push(`${at} (${row.id}): ai_usage must be a plain {deepseek, jev} object`);
      else
        errors.push(...unknownKeyErrors(r.ai_usage, AI_USAGE_KEYS, `${at} (${row.id}) ai_usage`));
    }
    if (r.decision_trace !== undefined) {
      // Sprint 6 (OBS-02): traced rows are restorable only when the
      // trace is exactly its sanitised form (allowlist-only, no
      // secrets/PII); anything else rejects, never silently cleaned.
      let traceOk = false;
      try {
        traceOk = isRecord(r.decision_trace) &&
          canonicalJson(sanitizeLedgerDecisionTrace(r.decision_trace)) === canonicalJson(r.decision_trace);
      } catch { traceOk = false; }
      if (!traceOk)
        errors.push(`${at} (${row.id}): decision_trace must be the sanitised trace block`);
    }
    if (r.risk_durability !== undefined && typeof r.risk_durability !== "string")
      errors.push(`${at} (${row.id}): risk_durability must be a string`);
    if (r.durability !== "durable" && r.durability !== "ephemeral")
      errors.push(`${at} (${row.id}): durability must be "durable" or "ephemeral"`);
  });
  return errors;
}

function validateOutcomeRows(rows: unknown): string[] {
  if (!Array.isArray(rows)) return ["rows.outcomes must be an array"];
  const errors: string[] = [];
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const at = `outcomes[${i}]`;
    if (!isRecord(row) || !isValidOutcomeIdentity(row)) {
      errors.push(`${at}: invalid outcome row (missing decision_id or horizon not in ${OUTCOME_HORIZONS.join("/")})`);
      return;
    }
    const key = outcomeKey(row);
    if (seen.has(key)) errors.push(`${at}: duplicate outcome key "${key}"`);
    seen.add(key);
    const r = row as unknown as Record<string, unknown>;
    errors.push(...unknownKeyErrors(r, OUTCOME_KEYS, `${at} (${key})`));
    if (!isNonEmptyString(r.symbol)) errors.push(`${at} (${key}): symbol must be a non-empty string`);
    if (!isIsoDateTime(r.marked_at)) errors.push(`${at} (${key}): marked_at must be an ISO date-time`);
    if (!isNonEmptyString(r.benchmark_symbol))
      errors.push(`${at} (${key}): benchmark_symbol must be a non-empty string`);
    for (const f of ["entry_date", "exit_date"] as const)
      if (!(r[f] === null || isIsoDateOrDateTime(r[f])))
        errors.push(`${at} (${key}): ${f} must be an ISO date or null`);
    // Required numeric fields must be present (finite or null);
    // only the fields OutcomeRow marks optional may be absent.
    for (const f of ["entry_open", "exit_close_adj", "raw_return",
      "benchmark_return", "excess_return", "net_excess_return"] as const)
      if (!isFiniteOrNull(r[f]))
        errors.push(`${at} (${key}): ${f} must be finite or null`);
    for (const f of ["entry_close_adj", "net_excess_return_paper_amount"] as const)
      if (r[f] !== undefined && !isFiniteOrNull(r[f]))
        errors.push(`${at} (${key}): ${f} must be finite or null`);
    for (const f of ["jev_base_date", "jev_event_date"] as const)
      if (r[f] !== undefined && !(r[f] === null || isIsoDateOrDateTime(r[f])))
        errors.push(`${at} (${key}): ${f} must be an ISO date or null`);
    if (r.jev_timing !== undefined && typeof r.jev_timing !== "string")
      errors.push(`${at} (${key}): jev_timing must be a string`);
    if (!(r.jev_event === null || typeof r.jev_event === "boolean"))
      errors.push(`${at} (${key}): jev_event must be boolean or null`);
    if (!(r.unavailable_reason === null || typeof r.unavailable_reason === "string"))
      errors.push(`${at} (${key}): unavailable_reason must be string or null`);
  });
  return errors;
}

export type BackupValidation =
  | { ok: true; backup: LedgerBackup; errors: []; warnings: string[] }
  | { ok: false; backup: null; errors: string[]; warnings: string[] };

const ENVELOPE_KEYS = new Set([
  "kind", "schema_version", "ledger_schema_version", "exported_at",
  "counts", "completeness", "rows", "checksum",
]);
const COUNTS_KEYS = new Set(["decisions", "outcomes", "total"]);
const ROWS_KEYS = new Set(["decisions", "outcomes"]);
const CHECKSUM_KEYS = new Set(["algorithm", "value"]);

/** Strict validation for restore eligibility. Any doubt rejects:
 *  wrong kind/schema, unknown keys at any nesting level (envelope,
 *  counts/completeness/rows/checksum, row fields, and nested row
 *  records), bad dates, count mismatch, truncated/corrupt/
 *  duplicate/dropped completeness, duplicate ids, invalid rows,
 *  oversize, or checksum mismatch.
 *  Orphan outcomes (decision not in this envelope — possible when
 *  the decision window is smaller than the outcome window) are a
 *  warning here, not a rejection: the outcome row itself is still
 *  valid evidence. But restorePlan() blocks on them
 *  (blocked: true, can_apply: false) — an outcome must not be
 *  restored without its decision in the same envelope. */
export function validateBackup(input: unknown): BackupValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const fail = (): BackupValidation => ({ ok: false, backup: null, errors, warnings });
  if (!isRecord(input)) return { ok: false, backup: null, errors: ["backup must be a JSON object"], warnings };
  for (const k of Object.keys(input))
    if (!ENVELOPE_KEYS.has(k)) errors.push(`unknown top-level key "${k}"`);
  if (input.kind !== LEDGER_BACKUP_KIND) errors.push(`kind must be "${LEDGER_BACKUP_KIND}"`);
  if (input.schema_version !== LEDGER_BACKUP_SCHEMA_VERSION)
    errors.push(`schema_version must be ${LEDGER_BACKUP_SCHEMA_VERSION} (got ${JSON.stringify(input.schema_version ?? null)})`);
  if (input.ledger_schema_version !== LEDGER_SCHEMA_VERSION)
    errors.push(`ledger_schema_version must be ${LEDGER_SCHEMA_VERSION}`);
  if (!isIsoDateTime(input.exported_at)) errors.push("exported_at must be an ISO date-time string");

  const counts = input.counts;
  if (isRecord(counts)) errors.push(...unknownKeyErrors(counts, COUNTS_KEYS, "counts"));
  if (!isRecord(counts) || ![counts.decisions, counts.outcomes, counts.total]
    .every((n) => Number.isInteger(n) && (n as number) >= 0))
    errors.push("counts must be {decisions, outcomes, total} non-negative integers");

  const completeness = input.completeness;
  if (isRecord(completeness))
    errors.push(...unknownKeyErrors(completeness, COMPLETENESS_KEYS, "completeness"));
  if (!isRecord(completeness) || typeof completeness.truncated !== "boolean" ||
      ![completeness.corrupt_rows, completeness.duplicate_rows, completeness.dropped_rows]
        .every((n) => Number.isInteger(n) && (n as number) >= 0)) {
    errors.push("completeness must be {truncated: boolean, corrupt_rows, duplicate_rows, dropped_rows: non-negative integers}");
  } else {
    errors.push(...completenessRejectionErrors(
      completeness as unknown as LedgerBackupCompleteness));
  }

  const rows = input.rows;
  if (!isRecord(rows)) {
    errors.push("rows must be {decisions: [], outcomes: []}");
  } else {
    errors.push(...unknownKeyErrors(rows, ROWS_KEYS, "rows"));
    errors.push(...validateDecisionRows(rows.decisions));
    errors.push(...validateOutcomeRows(rows.outcomes));
    if (Array.isArray(rows.decisions) && rows.decisions.length > LEDGER_BACKUP_MAX_DECISIONS)
      errors.push(`rows.decisions exceeds cap ${LEDGER_BACKUP_MAX_DECISIONS}`);
    if (Array.isArray(rows.outcomes) && rows.outcomes.length > LEDGER_BACKUP_MAX_OUTCOMES)
      errors.push(`rows.outcomes exceeds cap ${LEDGER_BACKUP_MAX_OUTCOMES}`);
    if (isRecord(counts) && Array.isArray(rows.decisions) && Array.isArray(rows.outcomes)) {
      if (counts.decisions !== rows.decisions.length)
        errors.push(`counts.decisions ${counts.decisions} != actual ${rows.decisions.length}`);
      if (counts.outcomes !== rows.outcomes.length)
        errors.push(`counts.outcomes ${counts.outcomes} != actual ${rows.outcomes.length}`);
      if (counts.total !== rows.decisions.length + rows.outcomes.length)
        errors.push(`counts.total ${counts.total} != actual ${rows.decisions.length + rows.outcomes.length}`);
      const decisionIds = new Set(
        (rows.decisions as unknown[]).filter(isValidDecisionIdentity).map((d) => d.id));
      const orphans = (rows.outcomes as unknown[]).filter(isValidOutcomeIdentity)
        .filter((o) => !decisionIds.has(o.decision_id)).length;
      if (orphans > 0)
        warnings.push(`${orphans} orphan outcome(s) reference decisions not in this envelope — restorePlan is blocked (can_apply: false) while orphan outcomes are present`);
    }
  }

  const checksum = input.checksum;
  if (isRecord(checksum))
    errors.push(...unknownKeyErrors(checksum, CHECKSUM_KEYS, "checksum"));
  if (!isRecord(checksum) || checksum.algorithm !== "sha256" ||
      typeof checksum.value !== "string" || !/^[0-9a-f]{64}$/.test(checksum.value)) {
    errors.push("checksum must be {algorithm: \"sha256\", value: 64-char lowercase hex}");
  } else {
    try {
      const rest: Record<string, unknown> = { ...input };
      delete rest.checksum;
      const expected = computeBackupChecksum(rest as BackupWithoutChecksum);
      const a = Buffer.from(expected, "hex");
      const b = Buffer.from(checksum.value, "hex");
      if (a.length !== b.length || !timingSafeEqual(a, b))
        errors.push("checksum mismatch: envelope contents do not match its sha256 (corrupt or tampered)");
    } catch (e) {
      errors.push(`checksum could not be verified: ${e instanceof Error ? e.message : "canonicalisation failed"}`);
    }
  }

  if (errors.length) return fail();
  return { ok: true, backup: input as unknown as LedgerBackup, errors: [], warnings };
}

// ------------------------------------------------------- restore planning

export type RestoreAction =
  | "insert"
  | "skip_identical"
  /** Existing id known but its content was not supplied, so identity
   *  of content is unverified — still skipped, never overwritten. */
  | "skip_existing_unverified"
  | "conflict";

export type RestorePlanEntry = {
  kind: "decision" | "outcome";
  id: string; // decision id, or outcome key "decision_id:horizon"
  action: RestoreAction;
  reason: string;
};

export type RestorePlan = {
  ok: boolean;
  /** True when applying must not proceed: invalid backup, any
   *  conflict, invalid/duplicate existing rows, or orphan outcomes
   *  (outcome whose decision is not in the envelope). */
  blocked: boolean;
  /** The plan itself never writes. True means restoreLedgerBackup()
   *  may apply it if its own gates also pass (checksum-bound
   *  confirmation, durable store, complete existing read). False
   *  whenever blocked — including when orphan_outcomes > 0. */
  can_apply: boolean;
  dry_run: true;
  /** Outcomes in the envelope whose decision_id is not among the
   *  envelope's decisions. Any orphan blocks the plan. */
  orphan_outcomes: number;
  errors: string[];
  warnings: string[];
  entries: RestorePlanEntry[];
  summary: { insert: number; skip_identical: number; skip_existing_unverified: number; conflict: number };
  note: string;
};

export type ExistingLedger = {
  decisions?: DecisionRow[];
  outcomes?: OutcomeRow[];
  /** Id-only knowledge (e.g. from an id index): matches skip as
   *  unverified rather than identical, since content cannot be
   *  compared. Full rows are preferred — only they can surface a
   *  same-id/different-content conflict. */
  decision_ids?: string[];
  outcome_keys?: string[];
};

/** Dry-run diff of a backup against the existing ledger. Never
 *  mutates inputs, never overwrites: same id + same canonical
 *  content = skip, same id + different content = conflict, and any
 *  conflict blocks the whole plan (inserts are still listed for
 *  inspection, but can_apply is false). Orphan outcomes — decision
 *  absent from the envelope — also block the whole plan, even if
 *  that decision happens to exist in the target: the envelope must
 *  be self-contained evidence, so re-export with the decision
 *  included (or drop the outcome) before applying. */
export function restorePlan(backupInput: unknown, existing: ExistingLedger): RestorePlan {
  const note =
    "Dry-run plan: this plan writes nothing. Conflicts block the whole plan and are never overwritten silently; orphan outcomes block it too and are never applied silently. Resolving either is a manual, owner-approved decision. Applying is a separate owner-gated step (POST /api/ledger/restore, mode=apply with the checksum-bound confirmation).";
  const empty = { insert: 0, skip_identical: 0, skip_existing_unverified: 0, conflict: 0 };
  const validation = validateBackup(backupInput);
  if (!validation.ok)
    return {
      ok: false, blocked: true, can_apply: false, dry_run: true,
      orphan_outcomes: 0,
      errors: validation.errors, warnings: validation.warnings,
      entries: [], summary: empty, note,
    };
  const backup = validation.backup;
  const errors: string[] = [];
  const entries: RestorePlanEntry[] = [];

  const indexExisting = <T,>(
    rows: T[] | undefined,
    idOf: (row: T) => string | null,
    label: string,
  ): Map<string, string> => {
    const map = new Map<string, string>();
    for (const row of rows ?? []) {
      const id = idOf(row);
      if (!id) { errors.push(`existing ${label} row has no stable identity — cannot diff safely`); continue; }
      let canon: string;
      try { canon = canonicalJson(row); } catch {
        errors.push(`existing ${label} "${id}" is not canonicalisable — cannot diff safely`);
        continue;
      }
      const prior = map.get(id);
      if (prior !== undefined && prior !== canon)
        errors.push(`existing ${label} "${id}" appears twice with different content — resolve before any restore`);
      else map.set(id, canon);
    }
    return map;
  };

  const existingDecisions = indexExisting(existing.decisions,
    (r) => (isValidDecisionIdentity(r) ? r.id : null), "decision");
  const existingOutcomes = indexExisting(existing.outcomes,
    (r) => (isValidOutcomeIdentity(r) ? outcomeKey(r) : null), "outcome");
  const idOnlyDecisions = new Set(existing.decision_ids ?? []);
  const idOnlyOutcomes = new Set(existing.outcome_keys ?? []);

  const diff = <T,>(
    kind: "decision" | "outcome",
    rows: T[],
    idOf: (row: T) => string,
    existingRows: Map<string, string>,
    idOnly: Set<string>,
  ) => {
    for (const row of rows) {
      const id = idOf(row);
      const prior = existingRows.get(id);
      if (prior !== undefined) {
        entries.push(prior === canonicalJson(row)
          ? { kind, id, action: "skip_identical", reason: "already present with identical content" }
          : { kind, id, action: "conflict", reason: "same id, different content — never overwritten silently" });
      } else if (idOnly.has(id)) {
        entries.push({ kind, id, action: "skip_existing_unverified", reason: "id already present; content not supplied for comparison" });
      } else {
        entries.push({ kind, id, action: "insert", reason: "not present in existing ledger" });
      }
    }
  };
  diff("decision", backup.rows.decisions, (r) => r.id, existingDecisions, idOnlyDecisions);
  diff("outcome", backup.rows.outcomes, outcomeKey, existingOutcomes, idOnlyOutcomes);

  const summary = { ...empty };
  for (const e of entries) summary[e.action]++;
  const decisionIds = new Set(backup.rows.decisions.map((d) => d.id));
  const orphan_outcomes = backup.rows.outcomes
    .filter((o) => !decisionIds.has(o.decision_id)).length;
  const blocked = errors.length > 0 || summary.conflict > 0 || orphan_outcomes > 0;
  return {
    ok: errors.length === 0,
    blocked,
    can_apply: !blocked,
    dry_run: true,
    orphan_outcomes,
    errors,
    warnings: validation.warnings,
    entries,
    summary,
    note,
  };
}

// ---------------------------------------------------------- restore apply

/** Confirmation the owner must present to apply: bound to the exact
 *  envelope checksum they dry-ran, so approving one backup can never
 *  apply a different (e.g. swapped) one. Not a secret — the owner
 *  session at the route is the authorization; this is the explicit,
 *  per-backup consent. */
export function restoreApplyConfirmation(checksum: string): string {
  return `APPLY-RESTORE ${checksum}`;
}

export type RestoreReceipt = {
  ok: boolean;
  mode: "dry_run" | "apply";
  dry_run: boolean;
  /** True once any append was attempted (even if it then failed). */
  write_attempted: boolean;
  /** Deterministic per backup checksum: re-applying the same backup
   *  reports the same restore_id, so retries are recognisably the
   *  same restore, not a new one. Null for an invalid envelope. */
  restore_id: string | null;
  backup_checksum: string | null;
  /** Present on a dry-run that could be applied: the exact
   *  confirmation string an apply of this envelope requires. */
  apply_confirmation: string | null;
  store_mode: "durable" | "ephemeral";
  plan: RestorePlan;
  /** Apply-gate failures (plan blockers are in plan.errors/blocked). */
  blockers: string[];
  inserted: { decisions: number; outcomes: number };
  /** Appends the store reported as already-present (a concurrent
   *  writer won the race after planning). Content is still checked
   *  by post-apply verification — a different-content race fails. */
  skipped_duplicate: number;
  failed: { kind: "decision" | "outcome"; id: string; error: string }[];
  /** Inserts not attempted because an earlier append failed (apply
   *  stops instead of hammering a failing store). Re-applying the
   *  same backup resumes: already-inserted rows skip identical. */
  not_attempted: number;
  /** Post-apply re-read: every backup row present with identical
   *  canonical content. Null when nothing was applied. */
  verification: { checked: number; missing_or_mismatched: string[]; ok: boolean } | null;
  as_of: string;
  note: string;
};

type ExistingRead = {
  decisions: DecisionRow[];
  outcomes: OutcomeRow[];
  /** Reasons the existing-ledger read cannot support a safe apply:
   *  truncated beyond the caps (conflict detection would be
   *  incomplete), or corrupt/duplicate rows already present. */
  problems: string[];
};

async function readExistingForRestore(store: LedgerStore): Promise<ExistingRead> {
  const [dec, out] = await Promise.all([
    store.listDecisionsDetailed
      ? store.listDecisionsDetailed(LEDGER_BACKUP_MAX_DECISIONS + 1)
      : store.listDecisions(LEDGER_BACKUP_MAX_DECISIONS + 1)
          .then((rows) => ({ rows, scanned: rows.length, corrupt: 0, duplicates: 0 })),
    store.listOutcomesDetailed
      ? store.listOutcomesDetailed(LEDGER_BACKUP_MAX_OUTCOMES + 1)
      : store.listOutcomes(LEDGER_BACKUP_MAX_OUTCOMES + 1)
          .then((rows) => ({ rows, scanned: rows.length, corrupt: 0, duplicates: 0 })),
  ]);
  const problems: string[] = [];
  if (dec.scanned > LEDGER_BACKUP_MAX_DECISIONS || dec.rows.length > LEDGER_BACKUP_MAX_DECISIONS)
    problems.push(`existing decisions exceed the restore read cap (${LEDGER_BACKUP_MAX_DECISIONS}); conflict detection would be incomplete — apply blocked`);
  if (out.scanned > LEDGER_BACKUP_MAX_OUTCOMES || out.rows.length > LEDGER_BACKUP_MAX_OUTCOMES)
    problems.push(`existing outcomes exceed the restore read cap (${LEDGER_BACKUP_MAX_OUTCOMES}); conflict detection would be incomplete — apply blocked`);
  if (dec.corrupt + out.corrupt > 0)
    problems.push(`existing ledger has ${dec.corrupt + out.corrupt} corrupt row(s) in the read window — resolve before restoring into it`);
  if (dec.duplicates + out.duplicates > 0)
    problems.push(`existing ledger has ${dec.duplicates + out.duplicates} duplicate-identity row(s) in the read window — resolve before restoring into it`);
  return { decisions: dec.rows, outcomes: out.rows, problems };
}

const confirmationMatches = (given: string | undefined, expected: string): boolean => {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  // Byte lengths, not string lengths: a multibyte string of the same
  // character count must mismatch cleanly, not throw in timingSafeEqual.
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Dry-run (default) or apply a backup restore against a store.
 *
 *  Apply gates, all fail-closed and checked before any write:
 *  valid checksum-verified envelope, unblocked plan (no conflicts,
 *  no orphan outcomes, no unverified skips), complete/corrupt-free
 *  existing read, durable store (restoring into ephemeral memory
 *  that resets on cold start would fake a recovery), and the
 *  checksum-bound confirmation. Authorization (configured owner
 *  session) is the route's job — this function must only be called
 *  behind it for mode "apply".
 *
 *  Apply is insert-only and idempotent: decisions first, then
 *  outcomes; identical rows skip; the store's own id claim makes a
 *  retry or a concurrent apply a duplicate-skip, never a second
 *  copy; nothing is updated or deleted. On the first append failure
 *  it stops and reports not_attempted — re-applying the same backup
 *  resumes safely. After applying it re-reads the store and verifies
 *  every backup row is present byte-identical (canonical JSON), so a
 *  same-id/different-content race is reported, not hidden. */
export async function restoreLedgerBackup(input: {
  backup: unknown;
  store: LedgerStore;
  mode?: "dry_run" | "apply";
  confirmation?: string;
  now?: Date;
}): Promise<RestoreReceipt> {
  const mode = input.mode ?? "dry_run";
  const storeMode = input.store.health().mode;
  const base = {
    mode,
    dry_run: mode === "dry_run",
    write_attempted: false,
    inserted: { decisions: 0, outcomes: 0 },
    skipped_duplicate: 0,
    failed: [] as RestoreReceipt["failed"],
    not_attempted: 0,
    verification: null,
    as_of: (input.now ?? new Date()).toISOString(),
  };
  const validation = validateBackup(input.backup);
  if (!validation.ok) {
    const plan = restorePlan(input.backup, { decisions: [], outcomes: [] });
    return {
      ...base, ok: false, restore_id: null, backup_checksum: null,
      apply_confirmation: null, store_mode: storeMode, plan,
      blockers: ["backup envelope is invalid — nothing was written"],
      note: "Invalid backup: fix or re-export the envelope. Nothing was written.",
    };
  }
  const backup = validation.backup;
  const checksum = backup.checksum.value;
  const restoreId = `restore_${createHash("sha256").update(`ztt-ledger-restore:${checksum}`).digest("hex").slice(0, 32)}`;
  const expectedConfirmation = restoreApplyConfirmation(checksum);

  let existing: ExistingRead;
  try {
    existing = await readExistingForRestore(input.store);
  } catch {
    const plan = restorePlan(backup, { decisions: [], outcomes: [] });
    return {
      ...base, ok: false, restore_id: restoreId, backup_checksum: checksum,
      apply_confirmation: null, store_mode: storeMode,
      plan: { ...plan, ok: false, blocked: true, can_apply: false },
      blockers: ["existing ledger could not be read — cannot diff safely, nothing was written"],
      note: "Existing-ledger read failed (provider detail not exposed). Nothing was written; retry the dry-run.",
    };
  }
  const plan = restorePlan(backup, { decisions: existing.decisions, outcomes: existing.outcomes });

  const blockers: string[] = [...existing.problems];
  if (plan.blocked)
    blockers.push("restore plan is blocked (conflict, orphan outcome, or invalid existing rows) — see plan");
  if (plan.summary.skip_existing_unverified > 0)
    blockers.push("plan contains unverified skips — apply requires full existing rows for content comparison");
  if (mode === "apply") {
    if (storeMode !== "durable")
      blockers.push("store is ephemeral — restoring into memory that resets on cold start is not a recovery; provision durable storage first");
    if (!confirmationMatches(input.confirmation, expectedConfirmation))
      blockers.push("confirmation does not match this backup checksum — dry-run first, then apply with the exact apply_confirmation for this envelope");
  }

  if (mode === "dry_run") {
    const canApply = blockers.length === 0 && storeMode === "durable";
    return {
      ...base, ok: blockers.length === 0, restore_id: restoreId,
      backup_checksum: checksum,
      apply_confirmation: canApply ? expectedConfirmation : null,
      store_mode: storeMode, plan, blockers,
      note: canApply
        ? "Dry-run only: nothing was written. To apply this exact backup, re-send with mode \"apply\" and this apply_confirmation. Apply is insert-only and idempotent; re-applying the same backup inserts nothing twice."
        : "Dry-run only: nothing was written, and apply is currently blocked — see blockers (a durable store and an unblocked plan are required).",
    };
  }

  if (blockers.length > 0) {
    return {
      ...base, ok: false, restore_id: restoreId, backup_checksum: checksum,
      apply_confirmation: null, store_mode: storeMode, plan, blockers,
      note: "Apply refused before any write — see blockers. Nothing was written.",
    };
  }

  const insertIds = new Set(
    plan.entries.filter((e) => e.action === "insert").map((e) => `${e.kind}:${e.id}`));
  const queue: { kind: "decision" | "outcome"; id: string; row: DecisionRow | OutcomeRow }[] = [
    ...backup.rows.decisions
      .filter((r) => insertIds.has(`decision:${r.id}`))
      .map((row) => ({ kind: "decision" as const, id: row.id, row })),
    ...backup.rows.outcomes
      .filter((r) => insertIds.has(`outcome:${outcomeKey(r)}`))
      .map((row) => ({ kind: "outcome" as const, id: outcomeKey(row), row })),
  ];

  const receipt: RestoreReceipt = {
    ...base, ok: false, restore_id: restoreId, backup_checksum: checksum,
    apply_confirmation: null, store_mode: storeMode, plan, blockers: [],
    note: "",
  };
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    receipt.write_attempted = true;
    let result;
    try {
      result = item.kind === "decision"
        ? await input.store.appendDecision(item.row as DecisionRow)
        : await input.store.appendOutcome(item.row as OutcomeRow);
    } catch {
      result = { ok: false, error: "append threw (provider detail not exposed)" };
    }
    if (!result.ok) {
      receipt.failed.push({ kind: item.kind, id: item.id, error: result.error ?? "append failed" });
      receipt.not_attempted = queue.length - i - 1;
      break;
    }
    if (result.duplicate) receipt.skipped_duplicate++;
    else if (item.kind === "decision") receipt.inserted.decisions++;
    else receipt.inserted.outcomes++;
  }

  // Verify by re-reading, even after a partial failure: the receipt
  // must say exactly which backup rows are (not) in the store now.
  try {
    const after = await readExistingForRestore(input.store);
    const stored = new Map<string, string>();
    for (const r of after.decisions) stored.set(`decision:${r.id}`, canonicalJson(r));
    for (const r of after.outcomes) stored.set(`outcome:${outcomeKey(r)}`, canonicalJson(r));
    const missing: string[] = [];
    for (const r of backup.rows.decisions)
      if (stored.get(`decision:${r.id}`) !== canonicalJson(r)) missing.push(`decision:${r.id}`);
    for (const r of backup.rows.outcomes)
      if (stored.get(`outcome:${outcomeKey(r)}`) !== canonicalJson(r)) missing.push(`outcome:${outcomeKey(r)}`);
    // A post-apply read that now exceeds the caps is not a failure
    // when every backup row was found identical (restoring into a
    // near-cap ledger legitimately crosses it); corrupt/duplicate
    // rows appearing still are.
    const serious = after.problems.filter((p) => /corrupt|duplicate/.test(p));
    receipt.verification = {
      checked: backup.rows.decisions.length + backup.rows.outcomes.length,
      missing_or_mismatched: missing,
      ok: missing.length === 0 && serious.length === 0,
    };
    if (serious.length > 0) receipt.blockers.push(...serious);
  } catch {
    receipt.verification = {
      checked: backup.rows.decisions.length + backup.rows.outcomes.length,
      missing_or_mismatched: [],
      ok: false,
    };
    receipt.blockers.push("post-apply verification read failed — presence of restored rows is unconfirmed; re-run the dry-run to see what is present");
  }

  receipt.ok = receipt.failed.length === 0 && receipt.not_attempted === 0 &&
    receipt.verification?.ok === true;
  receipt.note = receipt.ok
    ? "Restore applied and verified: every backup row is present with identical content. Re-applying the same backup is a no-op (all rows skip identical). Save this receipt with the backup."
    : "Restore did not fully verify — see failed / not_attempted / verification. Rows already inserted stay inserted (insert-only, nothing overwritten); re-applying the same backup resumes idempotently and re-verifies.";
  return receipt;
}

// ------------------------------------------- schedule / off-site (design)

/** Proposed daily slot (UTC), after the 07:00 scan and 07:30 outcome
 *  marking crons, so the backup includes that day's marks. Design
 *  only: no cron entry exists for it and adding one is an owner
 *  decision once an off-site destination is provisioned. */
export const LEDGER_BACKUP_PROPOSED_CRON = "15 8 * * *";

export type LedgerBackupDestination = "s3_compatible" | "vercel_blob" | "owner_download";

export type LedgerBackupSchedule = {
  /** Owner intent from env; default false. */
  enabled: boolean;
  /** Always false today: no upload adapter or cron wiring exists, so
   *  nothing may claim a scheduled/off-site backup is running. */
  can_run: false;
  cron: typeof LEDGER_BACKUP_PROPOSED_CRON;
  destination: LedgerBackupDestination | null;
  config_error: string | null;
  blockers: string[];
  retention: typeof LEDGER_BACKUP_RETENTION;
  note: string;
};

/** Parse the schedule/off-site design config, fail-closed: unset =
 *  disabled; only the exact string "true" enables intent; any other
 *  value, or an unknown destination, is a config_error and stays
 *  disabled. Destination is a kind only — URLs/credentials are never
 *  read here, so this descriptor is safe to expose. Even enabled +
 *  destination set cannot run: provisioning the destination, adding
 *  an upload adapter, wiring the cron, and a first verified off-site
 *  copy + dry-run restore are owner-approved follow-ups. */
export function resolveLedgerBackupSchedule(
  env: Record<string, string | undefined> = process.env,
): LedgerBackupSchedule {
  const rawEnabled = env.LEDGER_BACKUP_SCHEDULE_ENABLED?.trim();
  const rawDestination = env.LEDGER_BACKUP_OFFSITE_DESTINATION?.trim();
  const destinations: LedgerBackupDestination[] = ["s3_compatible", "vercel_blob", "owner_download"];
  let configError: string | null = null;
  if (rawEnabled !== undefined && rawEnabled !== "" && rawEnabled !== "true" && rawEnabled !== "false")
    configError = "LEDGER_BACKUP_SCHEDULE_ENABLED must be \"true\" or \"false\" (unset = disabled); failing closed to disabled";
  const destination = destinations.find((d) => d === rawDestination) ?? null;
  if (rawDestination && !destination)
    configError = `LEDGER_BACKUP_OFFSITE_DESTINATION must be one of ${destinations.join(", ")}; failing closed to disabled`;
  const enabled = rawEnabled === "true" && configError === null;
  const blockers: string[] = [];
  if (!enabled) blockers.push("scheduled backup is not enabled (LEDGER_BACKUP_SCHEDULE_ENABLED is not \"true\")");
  if (!destination) blockers.push("no off-site destination kind configured (LEDGER_BACKUP_OFFSITE_DESTINATION)");
  if (destination === "owner_download")
    blockers.push("owner_download is the manual export path, not an automated off-site destination");
  blockers.push("no upload adapter is implemented and no cron entry is wired — provisioning a destination and approving the adapter/cron are owner decisions");
  blockers.push("first off-site copy must be checksum-verified and dry-run-restored before the schedule is trusted");
  return {
    enabled,
    can_run: false,
    cron: LEDGER_BACKUP_PROPOSED_CRON,
    destination,
    config_error: configError,
    blockers,
    retention: LEDGER_BACKUP_RETENTION,
    note: "Design descriptor only: this code schedules nothing, uploads nothing, and deletes nothing. Manual owner export (GET /api/ledger/export?format=backup) remains the backup path until the blockers are cleared.",
  };
}

/** Deterministic, idempotent off-site object key for a backup:
 *  the same envelope always maps to the same key (re-upload is a
 *  no-op overwrite of identical bytes), and different content can
 *  never collide under one key because the checksum is in the name. */
export function backupObjectKey(backup: Pick<LedgerBackup, "exported_at" | "checksum">): string {
  if (!isIsoDateTime(backup.exported_at))
    throw new Error("backupObjectKey: exported_at must be an ISO date-time");
  if (!/^[0-9a-f]{64}$/.test(backup.checksum?.value ?? ""))
    throw new Error("backupObjectKey: checksum.value must be 64-char lowercase hex");
  const day = backup.exported_at.slice(0, 10).replaceAll("-", "/");
  return `ztt-ledger-backup/${day}/ztt-ledger-backup-${backup.checksum.value}.json`;
}

export type BackupCopyMeta = {
  id: string;
  created_at: string;
  checksum_verified: boolean;
  location: string;
};

/** Retention *plan* over backup-copy metadata (grandfather-father-son:
 *  newest verified copy per day/week/month bucket, bounded by
 *  LEDGER_BACKUP_RETENTION). Pure and delete-nothing: it only lists
 *  prune candidates for an owner/approved job to act on. Safety
 *  rails: unverified, malformed, or future-dated copies are never
 *  prune candidates (investigate them manually); the newest verified
 *  copy is always kept; and candidates are pulled back into keep
 *  until at least min_verified_copies verified copies in at least
 *  that many distinct locations would remain. */
export function planBackupRetention(
  copies: BackupCopyMeta[],
  now: Date = new Date(),
): { keep: string[]; prune_candidates: string[]; note: string } {
  const note =
    "Plan only: nothing is deleted here. Prune candidates are verified copies outside the daily/weekly/monthly keep buckets; unverified or malformed copies are kept for manual investigation, and the last verified copies across locations are never candidates.";
  const keep = new Set<string>();
  const verified: { copy: BackupCopyMeta; at: number }[] = [];
  for (const copy of copies) {
    const at = isIsoDateTime(copy?.created_at) ? Date.parse(copy.created_at) : Number.NaN;
    if (!copy?.id || !copy.checksum_verified || Number.isNaN(at) || at > now.getTime() ||
        typeof copy.location !== "string" || !copy.location) {
      if (copy?.id) keep.add(copy.id);
      continue;
    }
    verified.push({ copy, at });
  }
  verified.sort((a, b) => b.at - a.at || a.copy.id.localeCompare(b.copy.id));
  if (verified.length > 0) keep.add(verified[0].copy.id);

  const bucketOf = (at: number, kind: "day" | "week" | "month"): string => {
    const d = new Date(at);
    if (kind === "day") return d.toISOString().slice(0, 10);
    if (kind === "month") return d.toISOString().slice(0, 7);
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    return monday.toISOString().slice(0, 10);
  };
  const limits = [
    ["day", LEDGER_BACKUP_RETENTION.daily_keep],
    ["week", LEDGER_BACKUP_RETENTION.weekly_keep],
    ["month", LEDGER_BACKUP_RETENTION.monthly_keep],
  ] as const;
  for (const [kind, limit] of limits) {
    const seenBuckets = new Set<string>();
    for (const { copy, at } of verified) {
      const bucket = bucketOf(at, kind);
      if (seenBuckets.has(bucket)) continue;
      seenBuckets.add(bucket);
      if (seenBuckets.size <= limit) keep.add(copy.id);
    }
  }

  let prune = verified.filter(({ copy }) => !keep.has(copy.id));
  // Pull newest candidates back until the verified-copy floor holds
  // across distinct locations.
  const floorHolds = () => {
    const keptVerified = verified.filter(({ copy }) => keep.has(copy.id));
    return keptVerified.length >= LEDGER_BACKUP_RETENTION.min_verified_copies &&
      new Set(keptVerified.map(({ copy }) => copy.location)).size >=
        LEDGER_BACKUP_RETENTION.min_verified_copies;
  };
  while (prune.length > 0 && !floorHolds()) {
    keep.add(prune[0].copy.id);
    prune = prune.slice(1);
  }
  return {
    keep: copies.map((c) => c.id).filter((id) => keep.has(id)),
    prune_candidates: prune.map(({ copy }) => copy.id),
    note,
  };
}
