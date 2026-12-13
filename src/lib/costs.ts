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
  /** Notional this breakdown was computed at. */
  amount_eur: number;
  /** Fixed + percentage commission, round trip. null = unknown. */
  commission_eur: number | null;
  /** FX conversion round trip; 0 for EUR instruments, null if currency unknown. */
  fx_conversion_eur: number | null;
  /** Assumed spread stress (Yahoo gives no bid/ask — labelled assumption). */
  spread_stress_eur: number;
  /** Assumed slippage stress = half the spread bucket. */
  slippage_stress_eur: number;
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

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Spread-stress bucket in bps (round trip). Labelled assumption. */
function spreadStressBps(input: CostInput): number {
  const { category, symbol } = input;
  if (category === "crypto") {
    return symbol === "BTC-USD" || symbol === "ETH-USD" ? 20 : 100;
  }
  if (category === "etfs") return 10;
  if (category === "companies") {
    // Liquid large listings get the tight bucket; everything else wider.
    // Suffix exchanges (.PA/.DE/.L…) are treated as "other company".
    return /^[A-Z]{1,5}$/.test(symbol) ? 10 : 30;
  }
  return 30;
}

export function estimateCosts(input: CostInput): CostBreakdown {
  const { category, kind, currency, amountEur } = input;
  const assumptions: string[] = [
    "schedule_unverified_secondary_source",
    "eur_account_assumed",
    "spread_and_slippage_are_stress_assumptions_not_observed",
    "tax_excluded_applies_to_gains_only",
  ];

  // Commission (round trip). null = we do not know => incomplete.
  let commission: number | null;
  if (category === "companies") {
    commission = 2; // ~$1 open + $1 close, treated as EUR 1 each (approx flag)
    assumptions.push("fixed_fee_eur_approx");
  } else if (category === "etfs") {
    commission = 0;
  } else if (category === "crypto") {
    commission = amountEur * 0.02; // 1% open + 1% close (estimate)
  } else {
    // indices / forex / commodities / bonds: CFD-style or not tradable as
    // shown; commission + overnight unknown in this schedule.
    commission = null;
    assumptions.push("cfd_or_non_tradable_commission_unknown");
  }
  if (kind === "meme-coin" || kind === "leveraged-inverse-vol-etf") {
    assumptions.push("kind_excluded_by_investability_gate");
  }

  // FX conversion: 0.75% each way when instrument currency != EUR
  // (estimate, EUR account assumed). Unknown currency => incomplete.
  let fx: number | null;
  if (currency == null) {
    fx = null;
    assumptions.push("currency_unknown");
  } else if (currency.toUpperCase() === "EUR") {
    fx = 0;
  } else {
    fx = amountEur * 0.015;
  }

  // Overnight: 0 for unleveraged spot categories; unknown for CFD ones.
  const overnight: number | null =
    category === "companies" || category === "etfs" || category === "crypto" ? 0 : null;
  if (overnight == null) assumptions.push("overnight_unknown");

  const spreadBps = spreadStressBps(input);
  const spread = (amountEur * spreadBps) / 10_000;
  const slippage = spread / 2;

  if (!Number.isFinite(amountEur) || amountEur <= 0) assumptions.push("amount_invalid");
  const complete =
    commission != null && fx != null && overnight != null &&
    Number.isFinite(amountEur) && amountEur > 0;
  const roundTrip = complete ? commission! + fx! + overnight! + spread + slippage : null;

  return {
    schedule_version: COST_SCHEDULE_VERSION,
    amount_eur: amountEur,
    commission_eur: commission == null ? null : round2(commission),
    fx_conversion_eur: fx == null ? null : round2(fx),
    spread_stress_eur: round2(spread),
    slippage_stress_eur: round2(slippage),
    overnight_eur: overnight,
    round_trip_eur: roundTrip == null ? null : round2(roundTrip),
    round_trip_bps:
      roundTrip == null || amountEur <= 0 ? null : Math.round((roundTrip / amountEur) * 10_000),
    round_trip_bps_exact:
      roundTrip == null || !(amountEur > 0) || !Number.isFinite(amountEur)
        ? null
        : (roundTrip / amountEur) * 10_000,
    complete,
    assumptions,
    label:
      "Estimated round-trip cost (unverified fee schedule + assumed spread stress; tax on gains not included)",
  };
}

/** Cost gate at the measurement notional. Incomplete => fail (closed). */
export function costGatePasses(cost: CostBreakdown): boolean {
  const bps = cost.round_trip_bps_exact ?? cost.round_trip_bps;
  return cost.complete && bps != null && Number.isFinite(bps) && bps <= COST_GATE_MAX_BPS;
}

/** Jev probability floor given round-trip cost fraction (see header). */
export function jevPMin(roundTripFrac: number | null): number {
  if (roundTripFrac == null || !Number.isFinite(roundTripFrac) || roundTripFrac < 0) return 0.55;
  // Clamp to 1: a floor above 1 is not a probability (FIN-05). At the
  // clamp the gate is effectively unreachable, which is the truth.
  return Math.min(1, Math.max(0.55, 0.5 + roundTripFrac / 0.1));
}

export function costPlainReason(cost: CostBreakdown, paperCost: CostBreakdown): string {
  if (!cost.complete) {
    return "We cannot estimate the full cost of trading this (some fees are unknown), so the bot will not suggest buying it.";
  }
  const pct = ((cost.round_trip_bps ?? 0) / 100).toFixed(2);
  const paper =
    paperCost.round_trip_eur != null
      ? ` At your €${paperCost.amount_eur} paper amount that is about €${paperCost.round_trip_eur.toFixed(2)} estimated.`
      : "";
  if (costGatePasses(cost)) {
    return `Estimated trading costs are about ${pct}% round trip at the €${cost.amount_eur} measurement size — under the ${(COST_GATE_MAX_BPS / 100).toFixed(1)}% limit.${paper} Fees are estimates, not verified.`;
  }
  return `Estimated trading costs are about ${pct}% round trip at the €${cost.amount_eur} measurement size — over the ${(COST_GATE_MAX_BPS / 100).toFixed(1)}% limit, so a buy would need an implausibly strong move just to break even.${paper} Fees are estimates, not verified.`;
}
