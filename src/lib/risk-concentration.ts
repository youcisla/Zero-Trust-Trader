// Concentration / correlation / regime risk assessment (RISK-06).
//
// Effective model for this task: Muse Spark (owner-approved
// latest-top-model-available; see docs/ztt-2.0/README.md model policy).
//
// WHAT THIS IS: a pure, deterministic, fail-closed assessment of one
// proposed long paper/demo candidate against the existing book:
// post-trade single-symbol, category and group (sector/theme/bloc)
// concentration as % of portfolio equity, gross exposure (no
// leverage), equity-weighted HHI. Duplicate rows for one symbol
// aggregate GROSS (sum of |exposure|): a long/short pair in the
// same symbol never nets away exposure, HHI or bucket weight, and
// a zero-net book with gross > 0 is a non-empty book (correlation
// data required). Category/group checks test the largest bucket
// anywhere in the post-trade book, not only the candidate's bucket
// — a pre-existing breach cannot be waved through by adding a
// candidate elsewhere. Also candidate-vs-held Pearson
// correlation on aligned daily simple returns (max, gross-weighted
// average, and the % of equity in the candidate's correlated
// cluster), and a benchmark regime state (close vs 200-day SMA,
// 63-return annualised volatility, drawdown from the trailing
// 252-close peak) that vetoes entry in a stressed regime. It is an
// assessment only: it places no order, sizes nothing, and a pass is
// not a buy signal — every other gate (kill-switch, costs, news,
// fundamentals, AI votes, durable risk state) still applies.
//
// WHAT THIS IS NOT: evidence of an edge. Since Sprint 7 it IS
// wired into /api/decision as the risk_concentration gate, but
// only through src/lib/risk-decision-gate.ts, the pinning layer
// this header requires: category/group labels from universe
// metadata (splitting labels would game the buckets), return
// series aligned from the same price source/vintage for every
// symbol, the broad ACWI benchmark pinned server-side (not a
// benign hand-picked one), and positions from the instance paper
// book (buys gross, sells never netted) against pinned €1,000
// measurement equity, labelled as such — never the Real account.
// This assessor still cannot verify provenance itself, so no
// other caller may feed it request-supplied inputs. Real stays
// read-only: `accountMode: "real_read_only"`
// assesses a hypothetical candidate and can never authorise an
// order; any live-trading mode string is invalid input. Missing,
// stale, misaligned, constant, or otherwise invalid data vetoes —
// absence of evidence is never treated as diversification.
// "Daily" date axes must also look daily (Sprint 6): bounded gaps
// and bounded span per observation, so a sparse or cherry-picked
// weekly/monthly series cannot pass as daily returns or closes.
// Detail/error text never echoes caller-supplied strings — only
// stable internal codes, enum states and derived numbers — so a
// hostile label, symbol, id or key cannot ride into logs or UI
// through this assessment. (Shape-validated symbols and the
// allowlisted benchmark id still appear in structured fields.)
// Research mode; paper only; `live_trading_enabled: false`.

// ---------------------------------------------------------------------------
// Frozen default limits. Caller overrides may only tighten them
// (a looser value is invalid input, not a silent widening), so a
// future route cannot accidentally — or deliberately — relax the
// gate by passing friendlier numbers. Changing a default is a new
// risk policy decision, reviewed as such.
// ---------------------------------------------------------------------------

export type ConcentrationRiskLimits = {
  /** Post-trade gross exposure to one symbol, % of equity. */
  maxSingleSymbolPctOfEquity: number;
  /** Post-trade gross exposure to the largest category bucket, % of equity. */
  maxCategoryPctOfEquity: number;
  /** Post-trade gross exposure to the largest group bucket, % of equity. */
  maxGroupPctOfEquity: number;
  /** Post-trade gross (sum of |exposure|) exposure, % of equity. 100 = no leverage. */
  maxGrossExposurePctOfEquity: number;
  /** Sum of squared per-symbol equity weights. At the 10% single-name
   *  cap this binds only near full investment, where it requires
   *  roughly ten effective positions. */
  maxHhiEquity: number;
  /** Highest candidate-vs-held Pearson correlation allowed. */
  maxCandidateCorrelation: number;
  /** Gross-weighted mean candidate-vs-held correlation allowed. */
  maxWeightedAvgCorrelation: number;
  /** Correlation at/above which a held symbol joins the candidate's cluster. */
  correlatedClusterThreshold: number;
  /** Candidate + same symbol + cluster members, % of equity. */
  maxCorrelatedClusterPctOfEquity: number;
  /** Minimum aligned daily returns for any correlation claim. */
  minCorrelationObservations: number;
};

export const DEFAULT_CONCENTRATION_RISK_LIMITS: Readonly<ConcentrationRiskLimits> =
  Object.freeze({
    maxSingleSymbolPctOfEquity: 10,
    maxCategoryPctOfEquity: 35,
    maxGroupPctOfEquity: 25,
    maxGrossExposurePctOfEquity: 100,
    maxHhiEquity: 0.1,
    maxCandidateCorrelation: 0.85,
    maxWeightedAvgCorrelation: 0.7,
    correlatedClusterThreshold: 0.7,
    maxCorrelatedClusterPctOfEquity: 25,
    minCorrelationObservations: 60,
  });

/** Regime thresholds are frozen policy, not caller-overridable. */
export const REGIME_THRESHOLDS = Object.freeze({
  smaWindowCloses: 200,
  volatilityWindowReturns: 63,
  drawdownWindowCloses: 252,
  /** Stressed: volatility at/above this, whatever the trend. */
  stressedVolatilityPct: 50,
  /** Stressed: below the 200-day SMA *and* volatility at/above this. */
  stressedBelowSmaVolatilityPct: 35,
  /** Stressed: drawdown from the trailing peak at/below this %. */
  stressedDrawdownPct: -20,
  /** Caution (reported, not a veto): volatility at/above this. */
  cautionVolatilityPct: 25,
  /** Caution: drawdown at/below this %. */
  cautionDrawdownPct: -10,
});

const MAX_POSITIONS = 64;
const MAX_RETURN_OBSERVATIONS = 1_000;
const MAX_BENCHMARK_CLOSES = 5_000;
const MAX_AMOUNT_EUR = 1e12;
/** Benchmark/return series must end within this many calendar days
 *  before `asOf` (covers a long weekend/holiday stretch; anything
 *  older is stale data, not a regime). */
const MAX_DATA_AGE_DAYS = 7;
/** Daily-axis shape bounds (Sprint 6, frozen policy like the regime
 *  thresholds — not caller-overridable). A trading-day axis averages
 *  ~1.45 calendar days per observation (weekends/holidays) and a
 *  7-day (crypto) axis 1.0; 1.75 leaves headroom for holiday-heavy
 *  calendars while rejecting every-other-day (2.0+), weekly (7) or
 *  monthly sampling dressed as daily. The 10-day single-gap bound
 *  tolerates genuine long closures (Lunar New Year, Golden Week,
 *  emergency halts) while rejecting a hole that would smuggle a
 *  multi-week move in as one "daily" return/close step. */
export const DATE_AXIS_BOUNDS = Object.freeze({
  maxGapCalendarDays: 10,
  maxAverageGapCalendarDays: 1.75,
});
const EPS = 1e-9;

// ---------------------------------------------------------------------------
// Input / output shapes
// ---------------------------------------------------------------------------

export type ConcentrationPositionInput = {
  symbol: string;
  /** Signed exposure in EUR: positive long, negative short. Gross
   *  concentration uses the absolute value, so shorts cannot hide
   *  behind longs in the same bucket. */
  exposureEur: number;
  /** Asset category from universe metadata, e.g. "companies". */
  category: string;
  /** Sector / theme / currency bloc from universe metadata. */
  group: string;
};

export type ConcentrationRiskInput = {
  /** "paper" | "demo" assess a paper candidate; "real_read_only"
   *  assesses a hypothetical against the Real book and authorises
   *  nothing. There is deliberately no live mode. */
  accountMode: "paper" | "demo" | "real_read_only";
  /** ISO date (YYYY-MM-DD) the assessment is made as of. */
  asOf: string;
  portfolioEquityEur: number;
  positions: readonly ConcentrationPositionInput[];
  candidate: {
    symbol: string;
    /** Proposed long amount in EUR (> 0). Short candidates are out
     *  of scope and invalid input. */
    amountEur: number;
    category: string;
    group: string;
    side: "buy";
  };
  /** Aligned daily *simple* returns: one shared date axis, one
   *  series per distinct post-trade symbol. Required whenever the
   *  book is non-empty; may be null only for an empty book (nothing
   *  to correlate with). If supplied it is validated in full. */
  alignedDailyReturns: {
    dates: readonly string[];
    seriesBySymbol: Readonly<Record<string, readonly number[]>>;
  } | null;
  /** Broad benchmark closes, oldest first, ending at the same date
   *  as the return series when one is supplied. Always required:
   *  regime is assessed even for the first position. */
  benchmark: {
    id: string;
    dates: readonly string[];
    closes: readonly number[];
  } | null;
  /** Tightening-only overrides of DEFAULT_CONCENTRATION_RISK_LIMITS. */
  limits?: Partial<ConcentrationRiskLimits>;
};

export type ConcentrationCheck = {
  id: string;
  status: "pass" | "fail" | "not_run";
  detail: string;
  value: number | null;
  threshold: number | null;
};

export type MarketRegime = {
  benchmarkId: string;
  /** Last benchmark close date (the regime's data vintage). */
  dataDate: string;
  close: number;
  sma200: number;
  pctVsSma200: number;
  annualizedVolatilityPct: number;
  drawdownFromPeakPct: number;
  state: "risk_on" | "caution" | "stressed";
  reasons: string[];
};

export type ConcentrationMetrics = {
  portfolioEquityEur: number;
  existingGrossExposureEur: number;
  postTradeGrossExposureEur: number;
  postTradeGrossPctOfEquity: number;
  postTradeNetPctOfEquity: number;
  candidateSymbolPostTradePctOfEquity: number;
  largestSymbol: { symbol: string; pctOfEquity: number };
  candidateCategoryPostTradePctOfEquity: number;
  candidateGroupPostTradePctOfEquity: number;
  /** Largest category/group bucket anywhere post-trade (gross) —
   *  the values the category/group checks actually test. */
  largestCategoryPostTradePctOfEquity: number;
  largestGroupPostTradePctOfEquity: number;
  hhiEquity: number;
  /** 1 / HHI on equity weights; includes the cash remainder's
   *  diluting effect, so it is not a literal position count. */
  effectivePositionsEquity: number;
  top3PctOfEquity: number;
  distinctSymbolsPostTrade: number;
  correlationObservations: number | null;
  maxCandidateCorrelation: number | null;
  weightedAvgCandidateCorrelation: number | null;
  correlatedClusterPctOfEquity: number | null;
};

export type ConcentrationRiskAssessment = {
  /** True = the candidate must not proceed (NO_TRADE) on this gate. */
  vetoed: boolean;
  /** Gate pass only; never an order authorisation (see header). */
  passesRiskGate: boolean;
  accountMode: ConcentrationRiskInput["accountMode"] | null;
  liveTradingEnabled: false;
  orderPlacement: "none_assessment_only";
  /** Failed check ids, in fixed check order. */
  reasons: string[];
  checks: ConcentrationCheck[];
  /** Null when input is invalid — no metric is invented from bad data. */
  metrics: ConcentrationMetrics | null;
  regime: MarketRegime | null;
  /** Candidate-vs-held correlations, highest first; same-symbol
   *  holdings are excluded (governed by the single-symbol cap). */
  correlations: { symbol: string; correlation: number }[];
  limits: ConcentrationRiskLimits;
  detail: string;
};

// ---------------------------------------------------------------------------
// Validation helpers. The gate never throws: invalid input is a veto
// with reasons. The exported pure helpers below do throw (fail
// closed, as validation.ts), for callers who want the raw number.
// ---------------------------------------------------------------------------

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

const SYMBOL_SHAPE = /^[A-Z0-9][A-Z0-9._:/-]{0,31}$/;

function normalizeSymbol(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toUpperCase();
  return SYMBOL_SHAPE.test(s) ? s : null;
}

function normalizeLabel(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/\s+/g, " ");
  if (s === "" || s.length > 64 || /[\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
}

/** Epoch ms for a real ISO calendar date, else null. */
function parseIsoDateMs(v: unknown): number | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const ms = Date.parse(`${v}T00:00:00.000Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== v) return null;
  return ms;
}

/** Validate a strictly-increasing ISO date axis; returns last date.
 *  `checkedWindows` are trailing observation counts whose gap/span
 *  shape must look daily (DATE_AXIS_BOUNDS): the whole axis for
 *  returns (every observation feeds the correlation), and the
 *  trailing volatility/drawdown windows for the benchmark (older
 *  closes are unused, so a decades-old closure hole there must not
 *  veto — and dense old data must not dilute a sparse recent tail).
 *  Error text carries no caller-supplied values. */
function validateDateAxis(
  dates: unknown,
  name: string,
  minLength: number,
  maxLength: number,
  errors: string[],
  checkedWindows: readonly number[] = [],
): string | null {
  if (!Array.isArray(dates) || dates.length < minLength || dates.length > maxLength) {
    errors.push(`${name} must be an array of ${minLength}..${maxLength} ISO dates`);
    return null;
  }
  const msAxis: number[] = [];
  let prevMs = -Infinity;
  for (const d of dates) {
    const ms = parseIsoDateMs(d);
    if (ms === null) {
      errors.push(`${name} contains a non-ISO or unreal date`);
      return null;
    }
    if (ms <= prevMs) {
      errors.push(`${name} must be strictly increasing (no duplicates/reordering)`);
      return null;
    }
    prevMs = ms;
    msAxis.push(ms);
  }
  const windows = checkedWindows.length > 0 ? checkedWindows : [msAxis.length];
  for (const w of new Set(windows.map((x) => Math.min(x, msAxis.length)))) {
    if (w < 2) continue;
    const start = msAxis.length - w;
    for (let i = start + 1; i < msAxis.length; i++) {
      const gapDays = (msAxis[i] - msAxis[i - 1]) / 86_400_000;
      if (gapDays > DATE_AXIS_BOUNDS.maxGapCalendarDays) {
        errors.push(
          `${name} has a ${gapDays}-calendar-day gap in its trailing ${w} observations (max ${DATE_AXIS_BOUNDS.maxGapCalendarDays}; sparse daily axis fails closed)`,
        );
        return null;
      }
    }
    const spanDays = (msAxis[msAxis.length - 1] - msAxis[start]) / 86_400_000;
    const maxSpanDays = Math.floor(DATE_AXIS_BOUNDS.maxAverageGapCalendarDays * (w - 1));
    if (spanDays > maxSpanDays) {
      errors.push(
        `${name} trailing ${w} observations span ${spanDays} calendar days (max ${maxSpanDays} at ${DATE_AXIS_BOUNDS.maxAverageGapCalendarDays} days/observation; sparse or cherry-picked daily axis fails closed)`,
      );
      return null;
    }
  }
  return dates[dates.length - 1] as string;
}

function checkFreshness(
  lastDate: string | null,
  asOfMs: number | null,
  name: string,
  errors: string[],
): void {
  if (lastDate === null || asOfMs === null) return;
  const lastMs = parseIsoDateMs(lastDate);
  if (lastMs === null) return;
  const ageDays = (asOfMs - lastMs) / 86_400_000;
  if (ageDays < 0) errors.push(`${name} ends ${-ageDays} days after asOf (future data)`);
  else if (ageDays > MAX_DATA_AGE_DAYS)
    errors.push(`${name} ends ${ageDays} days before asOf (stale, max ${MAX_DATA_AGE_DAYS})`);
}

/** Pearson correlation. Throws on invalid/degenerate input rather
 *  than returning a plausible-looking 0 for a constant series. */
export function pearsonCorrelation(
  a: readonly number[],
  b: readonly number[],
): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length < 2) {
    throw new RangeError("risk-concentration: correlation needs two equal-length series of >= 2");
  }
  let meanA = 0;
  let meanB = 0;
  let minA = Infinity;
  let maxA = -Infinity;
  let minB = Infinity;
  let maxB = -Infinity;
  for (let i = 0; i < a.length; i++) {
    if (!isFiniteNumber(a[i]) || !isFiniteNumber(b[i])) {
      throw new RangeError("risk-concentration: correlation series must be finite numbers");
    }
    meanA += a[i];
    meanB += b[i];
    minA = Math.min(minA, a[i]);
    maxA = Math.max(maxA, a[i]);
    minB = Math.min(minB, b[i]);
    maxB = Math.max(maxB, b[i]);
  }
  // Exact-constant check first: floating-point summation noise would
  // otherwise give a flat series a tiny non-zero variance and a
  // spurious correlation.
  if (minA === maxA || minB === maxB) {
    throw new RangeError("risk-concentration: correlation is undefined for a constant series");
  }
  meanA /= a.length;
  meanB /= b.length;
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < a.length; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }
  if (varA <= 0 || varB <= 0) {
    throw new RangeError("risk-concentration: correlation is undefined for a constant series");
  }
  // Clamp only floating-point overshoot; the value is otherwise exact.
  return Math.max(-1, Math.min(1, cov / Math.sqrt(varA * varB)));
}

type ValidBenchmark = { id: string; dates: string[]; closes: number[] };

function validateBenchmark(
  raw: unknown,
  asOfMs: number | null,
  errors: string[],
): ValidBenchmark | null {
  if (!isPlainObject(raw)) {
    errors.push("benchmark is required (regime is assessed even for the first position)");
    return null;
  }
  // Allowlisted id charset only (covers e.g. ACWI, ACWI-EUR, ^GSPC,
  // EURUSD=X): the id is returned in the structured regime field,
  // so quotes/markup/whitespace can never ride through it.
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const idValid = /^[A-Za-z0-9^][A-Za-z0-9._:/=^-]{0,63}$/.test(id);
  if (!idValid) {
    errors.push("benchmark.id must be a canonical allowlisted id (letters, digits, . _ : / = ^ -)");
  }
  const lastDate = validateDateAxis(
    raw.dates,
    "benchmark.dates",
    REGIME_THRESHOLDS.drawdownWindowCloses,
    MAX_BENCHMARK_CLOSES,
    errors,
    // Shape-check the windows the regime actually reads: the
    // volatility window (63 returns = 64 closes) and the
    // drawdown/SMA window (252 closes).
    [REGIME_THRESHOLDS.volatilityWindowReturns + 1, REGIME_THRESHOLDS.drawdownWindowCloses],
  );
  checkFreshness(lastDate, asOfMs, "benchmark", errors);
  const closes = raw.closes;
  if (
    !Array.isArray(closes) ||
    !Array.isArray(raw.dates) ||
    closes.length !== raw.dates.length
  ) {
    errors.push("benchmark.closes must align 1:1 with benchmark.dates");
    return null;
  }
  for (const c of closes) {
    if (!isFiniteNumber(c) || c <= 0) {
      errors.push("benchmark.closes must all be positive finite numbers");
      return null;
    }
  }
  if (!idValid || lastDate === null) return null;
  return { id, dates: raw.dates as string[], closes: closes as number[] };
}

function regimeFromBenchmark(b: ValidBenchmark): MarketRegime {
  const t = REGIME_THRESHOLDS;
  const closes = b.closes;
  const close = closes[closes.length - 1];
  const smaWindow = closes.slice(-t.smaWindowCloses);
  const sma200 = smaWindow.reduce((s, c) => s + c, 0) / smaWindow.length;
  const pctVsSma200 = (close / sma200 - 1) * 100;

  // Realised volatility: sample sd of the last 63 daily log returns,
  // annualised with sqrt(252) trading days. Stated convention, not
  // a forecast.
  const logReturns: number[] = [];
  for (let i = closes.length - t.volatilityWindowReturns; i < closes.length; i++) {
    logReturns.push(Math.log(closes[i] / closes[i - 1]));
  }
  const meanRet = logReturns.reduce((s, r) => s + r, 0) / logReturns.length;
  const varRet =
    logReturns.reduce((s, r) => s + (r - meanRet) ** 2, 0) / (logReturns.length - 1);
  const annualizedVolatilityPct = Math.sqrt(varRet) * Math.sqrt(252) * 100;

  const peak = Math.max(...closes.slice(-t.drawdownWindowCloses));
  const drawdownFromPeakPct = (close / peak - 1) * 100;

  const belowSma = close < sma200;
  const reasons: string[] = [];
  let state: MarketRegime["state"] = "risk_on";
  if (annualizedVolatilityPct >= t.stressedVolatilityPct) {
    state = "stressed";
    reasons.push(`annualised volatility ${annualizedVolatilityPct.toFixed(1)}% >= ${t.stressedVolatilityPct}%`);
  }
  if (belowSma && annualizedVolatilityPct >= t.stressedBelowSmaVolatilityPct) {
    state = "stressed";
    reasons.push(
      `below 200-day SMA (${pctVsSma200.toFixed(1)}%) with volatility ${annualizedVolatilityPct.toFixed(1)}% >= ${t.stressedBelowSmaVolatilityPct}%`,
    );
  }
  if (drawdownFromPeakPct <= t.stressedDrawdownPct) {
    state = "stressed";
    reasons.push(`drawdown ${drawdownFromPeakPct.toFixed(1)}% from trailing peak <= ${t.stressedDrawdownPct}%`);
  }
  if (state !== "stressed") {
    if (belowSma) reasons.push(`below 200-day SMA (${pctVsSma200.toFixed(1)}%)`);
    if (annualizedVolatilityPct >= t.cautionVolatilityPct)
      reasons.push(`annualised volatility ${annualizedVolatilityPct.toFixed(1)}% >= ${t.cautionVolatilityPct}%`);
    if (drawdownFromPeakPct <= t.cautionDrawdownPct)
      reasons.push(`drawdown ${drawdownFromPeakPct.toFixed(1)}% from trailing peak <= ${t.cautionDrawdownPct}%`);
    if (reasons.length > 0) state = "caution";
    else reasons.push("above 200-day SMA, volatility and drawdown inside caution bounds");
  }
  return {
    benchmarkId: b.id,
    dataDate: b.dates[b.dates.length - 1],
    close,
    sma200,
    pctVsSma200,
    annualizedVolatilityPct,
    drawdownFromPeakPct,
    state,
    reasons,
  };
}

/** Classify the benchmark regime. Throws on invalid input (fail
 *  closed); the gate below converts that into a veto instead. */
export function classifyMarketRegime(
  benchmark: ConcentrationRiskInput["benchmark"],
  asOf: string,
): MarketRegime {
  const errors: string[] = [];
  const asOfMs = parseIsoDateMs(asOf);
  if (asOfMs === null) errors.push("asOf must be an ISO date YYYY-MM-DD");
  const valid = validateBenchmark(benchmark, asOfMs, errors);
  if (errors.length > 0 || valid === null) {
    throw new RangeError(`risk-concentration: ${errors.join("; ") || "invalid benchmark"}`);
  }
  return regimeFromBenchmark(valid);
}

// ---------------------------------------------------------------------------
// Limits: tightening-only overrides, unknown keys rejected.
// ---------------------------------------------------------------------------

function resolveLimits(
  raw: unknown,
  errors: string[],
): ConcentrationRiskLimits {
  const limits: ConcentrationRiskLimits = { ...DEFAULT_CONCENTRATION_RISK_LIMITS };
  if (raw === undefined) return limits;
  if (!isPlainObject(raw)) {
    errors.push("limits must be an object of tightening-only overrides");
    return limits;
  }
  for (const [key, value] of Object.entries(raw)) {
    // Object.hasOwn, not `in`: the prototype chain would otherwise
    // accept "constructor"/"__proto__"/"toString" as known limits.
    // The unknown key itself is never echoed (caller string).
    if (!Object.hasOwn(DEFAULT_CONCENTRATION_RISK_LIMITS, key)) {
      errors.push("limits contains an unknown key (not a known limit; typos fail closed)");
      continue;
    }
    const k = key as keyof ConcentrationRiskLimits;
    const def = DEFAULT_CONCENTRATION_RISK_LIMITS[k];
    if (!isFiniteNumber(value) || value <= 0) {
      errors.push(`limits.${key} must be a positive finite number`);
      continue;
    }
    if (k === "minCorrelationObservations") {
      if (!Number.isInteger(value) || value < def || value > MAX_RETURN_OBSERVATIONS) {
        errors.push(
          `limits.minCorrelationObservations must be an integer in [${def}, ${MAX_RETURN_OBSERVATIONS}] (tightening only)`,
        );
        continue;
      }
    } else if (k === "correlatedClusterThreshold") {
      // Lower threshold = more symbols join the cluster = stricter.
      if (value < 0.3 || value > def) {
        errors.push(`limits.correlatedClusterThreshold must be in [0.3, ${def}] (tightening only)`);
        continue;
      }
    } else if (value > def) {
      errors.push(`limits.${key}=${value} loosens the default ${def} (tightening only)`);
      continue;
    }
    limits[k] = value;
  }
  return limits;
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

const CHECK_IDS = [
  "input_valid",
  "single_symbol_concentration",
  "category_concentration",
  "group_concentration",
  "gross_exposure",
  "hhi_concentration",
  "candidate_correlation",
  "weighted_avg_correlation",
  "correlated_cluster",
  "regime_not_stressed",
] as const;

export function assessConcentrationRisk(
  input: ConcentrationRiskInput,
): ConcentrationRiskAssessment {
  const errors: string[] = [];
  const raw = (isPlainObject(input) ? input : {}) as Record<string, unknown>;
  if (!isPlainObject(input)) errors.push("input must be an object");

  const limits = resolveLimits(raw.limits, errors);

  const accountMode =
    raw.accountMode === "paper" || raw.accountMode === "demo" || raw.accountMode === "real_read_only"
      ? raw.accountMode
      : null;
  if (accountMode === null) {
    errors.push(
      "accountMode must be \"paper\", \"demo\" or \"real_read_only\" (there is no live mode)",
    );
  }

  const asOfMs = parseIsoDateMs(raw.asOf);
  if (asOfMs === null) errors.push("asOf must be an ISO date YYYY-MM-DD");

  const equity = raw.portfolioEquityEur;
  if (!isFiniteNumber(equity) || equity <= 0 || equity > MAX_AMOUNT_EUR) {
    errors.push(`portfolioEquityEur must be finite in (0, ${MAX_AMOUNT_EUR}]`);
  }

  // Positions: aggregate duplicate symbols (same holding reported in
  // two buckets must not split concentration), but conflicting
  // category/group labels for one symbol are invalid. Aggregation is
  // GROSS: grossEur sums |exposure| across duplicate rows, so a
  // long/short pair in one symbol cannot net its exposure, HHI
  // weight or bucket weight away. netEur (signed sum) is kept only
  // for the reported net figure; no check tests net.
  type Holding = {
    symbol: string;
    grossEur: number;
    netEur: number;
    category: string;
    group: string;
  };
  const holdings = new Map<string, Holding>();
  if (!Array.isArray(raw.positions) || raw.positions.length > MAX_POSITIONS) {
    errors.push(`positions must be an array of at most ${MAX_POSITIONS} rows`);
  } else {
    for (const [i, p] of raw.positions.entries()) {
      if (!isPlainObject(p)) {
        errors.push(`positions[${i}] must be an object`);
        continue;
      }
      const symbol = normalizeSymbol(p.symbol);
      const category = normalizeLabel(p.category);
      const group = normalizeLabel(p.group);
      if (symbol === null) errors.push(`positions[${i}].symbol is missing/invalid`);
      if (category === null) errors.push(`positions[${i}].category is missing/invalid (unknown concentration fails closed)`);
      if (group === null) errors.push(`positions[${i}].group is missing/invalid (unknown concentration fails closed)`);
      if (!isFiniteNumber(p.exposureEur) || p.exposureEur === 0 || Math.abs(p.exposureEur) > MAX_AMOUNT_EUR) {
        errors.push(`positions[${i}].exposureEur must be finite, non-zero, |x| <= ${MAX_AMOUNT_EUR}`);
      }
      if (symbol === null || category === null || group === null || !isFiniteNumber(p.exposureEur)) continue;
      const existing = holdings.get(symbol);
      if (existing) {
        if (existing.category !== category || existing.group !== group) {
          errors.push("duplicate position rows for one symbol carry conflicting category/group labels");
          continue;
        }
        existing.grossEur += Math.abs(p.exposureEur);
        existing.netEur += p.exposureEur;
      } else {
        holdings.set(symbol, {
          symbol,
          grossEur: Math.abs(p.exposureEur),
          netEur: p.exposureEur,
          category,
          group,
        });
      }
    }
    // No zero-net deletion: rows are non-zero by validation, so every
    // aggregated holding has grossEur > 0 even when netEur is exactly
    // zero. Such a book is non-empty — it counts toward gross/HHI/
    // buckets and alignedDailyReturns stays required for it below
    // (holdings.size > 0), so correlation cannot be assumed away.
  }

  // Candidate: long paper buy only.
  const cand = isPlainObject(raw.candidate) ? raw.candidate : {};
  if (!isPlainObject(raw.candidate)) errors.push("candidate must be an object");
  const candSymbol = normalizeSymbol(cand.symbol);
  const candCategory = normalizeLabel(cand.category);
  const candGroup = normalizeLabel(cand.group);
  if (candSymbol === null) errors.push("candidate.symbol is missing/invalid");
  if (candCategory === null) errors.push("candidate.category is missing/invalid (unknown concentration fails closed)");
  if (candGroup === null) errors.push("candidate.group is missing/invalid (unknown concentration fails closed)");
  if (cand.side !== "buy") errors.push('candidate.side must be "buy" (long only)');
  if (!isFiniteNumber(cand.amountEur) || cand.amountEur <= 0 || cand.amountEur > MAX_AMOUNT_EUR) {
    errors.push(`candidate.amountEur must be finite in (0, ${MAX_AMOUNT_EUR}]`);
  }
  const heldCandidate = candSymbol !== null ? holdings.get(candSymbol) : undefined;
  if (
    heldCandidate &&
    candCategory !== null &&
    candGroup !== null &&
    (heldCandidate.category !== candCategory || heldCandidate.group !== candGroup)
  ) {
    errors.push("candidate labels conflict with the existing holding of the same symbol");
  }

  // Benchmark / regime data (always required).
  const benchmark = validateBenchmark(raw.benchmark, asOfMs, errors);

  // Return series: required for a non-empty book; validated in full
  // whenever supplied. Keys are normalised, so "aapl" and "AAPL"
  // cannot smuggle in two series for one symbol.
  const postSymbols = new Set<string>(holdings.keys());
  if (candSymbol !== null) postSymbols.add(candSymbol);
  let returnDates: string[] | null = null;
  const series = new Map<string, number[]>();
  if (raw.alignedDailyReturns === null || raw.alignedDailyReturns === undefined) {
    if (holdings.size > 0) {
      errors.push("alignedDailyReturns is required when the book is non-empty (correlation cannot be assumed away)");
    }
  } else if (!isPlainObject(raw.alignedDailyReturns)) {
    errors.push("alignedDailyReturns must be an object or null");
  } else {
    const adr = raw.alignedDailyReturns;
    const lastDate = validateDateAxis(
      adr.dates,
      "alignedDailyReturns.dates",
      limits.minCorrelationObservations,
      MAX_RETURN_OBSERVATIONS,
      errors,
    );
    checkFreshness(lastDate, asOfMs, "alignedDailyReturns", errors);
    if (benchmark && lastDate !== null && lastDate !== benchmark.dates[benchmark.dates.length - 1]) {
      errors.push("alignedDailyReturns must end on the benchmark's last date (same data vintage)");
    }
    if (Array.isArray(adr.dates)) returnDates = adr.dates as string[];
    if (!isPlainObject(adr.seriesBySymbol)) {
      errors.push("alignedDailyReturns.seriesBySymbol must be an object keyed by symbol");
    } else {
      for (const [key, value] of Object.entries(adr.seriesBySymbol)) {
        const symbol = normalizeSymbol(key);
        if (symbol === null) {
          errors.push("alignedDailyReturns contains a series key that is not a valid symbol");
          continue;
        }
        if (series.has(symbol)) {
          errors.push("alignedDailyReturns has duplicate series for one symbol under variant spellings");
          continue;
        }
        if (!postSymbols.has(symbol)) {
          errors.push("alignedDailyReturns contains a series that is not a held/candidate symbol (stale or misaligned data)");
          continue;
        }
        if (!Array.isArray(value) || returnDates === null || value.length !== returnDates.length) {
          errors.push("alignedDailyReturns series must align 1:1 with the shared dates");
          continue;
        }
        let bad = false;
        for (const r of value) {
          // Simple daily returns: -100% is a wipeout floor, and a
          // >1000% day is a data error, not a return.
          if (!isFiniteNumber(r) || r <= -1 || r > 10) {
            errors.push("alignedDailyReturns series must contain finite simple returns in (-1, 10]");
            bad = true;
            break;
          }
        }
        if (!bad) series.set(symbol, value as number[]);
      }
      for (const symbol of postSymbols) {
        if (!series.has(symbol)) {
          errors.push("alignedDailyReturns is missing a usable series for a held/candidate symbol");
        }
      }
    }
  }

  const finish = (
    checks: ConcentrationCheck[],
    metrics: ConcentrationMetrics | null,
    regime: MarketRegime | null,
    correlations: { symbol: string; correlation: number }[],
  ): ConcentrationRiskAssessment => {
    const reasons = checks.filter((c) => c.status === "fail").map((c) => c.id);
    const vetoed = reasons.length > 0;
    return {
      vetoed,
      passesRiskGate: !vetoed,
      accountMode,
      liveTradingEnabled: false,
      orderPlacement: "none_assessment_only",
      reasons,
      checks,
      metrics,
      regime,
      correlations,
      limits,
      detail: vetoed
        ? `VETO (${reasons.join(", ")}): candidate must not proceed on the concentration/correlation/regime gate. Assessment only — no order placed, Real stays read-only.`
        : `Passes concentration/correlation/regime gate${regime ? ` (regime ${regime.state})` : ""}. Assessment only — not a buy signal, no order placed, Real stays read-only; all other gates still apply.`,
    };
  };

  if (errors.length > 0 || benchmark === null || candSymbol === null || candCategory === null || candGroup === null || !isFiniteNumber(equity) || !isFiniteNumber(cand.amountEur)) {
    const checks: ConcentrationCheck[] = CHECK_IDS.map((id) =>
      id === "input_valid"
        ? {
            id,
            status: "fail" as const,
            detail: `invalid/missing input, fail closed: ${errors.join("; ") || "incomplete input"}`,
            value: null,
            threshold: null,
          }
        : { id, status: "not_run" as const, detail: "not run: input invalid", value: null, threshold: null },
    );
    return finish(checks, null, null, []);
  }

  // Post-trade book: candidate added to any existing holding, gross
  // on gross — a buy against a held short (or a long/short pair) in
  // the same symbol adds to gross exposure, it does not net it down.
  const post = new Map<string, Holding>();
  for (const h of holdings.values()) post.set(h.symbol, { ...h });
  const existingCand = post.get(candSymbol);
  if (existingCand) {
    existingCand.grossEur += cand.amountEur;
    existingCand.netEur += cand.amountEur;
  } else {
    post.set(candSymbol, {
      symbol: candSymbol,
      grossEur: cand.amountEur,
      netEur: cand.amountEur,
      category: candCategory,
      group: candGroup,
    });
  }

  const pct = (eur: number) => (eur / equity) * 100;
  const existingGross = [...holdings.values()].reduce((s, h) => s + h.grossEur, 0);
  const postGross = [...post.values()].reduce((s, h) => s + h.grossEur, 0);
  const postNet = [...post.values()].reduce((s, h) => s + h.netEur, 0);
  if (!Number.isFinite(postGross) || !Number.isFinite(postNet)) {
    const checks: ConcentrationCheck[] = CHECK_IDS.map((id) =>
      id === "input_valid"
        ? { id, status: "fail" as const, detail: "post-trade exposure overflowed; fail closed", value: null, threshold: null }
        : { id, status: "not_run" as const, detail: "not run: exposure overflow", value: null, threshold: null },
    );
    return finish(checks, null, null, []);
  }

  const symbolPcts = [...post.values()]
    .map((h) => ({ symbol: h.symbol, pctOfEquity: pct(h.grossEur) }))
    .sort((a, b) => b.pctOfEquity - a.pctOfEquity || a.symbol.localeCompare(b.symbol));
  const largestSymbol = symbolPcts[0];
  const bucketPct = (key: "category" | "group", label: string) =>
    pct(
      [...post.values()]
        .filter((h) => h[key] === label)
        .reduce((s, h) => s + h.grossEur, 0),
    );
  // Largest bucket across the WHOLE post-trade book (Map keyed by
  // label, so "__proto__"/"constructor" buckets count like any
  // other; labels themselves never enter detail text).
  const largestBucketPct = (key: "category" | "group") => {
    const buckets = new Map<string, number>();
    for (const h of post.values()) {
      buckets.set(h[key], (buckets.get(h[key]) ?? 0) + h.grossEur);
    }
    return pct(Math.max(0, ...buckets.values()));
  };
  const candidateCategoryPct = bucketPct("category", candCategory);
  const candidateGroupPct = bucketPct("group", candGroup);
  const largestCategoryPct = largestBucketPct("category");
  const largestGroupPct = largestBucketPct("group");
  const hhiEquity = symbolPcts.reduce((s, x) => s + (x.pctOfEquity / 100) ** 2, 0);
  const top3Pct = symbolPcts.slice(0, 3).reduce((s, x) => s + x.pctOfEquity, 0);
  const candidateSymbolPct = pct(post.get(candSymbol)!.grossEur);

  // Correlation: candidate vs every other held symbol. A constant
  // series makes correlation undefined — that is a veto, not a 0.
  const correlations: { symbol: string; correlation: number }[] = [];
  let correlationError: string | null = null;
  const otherHeld = [...holdings.values()].filter((h) => h.symbol !== candSymbol);
  if (otherHeld.length > 0) {
    const candSeries = series.get(candSymbol)!;
    for (const h of otherHeld) {
      try {
        correlations.push({
          symbol: h.symbol,
          correlation: pearsonCorrelation(candSeries, series.get(h.symbol)!),
        });
      } catch (e) {
        correlationError = e instanceof Error ? e.message : String(e);
        break;
      }
    }
    correlations.sort((a, b) => b.correlation - a.correlation || a.symbol.localeCompare(b.symbol));
  }
  const corrBySymbol = new Map(correlations.map((c) => [c.symbol, c.correlation]));
  const maxCorrelation = correlations.length > 0 ? correlations[0].correlation : null;
  const otherGross = otherHeld.reduce((s, h) => s + h.grossEur, 0);
  const weightedAvgCorrelation =
    correlations.length > 0 && otherGross > 0
      ? otherHeld.reduce(
          (s, h) => s + h.grossEur * (corrBySymbol.get(h.symbol) ?? 0),
          0,
        ) / otherGross
      : null;
  const clusterEur =
    post.get(candSymbol)!.grossEur +
    otherHeld
      .filter((h) => (corrBySymbol.get(h.symbol) ?? -Infinity) >= limits.correlatedClusterThreshold - EPS)
      .reduce((s, h) => s + h.grossEur, 0);
  const correlatedClusterPct = otherHeld.length > 0 ? pct(clusterEur) : null;

  const regime = regimeFromBenchmark(benchmark);

  const metrics: ConcentrationMetrics = {
    portfolioEquityEur: equity,
    existingGrossExposureEur: existingGross,
    postTradeGrossExposureEur: postGross,
    postTradeGrossPctOfEquity: pct(postGross),
    postTradeNetPctOfEquity: pct(postNet),
    candidateSymbolPostTradePctOfEquity: candidateSymbolPct,
    largestSymbol,
    candidateCategoryPostTradePctOfEquity: candidateCategoryPct,
    candidateGroupPostTradePctOfEquity: candidateGroupPct,
    largestCategoryPostTradePctOfEquity: largestCategoryPct,
    largestGroupPostTradePctOfEquity: largestGroupPct,
    hhiEquity,
    effectivePositionsEquity: hhiEquity > 0 ? 1 / hhiEquity : Infinity,
    top3PctOfEquity: top3Pct,
    distinctSymbolsPostTrade: post.size,
    correlationObservations: returnDates !== null ? returnDates.length : null,
    maxCandidateCorrelation: maxCorrelation,
    weightedAvgCandidateCorrelation: weightedAvgCorrelation,
    correlatedClusterPctOfEquity: correlatedClusterPct,
  };

  const le = (value: number, threshold: number) => value <= threshold + EPS;
  const corrDetail = (what: string) =>
    correlationError !== null
      ? `correlation undefined, fail closed: ${correlationError}`
      : otherHeld.length === 0
        ? `no other held symbols — ${what} not applicable`
        : what;

  const checks: ConcentrationCheck[] = [
    {
      id: "input_valid",
      status: "pass",
      detail: "equity, book, candidate, aligned returns and benchmark present, fresh and internally consistent",
      value: null,
      threshold: null,
    },
    {
      id: "single_symbol_concentration",
      status: le(largestSymbol.pctOfEquity, limits.maxSingleSymbolPctOfEquity) ? "pass" : "fail",
      detail: `largest post-trade symbol is ${largestSymbol.pctOfEquity.toFixed(2)}% of equity (candidate symbol ${candidateSymbolPct.toFixed(2)}%), limit ${limits.maxSingleSymbolPctOfEquity}%`,
      value: largestSymbol.pctOfEquity,
      threshold: limits.maxSingleSymbolPctOfEquity,
    },
    {
      id: "category_concentration",
      status: le(largestCategoryPct, limits.maxCategoryPctOfEquity) ? "pass" : "fail",
      detail: `largest post-trade category bucket anywhere in the book is ${largestCategoryPct.toFixed(2)}% of equity (gross; candidate category ${candidateCategoryPct.toFixed(2)}%), limit ${limits.maxCategoryPctOfEquity}%`,
      value: largestCategoryPct,
      threshold: limits.maxCategoryPctOfEquity,
    },
    {
      id: "group_concentration",
      status: le(largestGroupPct, limits.maxGroupPctOfEquity) ? "pass" : "fail",
      detail: `largest post-trade group bucket anywhere in the book is ${largestGroupPct.toFixed(2)}% of equity (gross; candidate group ${candidateGroupPct.toFixed(2)}%), limit ${limits.maxGroupPctOfEquity}%`,
      value: largestGroupPct,
      threshold: limits.maxGroupPctOfEquity,
    },
    {
      id: "gross_exposure",
      status: le(metrics.postTradeGrossPctOfEquity, limits.maxGrossExposurePctOfEquity) ? "pass" : "fail",
      detail: `post-trade gross exposure ${metrics.postTradeGrossPctOfEquity.toFixed(2)}% of equity (net ${metrics.postTradeNetPctOfEquity.toFixed(2)}%), limit ${limits.maxGrossExposurePctOfEquity}% (no leverage)`,
      value: metrics.postTradeGrossPctOfEquity,
      threshold: limits.maxGrossExposurePctOfEquity,
    },
    {
      id: "hhi_concentration",
      status: le(hhiEquity, limits.maxHhiEquity) ? "pass" : "fail",
      detail: `equity-weighted HHI ${hhiEquity.toFixed(4)} (~${metrics.effectivePositionsEquity.toFixed(1)} effective positions incl. cash dilution; top-3 ${top3Pct.toFixed(2)}% of equity), limit ${limits.maxHhiEquity}`,
      value: hhiEquity,
      threshold: limits.maxHhiEquity,
    },
    {
      id: "candidate_correlation",
      status:
        correlationError !== null
          ? "fail"
          : maxCorrelation === null || le(maxCorrelation, limits.maxCandidateCorrelation)
            ? "pass"
            : "fail",
      detail: corrDetail(
        maxCorrelation === null
          ? "candidate correlation"
          : `highest candidate-vs-held correlation ${maxCorrelation.toFixed(3)} (n=${returnDates?.length}), limit ${limits.maxCandidateCorrelation}`,
      ),
      value: maxCorrelation,
      threshold: limits.maxCandidateCorrelation,
    },
    {
      id: "weighted_avg_correlation",
      status:
        correlationError !== null
          ? "fail"
          : weightedAvgCorrelation === null || le(weightedAvgCorrelation, limits.maxWeightedAvgCorrelation)
            ? "pass"
            : "fail",
      detail: corrDetail(
        weightedAvgCorrelation === null
          ? "weighted-average correlation"
          : `gross-weighted average candidate-vs-held correlation ${weightedAvgCorrelation.toFixed(3)}, limit ${limits.maxWeightedAvgCorrelation}`,
      ),
      value: weightedAvgCorrelation,
      threshold: limits.maxWeightedAvgCorrelation,
    },
    {
      id: "correlated_cluster",
      status:
        correlationError !== null
          ? "fail"
          : correlatedClusterPct === null ||
              le(correlatedClusterPct, limits.maxCorrelatedClusterPctOfEquity)
            ? "pass"
            : "fail",
      detail: corrDetail(
        correlatedClusterPct === null
          ? "correlated cluster"
          : `candidate + holdings correlated >= ${limits.correlatedClusterThreshold} are ${correlatedClusterPct.toFixed(2)}% of equity, limit ${limits.maxCorrelatedClusterPctOfEquity}%`,
      ),
      value: correlatedClusterPct,
      threshold: limits.maxCorrelatedClusterPctOfEquity,
    },
    {
      id: "regime_not_stressed",
      status: regime.state === "stressed" ? "fail" : "pass",
      detail: `benchmark regime ${regime.state}: ${regime.reasons.join("; ")}`,
      value: regime.annualizedVolatilityPct,
      threshold: REGIME_THRESHOLDS.stressedVolatilityPct,
    },
  ];

  return finish(checks, metrics, regime, correlations);
}
