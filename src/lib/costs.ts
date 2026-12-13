// Cost model for the measurement ledger (Swarm 2, bot-logic.md §5).
//
// LABELLED ESTIMATE, NOT A VERIFIED FEE SCHEDULE. Values come from
// secondary summaries of eToro fees (see bot-logic.md §10) and have NOT
// been verified against eToro's own fees page or the owner's account.
// Every breakdown therefore carries the assumption flag
// "schedule_unverified_secondary_source". Verify before trusting the
// gate as anything more than a measurement hurdle.
//
// Cost gate (pre-registered, gate_set_version in ledger.ts): passes iff
//   complete AND round_trip_bps <= COST_GATE_MAX_BPS (150)
// computed at the EUR 1,000 measurement notional (adjudication Q1(c):
// record both the actual paper amount and EUR 1,000, gate on EUR 1,000,
// display both — at EUR 50 fixed fees alone are ~400 bps for a stock,
// which would silently make BUY unreachable and leave the ledger with
// no BUY cohort to measure).
// Jev hurdle: p must exceed max(0.55, 0.5 + round_trip_frac / 0.10),
// derived from Jev's "+5% in 30 days" event under a symmetric ±5%
// simplification (labelled wherever shown). Never below 0.55.
//
// Tax is EXCLUDED from round-trip cost: French PFU applies to realised
// gains only, never to notional. Outcomes are pre-tax.

export const COST_SCHEDULE_VERSION = "etoro-fr-estimate-2026-12-v1";
export const COST_GATE_MAX_BPS = 150;
export const MEASUREMENT_NOTIONAL_EUR = 1000;

export type CostBreakdown = {
  schedule_version: string;
  /** Notional this breakdown was computed at. null = invalid amount
   *  rejected (FIN-05) — never echo NaN/Infinity/negative as a notional. */
  amount_eur: number | null;
  /** Fixed + percentage commission, round trip. null = unknown. */
  commission_eur: number | null;
  /** FX conversion round trip; 0 for EUR instruments, null if currency unknown. */
  fx_conversion_eur: number | null;
  /** Assumed spread stress (Yahoo gives no bid/ask — labelled assumption).
   *  null when the amount is invalid or the category is unknown. */
  spread_stress_eur: number | null;
  /** Assumed slippage stress = half the spread bucket. */
  slippage_stress_eur: number | null;
  /** 0 for unleveraged spot; null = CFD overnight unknown. */
  overnight_eur: number | null;
  /** null if any required part is unknown. */
  round_trip_eur: number | null;
  /** Display bps, rounded. The gate uses round_trip_bps_exact. */
  round_trip_bps: number | null;
  /** Unrounded bps (FIN-04): a true 150.4 bps must not round to 150
   *  and pass a 150 bps gate. Optional for rows written earlier. */
  round_trip_bps_exact?: number | null;
  /** false => the cost gate cannot pass (fail closed for BUY). */
  complete: boolean;
  assumptions: string[];
  /** Plain-language label for UI rows. */
  label: string;
};

export type CostInput = {
  category: string;
  kind?: string | null;
  symbol: string;
  /** Instrument currency from the price source; null = unknown => incomplete. */
  currency: string | null;
  amountEur: number;
};

// Cent-rounding only where cents are representable; Math.round(n*100)
// overflows to Infinity for huge finite n (FIN-05).
const round2 = (n: number) => (Math.abs(n) >= 1e13 ? n : Math.round(n * 100) / 100);

const KNOWN_CATEGORIES = new Set([
  "companies", "etfs", "crypto", "indices", "forex", "commodities", "bonds",
]);
/** Kinds the investability gate excludes from BUY. Their true cost
 *  (decay, funding, rug/liquidity) is not in this schedule, so the
 *  breakdown must be incomplete — a leveraged ETF must not price like
 *  a plain ETF and pass the cost gate on its own (FIN-05). */
const EXCLUDED_KINDS = new Set([
  "meme-coin", "leveraged-inverse-vol-etf", "yield", "volatility-index",
]);

/** Spread-stress bucket in bps (round trip). Labelled assumption.
 *  null for an unknown category: no bucket is invented for a class
 *  this schedule does not know. */
function spreadStressBps(category: string, symbol: string): number | null {
  if (category === "crypto") {
    return symbol === "BTC-USD" || symbol === "ETH-USD" ? 20 : 100;
  }
  if (category === "etfs") return 10;
  if (category === "companies") {
    // Liquid large listings get the tight bucket; everything else wider.
    // Suffix exchanges (.PA/.DE/.L…) are treated as "other company".
    return /^[A-Z]{1,5}$/.test(symbol) ? 10 : 30;
  }
  if (KNOWN_CATEGORIES.has(category)) return 30;
  return null;
}

/** A currency is only trusted as a 3-letter code. Anything else
 *  (empty, "EURO", a number at runtime) is unknown, not "non-EUR":
 *  charging FX on garbage would fabricate a complete breakdown. */
function normaliseCurrency(currency: unknown): string | null {
  if (typeof currency !== "string") return null;
  const c = currency.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : null;
}

const finiteOrNull = (n: number | null): number | null =>
  n != null && Number.isFinite(n) && n >= 0 ? round2(n) : null;

export function estimateCosts(input: CostInput): CostBreakdown {
  // Runtime-defensive normalisation (FIN-05): callers are typed, but a
  // mis-cased category or garbage currency must fail closed, not crash
  // or silently price as a different class.
  const category = typeof input.category === "string" ? input.category.trim().toLowerCase() : "";
  const kind =
    typeof input.kind === "string" && input.kind.trim() ? input.kind.trim().toLowerCase() : null;
  const symbol = typeof input.symbol === "string" ? input.symbol.trim().toUpperCase() : "";
  const amountEur = input.amountEur;
  const amountValid = typeof amountEur === "number" && Number.isFinite(amountEur) && amountEur > 0;
  const currency = normaliseCurrency(input.currency);
  const knownCategory = KNOWN_CATEGORIES.has(category);
  const excludedKind = kind != null && EXCLUDED_KINDS.has(kind);
  const unknownKind = kind != null && !excludedKind;

  const assumptions: string[] = [
    "schedule_unverified_secondary_source",
    "eur_account_assumed",
    "spread_and_slippage_are_stress_assumptions_not_observed",
    "tax_excluded_applies_to_gains_only",
  ];
  if (!amountValid) assumptions.push("amount_invalid");
  if (!knownCategory) assumptions.push("category_unknown");
  if (excludedKind) assumptions.push("kind_excluded_by_investability_gate");
  if (unknownKind) assumptions.push("kind_unknown");
  if (currency == null)
    assumptions.push(input.currency == null ? "currency_unknown" : "currency_invalid");

  // No component is computed from an invalid amount: a negative or
  // NaN notional must not yield negative/NaN "costs" that serialise
  // as nulls under a number type.
  const at = (n: number | null): number | null => (amountValid ? n : null);

  // Commission (round trip). null = we do not know => incomplete.
  let commission: number | null;
  if (category === "companies") {
    commission = 2; // ~$1 open + $1 close, treated as EUR 1 each (approx flag)
    assumptions.push("fixed_fee_eur_approx");
  } else if (category === "etfs") {
    commission = 0;
  } else if (category === "crypto") {
    commission = amountValid ? amountEur * 0.02 : null; // 1% open + 1% close (estimate)
  } else {
    // indices / forex / commodities / bonds / unknown: CFD-style or not
    // tradable as shown; commission + overnight unknown in this schedule.
    commission = null;
    if (knownCategory) assumptions.push("cfd_or_non_tradable_commission_unknown");
  }
  commission = at(commission);

  // FX conversion: 0.75% each way when instrument currency != EUR
  // (estimate, EUR account assumed). Unknown currency => incomplete.
  const fx: number | null = !amountValid || currency == null
    ? null
    : currency === "EUR"
      ? 0
      : amountEur * 0.015;

  // Overnight: 0 for unleveraged spot categories; unknown for CFD
  // categories and for excluded kinds (decay/funding not modelled).
  const overnight: number | null = at(
    !excludedKind && (category === "companies" || category === "etfs" || category === "crypto")
      ? 0
      : null,
  );
  if (overnight == null && amountValid) assumptions.push("overnight_unknown");

  const spreadBps = spreadStressBps(category, symbol);
  const spread = amountValid && spreadBps != null ? amountEur * (spreadBps / 10_000) : null;
  const slippage = spread == null ? null : spread / 2;

  const parts = [commission, fx, overnight, spread, slippage];
  // Overflow (absurd notional) is incomplete, never Infinity-as-cost.
  const overflow = parts.some((n) => n != null && !Number.isFinite(n));
  if (overflow) assumptions.push("amount_overflow");
  const complete =
    amountValid && knownCategory && !excludedKind && !unknownKind && !overflow &&
    parts.every((n) => n != null);
  const roundTrip = complete ? parts.reduce((a, b) => a + (b as number), 0) : null;
  const roundTripFinite = roundTrip != null && Number.isFinite(roundTrip) ? roundTrip : null;

  return {
    schedule_version: COST_SCHEDULE_VERSION,
    amount_eur: amountValid ? amountEur : null,
    commission_eur: finiteOrNull(commission),
    fx_conversion_eur: finiteOrNull(fx),
    spread_stress_eur: finiteOrNull(spread),
    slippage_stress_eur: finiteOrNull(slippage),
    overnight_eur: finiteOrNull(overnight),
    round_trip_eur: finiteOrNull(roundTripFinite),
    round_trip_bps:
      roundTripFinite == null ? null : Math.round((roundTripFinite / amountEur) * 10_000),
    round_trip_bps_exact:
      roundTripFinite == null ? null : (roundTripFinite / amountEur) * 10_000,
    complete: complete && roundTripFinite != null,
    assumptions,
    label:
      "Estimated round-trip cost (unverified fee schedule + assumed spread stress; tax on gains not included)",
  };
}

/** Cost gate at the measurement notional. Incomplete => fail (closed).
 *  A corrupt/forged breakdown (negative bps, missing round-trip total,
 *  invalid notional) also fails: `complete: true` alone is not proof. */
export function costGatePasses(cost: CostBreakdown): boolean {
  const bps = cost.round_trip_bps_exact ?? cost.round_trip_bps;
  return (
    cost.complete &&
    cost.amount_eur != null && Number.isFinite(cost.amount_eur) && cost.amount_eur > 0 &&
    cost.round_trip_eur != null && Number.isFinite(cost.round_trip_eur) && cost.round_trip_eur >= 0 &&
    bps != null && Number.isFinite(bps) && bps >= 0 && bps <= COST_GATE_MAX_BPS
  );
}

/** Jev probability floor given round-trip cost fraction (see header).
 *  null (cost unknown) keeps the documented 0.55 floor — the cost gate
 *  itself blocks BUY then. An *invalid* fraction (NaN/Infinity/
 *  negative) is different: fail closed at 1, unreachable. */
export function jevPMin(roundTripFrac: number | null): number {
  if (roundTripFrac == null) return 0.55;
  if (!Number.isFinite(roundTripFrac) || roundTripFrac < 0) return 1;
  // Clamp to 1: a floor above 1 is not a probability (FIN-05). At the
  // clamp the gate is effectively unreachable, which is the truth.
  return Math.min(1, Math.max(0.55, 0.5 + roundTripFrac / 0.1));
}

export function costPlainReason(cost: CostBreakdown, paperCost: CostBreakdown): string {
  const bps = cost.round_trip_bps_exact ?? cost.round_trip_bps;
  if (!cost.complete || bps == null || !Number.isFinite(bps) || bps < 0 || cost.amount_eur == null) {
    return "We cannot estimate the full cost of trading this (some fees are unknown), so the bot will not suggest buying it.";
  }
  const pct = (bps / 100).toFixed(2);
  const paper =
    paperCost.round_trip_eur != null && Number.isFinite(paperCost.round_trip_eur) &&
    paperCost.round_trip_eur >= 0 && paperCost.amount_eur != null
      ? ` At your €${paperCost.amount_eur} paper amount that is about €${paperCost.round_trip_eur.toFixed(2)} estimated.`
      : "";
  if (costGatePasses(cost)) {
    return `Estimated trading costs are about ${pct}% round trip at the €${cost.amount_eur} measurement size — under the ${(COST_GATE_MAX_BPS / 100).toFixed(1)}% limit.${paper} Fees are estimates, not verified.`;
  }
  return `Estimated trading costs are about ${pct}% round trip at the €${cost.amount_eur} measurement size — over the ${(COST_GATE_MAX_BPS / 100).toFixed(1)}% limit, so a buy would need an implausibly strong move just to break even.${paper} Fees are estimates, not verified.`;
}
