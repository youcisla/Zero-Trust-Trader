// Fundamentals — ROE, profit margin, debt/equity — from filings, never a guess.
// 1. SEC EDGAR companyfacts (US tickers): NetIncomeLoss, Revenues,
//    StockholdersEquity, Liabilities. ROE = NI/Equity, margin = NI/Revenue,
//    D/E = Liabilities/Equity (total liabilities, conservative).
//    NI and revenue must be PERIOD-MATCHED annual/TTM values: same start
//    and end dates, duration ~300–400 days. A quarterly NI over an annual
//    revenue (or vice versa) is rejected, not mixed.
//    Foreign filers may use IFRS instead; European listings of a company that
//    files with the SEC are mapped to it (SEC_TICKER).
// 2. Manual EU rows (from the annual report, with source + date) for CAC 40
//    names EDGAR does not cover. Unknown = FAIL (fail closed), including
//    unknown debt/equity for a company, and figures that are out of date.
// 3. Non-company asset classes (ETF/index/crypto/forex/commodity/bond):
//    this gate is explicitly NOT APPLICABLE (applicable:false) — that is
//    different from "unknown company data", which fails.
// Gate (companies): pass = ROE > 10% AND margin > 10% AND debt/equity < 1.5.

import type { Fundamentals } from "./types";

export type FundamentalsResult = Fundamentals & {
  /** false only for non-company asset classes (explicit N/A). */
  applicable: boolean;
  /** e.g. "FY2025 (2024-10-01..2025-09-30)" for SEC period-matched rows. */
  period?: string;
};

const UA = {
  "User-Agent": "Zero-Trust-Trader youcef@example.com",
  Accept: "application/json",
};

// Manual EU rows — copied from the project's fundamentals_manual.json
// (Air Liquide FY2025, TotalEnergies Form 20-F FY2025). SW.PA is
// incomplete on purpose: unknown stays FAIL, never a pass.
const MANUAL: Record<
  string,
  { roePct: number | null; profitMarginPct: number | null; debtEquity: number | null; source: string; date: string; periodEnd: string }
> = {
  "AI.PA": {
    roePct: 13.4,
    profitMarginPct: 13.1,
    debtEquity: 0.48,
    source: "Air Liquide FY2025 — ROE 13.4%, net margin 13.1%, debt/equity 0.48x",
    date: "2025-FY",
    periodEnd: "2025-12-31",
  },
  "TTE.PA": {
    roePct: 11.37,
    profitMarginPct: 7.33,
    debtEquity: 0.52,
    source: "TotalEnergies Form 20-F FY2025 via firmsworld — ROE 11.37%, PAT margin 7.33%, Debt/Equity 0.52x",
    date: "2025-FY",
    periodEnd: "2025-12-31",
  },
  "SW.PA": {
    roePct: null,
    profitMarginPct: null,
    debtEquity: null,
    source: "not yet added — add from annual report",
    date: "",
    periodEnd: "",
  },
};

type FactEntry = { val?: number; start?: string; end?: string; form?: string };
type Facts = Record<string, unknown>;

/** Annual figures older than this no longer describe the company. A year
 *  between reports plus the slowest filing deadline (Form 20-F, four months)
 *  is about 16 months; 18 leaves room for a late filer, not a missed year. */
export const MAX_FUNDAMENTALS_AGE_DAYS = 550;
const DAY_MS = 86_400_000;

/** Usable entries for a tag in ONE unit. Foreign filers report the same line
 *  in CNY and USD; pooling them divides one currency by another. */
function entries(facts: Facts, tag: string, unit: string): FactEntry[] {
  const units = (facts[tag] as { units?: Record<string, unknown> } | undefined)?.units;
  const list = units && Object.hasOwn(units, unit) ? units[unit] : null;
  if (!Array.isArray(list)) return [];
  return (list as FactEntry[]).filter(
    (v) =>
      typeof v?.val === "number" &&
      Number.isFinite(v.val) &&
      (v.form === "10-K" || v.form === "10-Q" || v.form === "20-F"),
  );
}

function unitsOf(facts: Facts, tag: string): string[] {
  const units = (facts[tag] as { units?: Record<string, unknown> } | undefined)?.units;
  return units && typeof units === "object" ? Object.keys(units) : [];
}

function durationDays(e: FactEntry): number | null {
  if (!e.start || !e.end) return null;
  const ms = Date.parse(e.end) - Date.parse(e.start);
  return Number.isFinite(ms) ? ms / DAY_MS : null;
}

/** False for a missing, unparseable, future or too old date. */
function isCurrent(end: string, now: Date): boolean {
  const age = (now.getTime() - Date.parse(end)) / DAY_MS;
  return Number.isFinite(age) && age >= 0 && age <= MAX_FUNDAMENTALS_AGE_DAYS;
}

/** Line items that belong together. IFRS profit is stated for the owners and
 *  for the group: each is only ever divided by equity on the same basis. */
type Basis = { label: string; income: string; revenue: string[]; equity: string; liabilities: string; total: string };
const US_GAAP: Basis = {
  label: "us-gaap", income: "NetIncomeLoss",
  revenue: ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax"],
  equity: "StockholdersEquity", liabilities: "Liabilities", total: "LiabilitiesAndStockholdersEquity",
};
const IFRS = { revenue: ["Revenue", "RevenueFromContractsWithCustomers"], liabilities: "Liabilities", total: "EquityAndLiabilities" };
const IFRS_BASES: Basis[] = [
  { ...IFRS, label: "IFRS, owners of the parent", income: "ProfitLossAttributableToOwnersOfParent", equity: "EquityAttributableToOwnersOfParent" },
  { ...IFRS, label: "IFRS, whole group", income: "ProfitLoss", equity: "Equity" },
];

type AnnualPair = { ni: number; rev: number; start: string; end: string; unit: string };

/** Latest period-matched annual/TTM NI+revenue pair: same currency, same
 *  start+end, 300–400 day duration. Exported for unit tests. */
export function periodMatchedAnnual(facts: Facts, basis: Basis = US_GAAP): AnnualPair | null {
  const annual = (list: FactEntry[]) =>
    list.filter((e) => {
      const d = durationDays(e);
      return d != null && d >= 300 && d <= 400;
    });
  let best: AnnualPair | null = null;
  // USD first, so equal period ends resolve the same way every time.
  const units = unitsOf(facts, basis.income).sort(
    (a, b) => Number(b === "USD") - Number(a === "USD") || a.localeCompare(b),
  );
  for (const unit of units) {
    const revList = basis.revenue.flatMap((tag) => annual(entries(facts, tag, unit)));
    for (const ni of annual(entries(facts, basis.income, unit))) {
      const rev = revList.find((r) => r.start === ni.start && r.end === ni.end);
      if (rev && (!best || ni.end! > best.end))
        best = { ni: ni.val!, rev: rev.val!, start: ni.start!, end: ni.end!, unit };
    }
  }
  return best;
}

/** Latest balance sheet that states equity AND liabilities on the same date.
 *  A company can stop filing one tag: Dover's last `Liabilities` entry is from
 *  2009, which passed as low debt against 2026 equity. */
function latestBalanceSheet(
  facts: Facts, unit: string, basis: Basis,
): { equity: number; liabilities: number | null; end: string } | null {
  const byDate = (tag: string) =>
    new Map(
      entries(facts, tag, unit)
        .filter((e) => e.end && (!e.start || e.start === e.end))
        .map((e) => [e.end!, e.val!]),
    );
  const equity = byDate(basis.equity);
  const direct = byDate(basis.liabilities);
  const total = byDate(basis.total);
  const dates = [...equity.keys()].sort().reverse();
  for (const end of dates) {
    const eq = equity.get(end)!;
    const liabilities = direct.get(end) ?? (total.has(end) ? total.get(end)! - eq : null);
    if (liabilities != null) return { equity: eq, liabilities, end };
  }
  return dates.length ? { equity: equity.get(dates[0])!, liabilities: null, end: dates[0] } : null;
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** The company gate on one filer's facts, on one basis. Pure; unknown never passes. */
export function assessCompanyFacts(ticker: string, facts: Facts, now: Date, basis: Basis = US_GAAP): FundamentalsResult {
  const unknown = (reason: string): FundamentalsResult => ({
    ticker, source: "SEC EDGAR", status: "unknown", pass: false, applicable: true, reason,
  });
  const pair = periodMatchedAnnual(facts, basis);
  if (!pair)
    return unknown("no period-matched annual/TTM net income + revenue in SEC filings — unknown = fail");
  if (!isCurrent(pair.end, now))
    return unknown(`latest comparable annual figures end ${pair.end} — too old to describe the company today, unknown = fail`);
  const sheet = latestBalanceSheet(facts, pair.unit, basis);
  if (!sheet || sheet.equity === 0 || pair.rev === 0)
    return unknown("missing equity/revenue — unknown = fail");
  if (!isCurrent(sheet.end, now) || sheet.end < pair.end)
    return unknown(`latest complete balance sheet is dated ${sheet.end} — older than the ${pair.end} results or out of date, unknown = fail`);
  const roePct = (pair.ni / sheet.equity) * 100;
  const profitMarginPct = (pair.ni / pair.rev) * 100;
  const shown = {
    ticker, source: `SEC EDGAR companyfacts (period-matched annual/TTM, ${basis.label}, ${pair.unit})`, applicable: true,
    roePct: round(roePct, 1), profitMarginPct: round(profitMarginPct, 1),
    period: `${pair.start}..${pair.end}`,
  };
  if (sheet.liabilities == null)
    return {
      ...shown, status: "fail", pass: false, debtEquity: null,
      reason: "debt/equity unknown in SEC filings — unknown = fail for a company",
    };
  const debtEquity = sheet.liabilities / sheet.equity;
  const pass = roePct > 10 && profitMarginPct > 10 && debtEquity >= 0 && debtEquity < 1.5;
  return { ...shown, status: pass ? "pass" : "fail", debtEquity: round(debtEquity, 2), pass };
}

/** Everything a filer states, under whichever accounting rules it uses. The
 *  most recent results win, then the first basis that is complete. */
export function assessFiler(ticker: string, filed: { usGaap?: Facts; ifrs?: Facts }, now: Date): FundamentalsResult {
  const options = [
    { facts: filed.usGaap ?? {}, basis: US_GAAP },
    ...IFRS_BASES.map((basis) => ({ facts: filed.ifrs ?? {}, basis })),
  ].map(({ facts, basis }) => ({
    end: periodMatchedAnnual(facts, basis)?.end ?? "",
    result: assessCompanyFacts(ticker, facts, now, basis),
  }));
  const latest = options.reduce((max, o) => (o.end > max ? o.end : max), "");
  const current = options.filter((o) => o.end === latest);
  return (current.find((o) => o.result.status !== "unknown") ?? current[0]).result;
}

/** European listings whose company files annual reports with the SEC, by SEC
 *  ticker. Each was matched to the registrant's name on 2026-12-25. */
export const SEC_TICKER: Readonly<Record<string, string>> = {
  "SAP.DE": "SAP", "FME.DE": "FMS", "DBK.DE": "DB", "QIA.DE": "QGEN", "SAN.PA": "SNY",
  "TTE.PA": "TTE", "STMPA.PA": "STM", "MT.AS": "MT", "HSBA.L": "HSBC", "SHEL.L": "SHEL",
  "AZN.L": "AZN", "GSK.L": "GSK", "BP.L": "BP", "ULVR.L": "UL", "DGE.L": "DEO", "RIO.L": "RIO",
};

// SEC ticker→CIK map is large and static: fetch once per instance.
let cikMapCache: Map<string, number> | null = null;
async function cikFor(ticker: string): Promise<number | null> {
  if (!cikMapCache) {
    const res = await fetch("https://www.sec.gov/files/company_tickers.json", {
      headers: UA,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`SEC ticker map HTTP ${res.status}`);
    const map = (await res.json()) as Record<string, { ticker: string; cik_str: number }>;
    cikMapCache = new Map(Object.values(map).map((v) => [v.ticker.toUpperCase(), v.cik_str]));
  }
  return cikMapCache.get(ticker.toUpperCase()) ?? null;
}

// Fundamentals change quarterly at most: cache per ticker (per instance).
const fundCache = new Map<string, { ts: number; value: FundamentalsResult }>();
const FUND_CACHE_MS = 6 * 60 * 60 * 1000;

async function secFundamentals(ticker: string, secTicker: string, now: Date): Promise<FundamentalsResult> {
  const base: FundamentalsResult = { ticker, source: "SEC EDGAR", status: "unknown", pass: false, applicable: true };
  try {
    const cikNum = await cikFor(secTicker);
    if (cikNum == null) return { ...base, reason: "no CIK" };
    const cik = String(cikNum).padStart(10, "0");
    const factsRes = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
      headers: UA,
      signal: AbortSignal.timeout(20000),
    });
    if (!factsRes.ok) return { ...base, reason: `HTTP ${factsRes.status}` };
    const { facts } = (await factsRes.json()) as { facts?: { "us-gaap"?: Facts; "ifrs-full"?: Facts } };
    return assessFiler(ticker, { usGaap: facts?.["us-gaap"], ifrs: facts?.["ifrs-full"] }, now);
  } catch {
    return { ...base, reason: "fundamentals provider unavailable (raw error not exposed)" };
  }
}

/** Exported for unit tests. */
export function manualFundamentals(ticker: string, now = new Date()): FundamentalsResult | null {
  const row = MANUAL[ticker.toUpperCase()];
  if (!row) return null;
  if (row.roePct == null || row.profitMarginPct == null) {
    return { ticker, source: "manual", status: "unknown", reason: "incomplete manual row", pass: false, applicable: true };
  }
  if (!isCurrent(row.periodEnd, now)) {
    return { ticker, source: "manual", status: "unknown", reason: `manual figures end ${row.periodEnd || "at an unknown date"} — out of date, unknown = fail`, pass: false, applicable: true };
  }
  if (row.debtEquity == null) {
    return {
      ticker,
      source: `manual: ${row.source} ${row.date}`,
      status: "fail",
      reason: "debt/equity unknown in manual row — unknown = fail for a company",
      roePct: row.roePct,
      profitMarginPct: row.profitMarginPct,
      debtEquity: null,
      pass: false,
      applicable: true,
    };
  }
  const pass = row.roePct > 10 && row.profitMarginPct > 10 && row.debtEquity < 1.5;
  return {
    ticker,
    source: `manual: ${row.source} ${row.date}`,
    status: pass ? "pass" : "fail",
    roePct: row.roePct,
    profitMarginPct: row.profitMarginPct,
    debtEquity: row.debtEquity,
    pass,
    applicable: true,
  };
}

/**
 * @param category universe category when known. Anything other than
 * "companies" makes this gate explicitly N/A (applicable:false,
 * pass:false so a consumer that ignores `applicable` still fails closed;
 * the decision gate treats N/A as passed-with-note).
 */
export async function getFundamentals(
  ticker: string,
  category?: string,
): Promise<FundamentalsResult> {
  if (category && category !== "companies") {
    return {
      ticker,
      source: "not applicable",
      status: "unknown",
      reason: `Fundamentals gate does not apply to ${category} — ROE/margin/debt are company concepts. Explicit N/A, not unknown-company data.`,
      pass: false,
      applicable: false,
    };
  }
  const key = ticker.toUpperCase();
  const hit = fundCache.get(key);
  if (hit && Date.now() - hit.ts < FUND_CACHE_MS) return hit.value;
  let value: FundamentalsResult;
  const secTicker = SEC_TICKER[key] ?? (ticker.includes(".") ? null : ticker);
  if (secTicker) {
    const sec = await secFundamentals(ticker, secTicker, new Date());
    value = sec.status !== "unknown" ? sec : (manualFundamentals(ticker) ?? sec);
  } else {
    value =
      manualFundamentals(ticker) ?? {
        ticker,
        source: "none",
        status: "unknown",
        reason:
          "EU ticker — no EDGAR. Add ROE/margin/debt from the annual report, or it stays FAIL-closed.",
        pass: false,
        applicable: true,
      };
  }
  // Cache only settled answers, not transient fetch errors.
  if (value.status !== "unknown") fundCache.set(key, { ts: Date.now(), value });
  return value;
}
