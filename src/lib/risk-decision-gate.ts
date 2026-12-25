// Sprint 7 (RISK-06 wiring): server-pinned concentration /
// correlation / regime gate for /api/decision.
//
// Effective model for this task: Muse Spark (owner-approved
// latest-top-model-available; see docs/ztt-2.0/README.md model policy).
//
// The pure assessor (risk-concentration.ts) cannot verify input
// provenance, so this module is the pinning layer its header
// requires. NOTHING here is accepted from the request except the
// already-validated candidate symbol/amount:
//
// - category/group labels come from universe metadata only
//   (findInstrument); a candidate or held symbol outside the
//   catalogue cannot be labelled, so the gate vetoes (fail closed)
//   instead of guessing a bucket.
// - the benchmark is pinned to ACWI (broad global equity; the same
//   benchmark the measurement ledger marks outcomes against), never
//   a caller-chosen benign index.
// - return series are aligned here from same-source (Yahoo via
//   fetchCloses in the route) daily closes on their date
//   intersection, and the benchmark is trimmed to end on the same
//   date (same vintage) or the gate vetoes.
// - the book is the server instance paper book (state.paperTrades
//   buys still open, per symbol; a paper sell reduces exposure only
//   for the buys it names, and older sells name none) measured against the pinned
//   €1,000 measurement equity (MEASUREMENT_NOTIONAL_EUR, the same
//   notional the cost gate uses). This is explicitly NOT the Real
//   eToro account (Real stays read-only and is never read here),
//   NOT a per-user book (the paper list is shared per instance and
//   resets on cold start), and NOT evidence of an edge. Calibrating
//   against a real per-user book remains future work; until then
//   the gate can only tighten: it adds a veto, it can never turn a
//   NO_TRADE into a BUY, and missing/stale/misaligned data vetoes.
// - limits are the frozen assessor defaults, tightened only by the
//   operator's maxPositionPct (clamped to the default, so a looser
//   operator value can never widen the gate or invalidate it).
//
// Privacy: the summary/detail this module returns contain counts,
// percentages and stable codes only — never held symbols — because
// the shared paper book must not leak through an anonymous
// decision response or a ledger row.

import { MEASUREMENT_NOTIONAL_EUR } from "./costs";
import {
  assessConcentrationRisk,
  DEFAULT_CONCENTRATION_RISK_LIMITS,
  type ConcentrationPositionInput,
  type ConcentrationRiskAssessment,
  type ConcentrationRiskInput,
  type ConcentrationRiskLimits,
} from "./risk-concentration";
import { openLots } from "./paper-book";
import { findInstrument } from "./universe";
import type { PaperTrade } from "./types";

/** Broad benchmark pinned server-side (ledger outcome benchmark). */
export const PINNED_BENCHMARK_SYMBOL = "ACWI";
/** Pinned measurement equity the paper book is judged against. */
export const CONCENTRATION_EQUITY_EUR = MEASUREMENT_NOTIONAL_EUR;
/** Fetch-budget bound: more distinct held symbols than this vetoes
 *  (fail closed) instead of fanning out unbounded provider calls
 *  per decision. The assessor itself allows 64 position rows. */
export const MAX_HELD_SYMBOLS_ASSESSED = 24;
/** Aligned returns fed to the assessor: at most the trailing year. */
export const MAX_ALIGNED_RETURNS = 252;

export const CONCENTRATION_BOOK_LABEL =
  "instance paper book (shared per server instance, resets on cold start; open buys at entry value, net of the paper sells that closed them) vs pinned €1,000 measurement equity — not your Real eToro account (read-only, never read here)";

/** Category/group pinned from universe metadata, or null when the
 *  symbol is not in the catalogue (unknown bucket = fail closed).
 *  Group is the catalogue tag (index membership for companies,
 *  e.g. "companies:cac 40"); untagged instruments (most ETFs and
 *  crypto) share one group bucket per category — coarse on
 *  purpose, so splitting labels cannot game the group cap. */
export function pinnedLabels(
  symbol: string,
): { category: string; group: string } | null {
  const instrument = findInstrument(symbol);
  if (!instrument) return null;
  const tag = instrument.tags[0]?.trim().toLowerCase();
  return {
    category: instrument.category,
    group: tag ? `${instrument.category}:${tag}` : instrument.category,
  };
}

export type PaperBook = {
  positions: ConcentrationPositionInput[];
  buyRecords: number;
  /** Sells recorded before they could close a position; counted so
   *  the gate detail can say they were not netted away. */
  sellRecordsIgnored: number;
  grossBuyEur: number;
};

/** Aggregate the open instance paper book per symbol with pinned
 *  labels. Returns an error code (never a caller string) when a
 *  held symbol cannot be labelled or an amount is unusable. */
export function paperBookPositions(
  trades: readonly PaperTrade[],
): { ok: true; book: PaperBook } | { ok: false; code: string } {
  const grossBySymbol = new Map<string, number>();
  let buyRecords = 0;
  let sellRecordsIgnored = 0;
  for (const trade of trades) {
    if (trade.side === "sell") {
      if (!trade.closes) sellRecordsIgnored++;
    } else if (trade.side !== "buy") return { ok: false, code: "paper_book_unknown_side" };
  }
  for (const { trade, eur } of openLots(trades)) {
    const symbol = typeof trade.ticker === "string" ? trade.ticker.trim().toUpperCase() : "";
    if (!symbol || !pinnedLabels(symbol))
      return { ok: false, code: "paper_book_unlabelled_symbol" };
    if (!Number.isFinite(trade.amountEur) || trade.amountEur <= 0 || !Number.isFinite(eur))
      return { ok: false, code: "paper_book_invalid_amount" };
    buyRecords++;
    grossBySymbol.set(symbol, (grossBySymbol.get(symbol) ?? 0) + eur);
  }
  const positions: ConcentrationPositionInput[] = [];
  let grossBuyEur = 0;
  for (const [symbol, exposureEur] of [...grossBySymbol.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const labels = pinnedLabels(symbol)!;
    positions.push({ symbol, exposureEur, ...labels });
    grossBuyEur += exposureEur;
  }
  return { ok: true, book: { positions, buyRecords, sellRecordsIgnored, grossBuyEur } };
}

/** Stable fingerprint of the paper book for decision dedupe and
 *  the pre-BUY recheck: any append (buy or sell) changes it, so a
 *  cached/rechecked BUY can never ride over a changed book. */
export function paperBookFingerprint(trades: readonly PaperTrade[]): string {
  let gross = 0;
  for (const t of trades) if (t.side === "buy" && Number.isFinite(t.amountEur)) gross += t.amountEur;
  const last = trades[trades.length - 1];
  return `${trades.length}|${gross.toFixed(2)}|${last ? `${last.id}:${last.ticker}:${last.side}:${last.amountEur}` : "empty"}`;
}

/** Tightening-only limits: the operator's maxPositionPct may lower
 *  the single-symbol cap; anything looser/invalid is clamped to
 *  the frozen default (never widened, never an invalid-input veto
 *  the operator did not ask for). No other override is accepted. */
export function tightenedLimits(
  maxPositionPct: number,
): Partial<ConcentrationRiskLimits> {
  const def = DEFAULT_CONCENTRATION_RISK_LIMITS.maxSingleSymbolPctOfEquity;
  if (!Number.isFinite(maxPositionPct) || maxPositionPct <= 0) return {};
  return { maxSingleSymbolPctOfEquity: Math.min(maxPositionPct, def) };
}

export type DatedCloses = { dates: readonly string[]; closes: readonly number[] };

/** Yahoo timestamps (unix seconds) + closes -> ISO-date closes.
 *  Duplicate UTC dates keep the last bar (one daily bar per day;
 *  timezone shift can collide two bars onto one UTC date). */
export function datedCloses(
  timestamps: readonly number[],
  closes: readonly number[],
): DatedCloses {
  const byDate = new Map<string, number>();
  const n = Math.min(timestamps.length, closes.length);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(timestamps[i]) || !Number.isFinite(closes[i]) || closes[i] <= 0) continue;
    byDate.set(new Date(timestamps[i] * 1000).toISOString().slice(0, 10), closes[i]);
  }
  const dates = [...byDate.keys()].sort();
  return { dates, closes: dates.map((d) => byDate.get(d)!) };
}

/** Align candidate+held closes on their shared dates and derive
 *  simple daily returns; trim the benchmark to end on the same
 *  date. Any vintage mismatch is an error code, not a silent
 *  re-dating. With an empty book, returns are null (assessor
 *  contract) and the benchmark is used as supplied. */
export function alignForAssessor(input: {
  seriesBySymbol: Readonly<Record<string, DatedCloses>>;
  benchmark: DatedCloses;
}):
  | {
      ok: true;
      alignedDailyReturns: ConcentrationRiskInput["alignedDailyReturns"];
      benchmark: NonNullable<ConcentrationRiskInput["benchmark"]>;
    }
  | { ok: false; code: string } {
  const benchmark = {
    id: PINNED_BENCHMARK_SYMBOL,
    dates: [...input.benchmark.dates],
    closes: [...input.benchmark.closes],
  };
  const symbols = Object.keys(input.seriesBySymbol);
  if (symbols.length === 0)
    return { ok: true, alignedDailyReturns: null, benchmark };

  const closeByDate = new Map<string, Map<string, number>>();
  let shared: Set<string> | null = null;
  for (const symbol of symbols) {
    const series = input.seriesBySymbol[symbol];
    const map = new Map<string, number>();
    for (let i = 0; i < series.dates.length; i++) map.set(series.dates[i], series.closes[i]);
    closeByDate.set(symbol, map);
    if (shared === null) {
      shared = new Set<string>(map.keys());
    } else {
      const prev: Set<string> = shared;
      shared = new Set<string>([...prev].filter((d: string) => map.has(d)));
    }
  }
  const alignedDates = [...(shared ?? [])].sort().slice(-(MAX_ALIGNED_RETURNS + 1));
  if (alignedDates.length < 2) return { ok: false, code: "returns_alignment_insufficient" };
  const lastDate = alignedDates[alignedDates.length - 1];

  const benchEnd = benchmark.dates.indexOf(lastDate);
  if (benchEnd === -1) return { ok: false, code: "benchmark_vintage_mismatch" };
  const trimmedBenchmark = {
    id: PINNED_BENCHMARK_SYMBOL,
    dates: benchmark.dates.slice(0, benchEnd + 1),
    closes: benchmark.closes.slice(0, benchEnd + 1),
  };

  const seriesBySymbol: Record<string, number[]> = {};
  for (const symbol of symbols) {
    const map = closeByDate.get(symbol)!;
    const returns: number[] = [];
    for (let i = 1; i < alignedDates.length; i++)
      returns.push(map.get(alignedDates[i])! / map.get(alignedDates[i - 1])! - 1);
    seriesBySymbol[symbol] = returns;
  }
  return {
    ok: true,
    alignedDailyReturns: { dates: alignedDates.slice(1), seriesBySymbol },
    benchmark: trimmedBenchmark,
  };
}

export type ConcentrationGateResult = {
  vetoed: boolean;
  /** Failed assessor check ids, or one stable wiring error code. */
  reasons: string[];
  detail: string;
  plain: string;
  /** Largest post-trade symbol % of measurement equity, if assessed. */
  value: number | null;
  /** Effective single-symbol limit % (tightened). */
  threshold: number;
  assessment: ConcentrationRiskAssessment | null;
  /** Aggregate-only summary safe for response/ledger/AI context:
   *  no held symbols, no per-symbol correlations. */
  summary: {
    vetoed: boolean;
    reasons: string[];
    benchmark: string;
    regime: string | null;
    regime_data_date: string | null;
    book_label: string;
    measurement_equity_eur: number;
    held_symbols: number;
    paper_buy_records: number;
    paper_sell_records_ignored: number;
    post_trade_gross_pct_of_equity: number | null;
    largest_symbol_pct_of_equity: number | null;
    max_candidate_correlation: number | null;
    limits: ConcentrationRiskLimits;
    live_trading_enabled: false;
  };
};

const PLAIN_VETO =
  "The concentration check blocks this: the paper book would be too concentrated or too correlated, the market regime is stressed, or the data needed to prove otherwise is missing — missing data counts as a fail.";
const PLAIN_PASS =
  "The concentration, correlation and market-regime check passed against the pinned paper book and benchmark. That is not a buy signal on its own.";

/** Evaluate the pinned gate. Pure: the route supplies same-source
 *  dated closes (candidate, each held symbol, ACWI benchmark);
 *  anything missing/unlabelled/misaligned vetoes. */
export function evaluateConcentrationGate(input: {
  candidateSymbol: string;
  amountEur: number;
  paperTrades: readonly PaperTrade[];
  maxPositionPct: number;
  asOf: string;
  /** Dated closes for candidate + held symbols; may omit symbols
   *  whose fetch failed — omission vetoes when the book needs it. */
  closesBySymbol: Readonly<Record<string, DatedCloses>>;
  benchmarkCloses: DatedCloses | null;
}): ConcentrationGateResult {
  const limits: ConcentrationRiskLimits = {
    ...DEFAULT_CONCENTRATION_RISK_LIMITS,
    ...tightenedLimits(input.maxPositionPct),
  };
  const baseSummary = {
    benchmark: PINNED_BENCHMARK_SYMBOL,
    book_label: CONCENTRATION_BOOK_LABEL,
    measurement_equity_eur: CONCENTRATION_EQUITY_EUR,
    limits,
    live_trading_enabled: false as const,
  };
  const veto = (
    code: string,
    detail: string,
    counts: { held: number; buys: number; sells: number },
  ): ConcentrationGateResult => ({
    vetoed: true,
    reasons: [code],
    detail: `${detail} Book: ${CONCENTRATION_BOOK_LABEL}. Fail closed — no BUY on unassessed concentration.`,
    plain: PLAIN_VETO,
    value: null,
    threshold: limits.maxSingleSymbolPctOfEquity,
    assessment: null,
    summary: {
      ...baseSummary,
      vetoed: true,
      reasons: [code],
      regime: null,
      regime_data_date: null,
      held_symbols: counts.held,
      paper_buy_records: counts.buys,
      paper_sell_records_ignored: counts.sells,
      post_trade_gross_pct_of_equity: null,
      largest_symbol_pct_of_equity: null,
      max_candidate_correlation: null,
    },
  });

  const bookResult = paperBookPositions(input.paperTrades);
  if (!bookResult.ok)
    return veto(bookResult.code, `Paper book cannot be assessed (${bookResult.code}).`, {
      held: 0,
      buys: 0,
      sells: 0,
    });
  const { book } = bookResult;
  const counts = {
    held: book.positions.length,
    buys: book.buyRecords,
    sells: book.sellRecordsIgnored,
  };

  const candidateSymbol = input.candidateSymbol.trim().toUpperCase();
  const candidateLabels = pinnedLabels(candidateSymbol);
  if (!candidateLabels)
    return veto(
      "candidate_not_in_universe",
      "Candidate is not in the server universe catalogue, so its category/group cannot be pinned.",
      counts,
    );
  if (book.positions.length > MAX_HELD_SYMBOLS_ASSESSED)
    return veto(
      "paper_book_too_large_to_assess",
      `Paper book holds ${book.positions.length} symbols, above the ${MAX_HELD_SYMBOLS_ASSESSED}-symbol assessment fetch budget.`,
      counts,
    );
  if (!input.benchmarkCloses || input.benchmarkCloses.dates.length === 0)
    return veto(
      "benchmark_unavailable",
      `Pinned benchmark ${PINNED_BENCHMARK_SYMBOL} closes unavailable, so the market regime cannot be assessed.`,
      counts,
    );

  // Correlation series are required only for a non-empty book; an
  // empty book still gets the regime assessment.
  let aligned: ReturnType<typeof alignForAssessor>;
  if (book.positions.length === 0) {
    aligned = alignForAssessor({ seriesBySymbol: {}, benchmark: input.benchmarkCloses });
  } else {
    const needed = [...new Set([candidateSymbol, ...book.positions.map((p) => p.symbol)])];
    const missing = needed.filter((s) => !input.closesBySymbol[s]?.dates.length);
    if (missing.length > 0)
      return veto(
        "return_series_unavailable",
        `Daily closes unavailable for ${missing.length} of ${needed.length} candidate/held symbols, so correlation cannot be assessed.`,
        counts,
      );
    const seriesBySymbol: Record<string, DatedCloses> = {};
    for (const s of needed) seriesBySymbol[s] = input.closesBySymbol[s];
    aligned = alignForAssessor({ seriesBySymbol, benchmark: input.benchmarkCloses });
  }
  if (!aligned.ok)
    return veto(
      aligned.code,
      `Candidate/held/benchmark series cannot be aligned to one vintage (${aligned.code}).`,
      counts,
    );

  const assessment = assessConcentrationRisk({
    accountMode: "paper",
    asOf: input.asOf,
    portfolioEquityEur: CONCENTRATION_EQUITY_EUR,
    positions: book.positions,
    candidate: {
      symbol: candidateSymbol,
      amountEur: input.amountEur,
      ...candidateLabels,
      side: "buy",
    },
    alignedDailyReturns: aligned.alignedDailyReturns,
    benchmark: aligned.benchmark,
    limits: tightenedLimits(input.maxPositionPct),
  });

  return {
    vetoed: assessment.vetoed,
    reasons: assessment.reasons,
    detail: `${assessment.detail} Book: ${CONCENTRATION_BOOK_LABEL}; benchmark pinned to ${PINNED_BENCHMARK_SYMBOL}; held symbols ${counts.held} (${counts.buys} open paper buys, ${counts.sells} older paper sells that closed nothing).`,
    plain: assessment.vetoed ? PLAIN_VETO : PLAIN_PASS,
    value: assessment.metrics?.largestSymbol.pctOfEquity ?? null,
    threshold: limits.maxSingleSymbolPctOfEquity,
    assessment,
    summary: {
      ...baseSummary,
      vetoed: assessment.vetoed,
      reasons: assessment.reasons,
      regime: assessment.regime?.state ?? null,
      regime_data_date: assessment.regime?.dataDate ?? null,
      held_symbols: counts.held,
      paper_buy_records: counts.buys,
      paper_sell_records_ignored: counts.sells,
      post_trade_gross_pct_of_equity:
        assessment.metrics?.postTradeGrossPctOfEquity ?? null,
      largest_symbol_pct_of_equity:
        assessment.metrics?.largestSymbol.pctOfEquity ?? null,
      max_candidate_correlation: assessment.metrics?.maxCandidateCorrelation ?? null,
    },
  };
}
