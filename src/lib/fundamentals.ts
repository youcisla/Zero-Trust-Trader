// Fundamentals — ROE, profit margin, debt/equity — from filings, never a guess.
// 1. SEC EDGAR companyfacts (US tickers): NetIncomeLoss, Revenues,
//    StockholdersEquity, Liabilities. ROE = NI/Equity, margin = NI/Revenue,
//    D/E = Liabilities/Equity (total liabilities, conservative).
//    NI and revenue must be PERIOD-MATCHED annual/TTM values: same start
//    and end dates, duration ~300–400 days. A quarterly NI over an annual
//    revenue (or vice versa) is rejected, not mixed.
// 2. Manual EU rows (from the annual report, with source + date) for CAC 40
//    names EDGAR does not cover. Unknown = FAIL (fail closed), including
//    unknown debt/equity for a company.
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
  { roePct: number | null; profitMarginPct: number | null; debtEquity: number | null; source: string; date: string }
> = {
  "AI.PA": {
    roePct: 13.4,
    profitMarginPct: 13.1,
    debtEquity: 0.48,
    source: "Air Liquide FY2025 — ROE 13.4%, net margin 13.1%, debt/equity 0.48x",
    date: "2025-FY",
  },
  "TTE.PA": {
    roePct: 11.37,
    profitMarginPct: 7.33,
    debtEquity: 0.52,
    source: "TotalEnergies Form 20-F FY2025 via firmsworld — ROE 11.37%, PAT margin 7.33%, Debt/Equity 0.52x",
    date: "2025-FY",
  },
  "SW.PA": {
    roePct: null,
    profitMarginPct: null,
    debtEquity: null,
    source: "not yet added — add from annual report",
    date: "",
  },
};

type FactEntry = { val?: number; start?: string; end?: string; form?: string };
type Facts = Record<string, unknown>;

function entries(facts: Facts, tag: string): FactEntry[] {
  try {
    const units = (facts[tag] as { units: Record<string, FactEntry[]> })?.units;
    if (!units) return [];
    return Object.values(units)
      .flat()
      .filter(
        (v) =>
          typeof v.val === "number" &&
          Number.isFinite(v.val) &&
          (v.form === "10-K" || v.form === "10-Q" || v.form === "20-F"),
      );
  } catch {
    return [];
  }
}

function durationDays(e: FactEntry): number | null {
  if (!e.start || !e.end) return null;
  const ms = Date.parse(e.end) - Date.parse(e.start);
  return Number.isFinite(ms) ? ms / 86_400_000 : null;
}

/** Latest period-matched annual/TTM NI+revenue pair (same start+end,
 *  300–400 day duration). Exported for unit tests. */
export function periodMatchedAnnual(
  facts: Facts,
): { ni: number; rev: number; start: string; end: string } | null {
  const annual = (list: FactEntry[]) =>
    list.filter((e) => {
      const d = durationDays(e);
      return d != null && d >= 300 && d <= 400 && e.start && e.end;
    });
  const niList = annual(entries(facts, "NetIncomeLoss"));
  const revList = [
    ...annual(entries(facts, "Revenues")),
    ...annual(entries(facts, "RevenueFromContractWithCustomerExcludingAssessedTax")),
  ];
  let best: { ni: number; rev: number; start: string; end: string } | null = null;
  for (const ni of niList) {
    const rev = revList.find((r) => r.start === ni.start && r.end === ni.end);
    if (!rev) continue;
    if (!best || (ni.end ?? "") > best.end) {
      best = { ni: ni.val!, rev: rev.val!, start: ni.start!, end: ni.end! };
    }
  }
  return best;
}

/** Latest point-in-time (balance-sheet) value for a tag. */
function latestInstant(facts: Facts, tag: string): number | null {
  const vals = entries(facts, tag).filter((e) => e.end && (!e.start || e.start === e.end));
  if (!vals.length) return null;
  vals.sort((a, b) => (a.end ?? "").localeCompare(b.end ?? ""));
  return vals[vals.length - 1].val!;
}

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

async function secFundamentals(ticker: string): Promise<FundamentalsResult> {
  const base: FundamentalsResult = { ticker, source: "SEC EDGAR", status: "unknown", pass: false, applicable: true };
  try {
    const cikNum = await cikFor(ticker);
    if (cikNum == null) return { ...base, reason: "no CIK" };
    const cik = String(cikNum).padStart(10, "0");
    const factsRes = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
      headers: UA,
      signal: AbortSignal.timeout(20000),
    });
    if (!factsRes.ok) return { ...base, reason: `HTTP ${factsRes.status}` };
    const facts = ((await factsRes.json()) as { facts: { "us-gaap": Facts } }).facts["us-gaap"];
    const pair = periodMatchedAnnual(facts);
    const eq = latestInstant(facts, "StockholdersEquity");
    let liab = latestInstant(facts, "Liabilities");
    if (liab == null && eq != null) {
      // Derive total liabilities from LiabilitiesAndStockholdersEquity − equity.
      const lse = latestInstant(facts, "LiabilitiesAndStockholdersEquity");
      if (lse != null) liab = lse - eq;
    }
    if (!pair) {
      return {
        ...base,
        reason: "no period-matched annual/TTM net income + revenue in SEC filings — unknown = fail",
      };
    }
    if (eq == null || eq === 0 || pair.rev === 0) {
      return { ...base, reason: "missing equity/revenue — unknown = fail" };
    }
    const roePct = (pair.ni / eq) * 100;
    const profitMarginPct = (pair.ni / pair.rev) * 100;
    const debtEquity = liab != null ? liab / eq : null;
    const period = `${pair.start}..${pair.end}`;
    if (debtEquity == null) {
      return {
        ticker,
        source: "SEC EDGAR companyfacts (period-matched annual/TTM)",
        status: "fail",
        reason: "debt/equity unknown in SEC filings — unknown = fail for a company",
        roePct: Math.round(roePct * 10) / 10,
        profitMarginPct: Math.round(profitMarginPct * 10) / 10,
        debtEquity: null,
        pass: false,
        applicable: true,
        period,
      };
    }
    const pass = roePct > 10 && profitMarginPct > 10 && debtEquity < 1.5;
    return {
      ticker,
      source: "SEC EDGAR companyfacts (period-matched annual/TTM)",
      status: pass ? "pass" : "fail",
      roePct: Math.round(roePct * 10) / 10,
      profitMarginPct: Math.round(profitMarginPct * 10) / 10,
      debtEquity: Math.round(debtEquity * 100) / 100,
      pass,
      applicable: true,
      period,
    };
  } catch {
    return { ...base, reason: "fundamentals provider unavailable (raw error not exposed)" };
  }
}

function manualFundamentals(ticker: string): FundamentalsResult | null {
  const row = MANUAL[ticker.toUpperCase()];
  if (!row) return null;
  if (row.roePct == null || row.profitMarginPct == null) {
    return { ticker, source: "manual", status: "unknown", reason: "incomplete manual row", pass: false, applicable: true };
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
  if (!ticker.includes(".")) {
    const sec = await secFundamentals(ticker);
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
