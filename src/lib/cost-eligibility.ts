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

// Primary-reason precedence for incomplete rows: the most fundamental
// blocker first (a garbage amount or unknown category makes every
// downstream unknown moot; an excluded kind is a deliberate gate, not
// missing data; missing currency precedes CFD commission/overnight,
// which costs.ts reports together for CFD-style categories).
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

/** Re-key a count map in sorted key order for deterministic output. */
function sortedCounts<T extends string>(
  counts: Partial<Record<T, number>>,
): Partial<Record<T, number>> {
  const out: Partial<Record<T, number>> = {};
  for (const key of (Object.keys(counts) as T[]).sort()) out[key] = counts[key];
  return out;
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
    const category =
      typeof row.category === "string" && row.category.trim()
        ? row.category.trim().toLowerCase()
        : "unknown";
    const cost = estimateCosts({
      category: typeof row.category === "string" ? row.category : "",
      kind: row.kind ?? null,
      symbol: typeof row.symbol === "string" ? row.symbol : "",
      currency: row.currency ?? null,
      amountEur,
    });
    const reason = primaryReason(cost);

    let cat = byCategory.get(category);
    if (!cat) byCategory.set(category, (cat = emptyCategory()));
    cat.total += 1;
    bump(cat.by_reason, reason);
    bump(byReason, reason);
    if (cost.complete) {
      complete += 1;
      cat.complete += 1;
      const bps = cost.round_trip_bps_exact ?? cost.round_trip_bps;
      if (bps != null && Number.isFinite(bps)) completeBps.push(bps);
    } else {
      cat.incomplete += 1;
    }
    if (reason === "eligible") {
      eligible += 1;
      cat.eligible += 1;
      const symbol = typeof row.symbol === "string" ? row.symbol.trim().toUpperCase() : "";
      if (symbol) eligibleSymbols.add(symbol);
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

  const by_category: Record<string, CostEligibilityCategoryCounts> = {};
  for (const key of [...byCategory.keys()].sort()) {
    const cat = byCategory.get(key) as CostEligibilityCategoryCounts;
    cat.by_reason = sortedCounts(cat.by_reason);
    by_category[key] = cat;
  }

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
