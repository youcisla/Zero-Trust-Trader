// Eligible-universe cost summary (PERF-07 remainder: publish the
// BUY-eligible subset count). Pure: the caller supplies the universe
// rows; this module fetches nothing and invents nothing — in
// particular it never infers an instrument currency from a symbol
// suffix. A row without a currency is incomplete, exactly as in
// costs.ts, and counts as ineligible (fail closed).
//
// HONESTY: the underlying fee schedule is UNVERIFIED (secondary
// source, see costs.ts header). Every summary therefore carries
// schedule_verified: false. "Eligible" means only "passes the
// estimated-cost gate at the measurement notional under that
// unverified schedule" — not tradable, not profitable, not advice.
// Verifying the schedule against eToro FR remains open (PERF-07);
// this module does not close that remainder.

import {
  COST_GATE_MAX_BPS,
  COST_SCHEDULE_VERSION,
  MEASUREMENT_NOTIONAL_EUR,
  costGatePasses,
  estimateCosts,
  type CostBreakdown,
} from "./costs";

export type CostEligibilityInstrument = {
  symbol: string;
  category: string;
  kind?: string | null;
  /** Instrument currency from the price source; null/missing = unknown. */
  currency?: string | null;
};

/** One primary reason per row, so by_reason counts sum to total. */
export type CostEligibilityReason =
  | "eligible"
  | "over_cost_gate"
  | "invalid_amount"
  | "symbol_unknown"
  | "category_unknown"
  | "kind_excluded"
  | "kind_unknown"
  | "currency_unknown"
  | "currency_invalid"
  | "commission_unknown_cfd_or_non_tradable"
  | "overnight_unknown"
  | "amount_overflow"
  | "incomplete_unknown";

export type CostEligibilityCategoryCounts = {
  total: number;
  eligible: number;
  ineligible: number;
  complete: number;
  incomplete: number;
  over_cost_gate: number;
  by_reason: Partial<Record<CostEligibilityReason, number>>;
};

export type CostEligibilitySummary = {
  schedule_version: string;
  /** Always false until the schedule is verified against eToro FR. */
  schedule_verified: false;
  schedule_status: "unverified_secondary_source";
  gate_max_bps: number;
  /** Notional every row was priced at; null if the amount was invalid. */
  measurement_notional_eur: number | null;
  total: number;
  eligible: number;
  ineligible: number;
  complete: number;
  incomplete: number;
  over_cost_gate: number;
  /** eligible / total; null for an empty universe (never 0/0 as 0). */
  eligible_share: number | null;
  by_category: Record<string, CostEligibilityCategoryCounts>;
  /** Primary reason per row; counts sum to total. */
  by_reason: Partial<Record<CostEligibilityReason, number>>;
  /** Sorted, de-duplicated symbols that passed the estimated-cost gate. */
  eligible_symbols: string[];
  /** Exact round-trip bps over complete rows only; nulls when none. */
  complete_cost_bps: {
    count: number;
    min: number | null;
    median: number | null;
    max: number | null;
  };
  assumptions: string[];
  label: string;
};

// The only kinds that exist (universe.ts InstrumentKind, mirrored in
// costs.ts EXCLUDED_KINDS — all four are investability-excluded).
// Absent/null kind = plain instrument. Anything else present — a
// non-string, an empty string, an unrecognised label — is garbage
// identity data and must fail closed as kind_unknown: costs.ts alone
// would collapse a non-string/empty kind to null (plain) and let the
// row count eligible. Set lookup, so prototype keys ("constructor",
// "__proto__") cannot resolve through Object.prototype either.
// Symbol identity shape: like risk-concentration's SYMBOL_SHAPE
// (trimmed, uppercased, <=32 chars, ticker charset), extended with
// the Yahoo forms the real universe carries — leading "^" for
// indices (^GSPC) and "=" for forex/futures (EURUSD=X, GC=F) — so
// every catalogue symbol passes while "__proto__" (leading
// underscore), emails ("@"), markup, spaces and over-length garbage
// fail closed as symbol_unknown: never eligible, never complete,
// never echoed into eligible_symbols.
const SYMBOL_SHAPE = /^[A-Z0-9^][A-Z0-9._:/=-]{0,31}$/;
// Prototype keys that happen to be ticker-shaped are still not
// identities (no catalogue symbol is one); reject them explicitly.
const PROTOTYPE_SYMBOLS = new Set(["__PROTO__", "CONSTRUCTOR", "PROTOTYPE"]);

// Category keys are echoed as by_category keys, so the echo is
// bounded to a short label charset; anything else (email, markup,
// prose, over-length) collapses to "unknown" instead of riding
// into the published summary. "__proto__"/"constructor" stay valid
// bounded labels and remain own keys (fromEntries below), not
// prototype pollution.
const CATEGORY_KEY_SHAPE = /^[a-z_][a-z0-9_-]{0,31}$/;

const KNOWN_KINDS = new Set([
  "meme-coin", "leveraged-inverse-vol-etf", "yield", "volatility-index",
]);

// Primary-reason precedence for incomplete rows: the most fundamental
// blocker first (a garbage amount or unknown category makes every
// downstream unknown moot; an excluded kind is a deliberate gate, not
// missing data; missing currency precedes CFD commission/overnight,
// which costs.ts reports together for CFD-style categories). A missing
// symbol precedes all row-level reasons (no identity to price) but not
// invalid_amount, which is a caller/config error affecting every row.
const INCOMPLETE_PRECEDENCE: [assumption: string, reason: CostEligibilityReason][] = [
  ["amount_invalid", "invalid_amount"],
  ["category_unknown", "category_unknown"],
  ["kind_excluded_by_investability_gate", "kind_excluded"],
  ["kind_unknown", "kind_unknown"],
  ["currency_unknown", "currency_unknown"],
  ["currency_invalid", "currency_invalid"],
  ["amount_overflow", "amount_overflow"],
  ["cfd_or_non_tradable_commission_unknown", "commission_unknown_cfd_or_non_tradable"],
  ["overnight_unknown", "overnight_unknown"],
];

function primaryReason(cost: CostBreakdown): CostEligibilityReason {
  if (costGatePasses(cost)) return "eligible";
  if (cost.complete) return "over_cost_gate";
  for (const [assumption, reason] of INCOMPLETE_PRECEDENCE) {
    if (cost.assumptions.includes(assumption)) return reason;
  }
  return "incomplete_unknown";
}

const emptyCategory = (): CostEligibilityCategoryCounts => ({
  total: 0, eligible: 0, ineligible: 0, complete: 0, incomplete: 0,
  over_cost_gate: 0, by_reason: {},
});

function bump(
  counts: Partial<Record<CostEligibilityReason, number>>,
  reason: CostEligibilityReason,
): void {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

/** Re-key a count map in sorted key order for deterministic output.
 *  fromEntries (not assignment) so a "__proto__" key becomes an own
 *  property instead of silently setting the object's prototype. */
function sortedCounts<T extends string>(
  counts: Partial<Record<T, number>>,
): Partial<Record<T, number>> {
  return Object.fromEntries(
    (Object.keys(counts) as T[]).sort().map((key) => [key, counts[key]]),
  ) as Partial<Record<T, number>>;
}

export function summarizeCostEligibility(
  instruments: readonly CostEligibilityInstrument[],
  options: { amountEur?: number } = {},
): CostEligibilitySummary {
  const amountEur = options.amountEur ?? MEASUREMENT_NOTIONAL_EUR;
  const amountValid =
    typeof amountEur === "number" && Number.isFinite(amountEur) && amountEur > 0;
  // Runtime-defensive like costs.ts: a non-array or null rows must not
  // crash a publisher; they count as unknown/ineligible, never eligible.
  const rows: readonly unknown[] = Array.isArray(instruments) ? instruments : [];

  const byCategory = new Map<string, CostEligibilityCategoryCounts>();
  const byReason: Partial<Record<CostEligibilityReason, number>> = {};
  const eligibleSymbols = new Set<string>();
  const completeBps: number[] = [];
  let eligible = 0, complete = 0, overGate = 0;

  for (const raw of rows) {
    const row = (raw ?? {}) as Partial<CostEligibilityInstrument>;
    const rawCategory =
      typeof row.category === "string" ? row.category.trim().toLowerCase() : "";
    const category = CATEGORY_KEY_SHAPE.test(rawCategory) ? rawCategory : "unknown";
    // Identity validation costs.ts does not do (Sprint 6 P1): a row
    // with no symbol, a symbol off the ticker shape, or a
    // present-but-unrecognised kind is garbage and fails closed —
    // never eligible, never complete, no bps stats, never echoed.
    const rawSymbol = typeof row.symbol === "string" ? row.symbol.trim().toUpperCase() : "";
    const symbol =
      SYMBOL_SHAPE.test(rawSymbol) && !PROTOTYPE_SYMBOLS.has(rawSymbol) ? rawSymbol : "";
    const kindKnown =
      row.kind == null ||
      (typeof row.kind === "string" && KNOWN_KINDS.has(row.kind.trim().toLowerCase()));
    const cost = estimateCosts({
      category: typeof row.category === "string" ? row.category : "",
      // Garbage kind is fed through as an unknown kind so costs.ts
      // marks the breakdown incomplete with kind_unknown, instead of
      // collapsing it to a plain instrument.
      kind: kindKnown ? (row.kind ?? null) : "__unknown_kind__",
      symbol,
      currency: row.currency ?? null,
      amountEur,
    });
    let reason = primaryReason(cost);
    if (!symbol && reason !== "invalid_amount") reason = "symbol_unknown";
    const rowComplete = cost.complete && symbol.length > 0;

    let cat = byCategory.get(category);
    if (!cat) byCategory.set(category, (cat = emptyCategory()));
    cat.total += 1;
    bump(cat.by_reason, reason);
    bump(byReason, reason);
    if (rowComplete) {
      complete += 1;
      cat.complete += 1;
      const bps = cost.round_trip_bps_exact ?? cost.round_trip_bps;
      if (bps != null && Number.isFinite(bps)) completeBps.push(bps);
    } else {
      cat.incomplete += 1;
    }
    if (reason === "eligible") {
      // Eligible implies a non-empty symbol (symbol_unknown above).
      eligible += 1;
      cat.eligible += 1;
      eligibleSymbols.add(symbol); // already normalised + shape-valid
    } else {
      cat.ineligible += 1;
      if (reason === "over_cost_gate") {
        overGate += 1;
        cat.over_cost_gate += 1;
      }
    }
  }

  const total = rows.length;
  completeBps.sort((a, b) => a - b);
  const mid = Math.floor(completeBps.length / 2);
  const median =
    completeBps.length === 0
      ? null
      : completeBps.length % 2 === 1
        ? completeBps[mid]
        : (completeBps[mid - 1] + completeBps[mid]) / 2;

  // fromEntries: a "__proto__" category must be an own key in the
  // published summary, not a prototype mutation that vanishes from JSON.
  const by_category = Object.fromEntries(
    [...byCategory.keys()].sort().map((key) => {
      const cat = byCategory.get(key) as CostEligibilityCategoryCounts;
      cat.by_reason = sortedCounts(cat.by_reason);
      return [key, cat];
    }),
  ) as Record<string, CostEligibilityCategoryCounts>;

  return {
    schedule_version: COST_SCHEDULE_VERSION,
    schedule_verified: false,
    schedule_status: "unverified_secondary_source",
    gate_max_bps: COST_GATE_MAX_BPS,
    measurement_notional_eur: amountValid ? amountEur : null,
    total,
    eligible,
    ineligible: total - eligible,
    complete,
    incomplete: total - complete,
    over_cost_gate: overGate,
    eligible_share: total === 0 ? null : eligible / total,
    by_category,
    by_reason: sortedCounts(byReason),
    eligible_symbols: [...eligibleSymbols].sort(),
    complete_cost_bps: {
      count: completeBps.length,
      min: completeBps.length ? completeBps[0] : null,
      median,
      max: completeBps.length ? completeBps[completeBps.length - 1] : null,
    },
    assumptions: [
      "schedule_unverified_secondary_source",
      "currency_never_inferred_from_symbol",
      "eligible_means_passes_estimated_cost_gate_only",
      "duplicate_rows_counted_as_supplied",
    ],
    label:
      "Share of the supplied universe passing the estimated-cost gate " +
      "under an unverified fee schedule — not a tradability or profit claim.",
  };
}
