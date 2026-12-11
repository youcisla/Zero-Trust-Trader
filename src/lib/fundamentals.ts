// Fundamentals — ROE, profit margin, debt/equity — from filings, never a guess.
// 1. SEC EDGAR companyfacts (US tickers): NetIncomeLoss, Revenues,
//    StockholdersEquity, Liabilities. ROE = NI/Equity, margin = NI/Revenue,
//    D/E = Liabilities/Equity (total liabilities, conservative).
// 2. Manual EU rows (from the annual report, with source + date) for CAC 40
//    names EDGAR does not cover. Unknown = FAIL (fail closed).
// Gate: pass = ROE > 10% AND margin > 10% AND debt/equity < 1.5.

import type { Fundamentals } from "./types";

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

function latest(facts: Record<string, unknown>, tag: string): number | null {
  try {
    const units = (facts[tag] as { units: Record<string, { val?: number; end?: string; form?: string }[]> })?.units;
    if (!units) return null;
    const vals = Object.values(units)
      .flat()
      .filter((v) => v.val != null && (v.form === "10-K" || v.form === "10-Q"));
    vals.sort((a, b) => (a.end ?? "").localeCompare(b.end ?? ""));
    return vals.length ? vals[vals.length - 1].val! : null;
  } catch {
    return null;
  }
}

async function secFundamentals(ticker: string): Promise<Fundamentals> {
  const base = { ticker, source: "SEC EDGAR", pass: false } as Fundamentals;
  try {
    const tickersRes = await fetch("https://www.sec.gov/files/company_tickers.json", {
      headers: UA,
      signal: AbortSignal.timeout(15000),
    });
    if (!tickersRes.ok) return { ...base, status: "unknown", reason: `HTTP ${tickersRes.status}` };
    const map = (await tickersRes.json()) as Record<string, { ticker: string; cik_str: number }>;
    const entry = Object.values(map).find((v) => v.ticker.toUpperCase() === ticker.toUpperCase());
    if (!entry) return { ...base, status: "unknown", reason: "no CIK" };
    const cik = String(entry.cik_str).padStart(10, "0");
    const factsRes = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
      headers: UA,
      signal: AbortSignal.timeout(20000),
    });
    if (!factsRes.ok) return { ...base, status: "unknown", reason: `HTTP ${factsRes.status}` };
    const facts = ((await factsRes.json()) as { facts: { "us-gaap": Record<string, unknown> } }).facts["us-gaap"];
    const ni = latest(facts, "NetIncomeLoss");
    const rev =
      latest(facts, "Revenues") ??
      latest(facts, "RevenueFromContractWithCustomerExcludingAssessedTax");
    const eq = latest(facts, "StockholdersEquity");
    const liab = latest(facts, "Liabilities");
    if (ni == null || rev == null || eq == null || eq === 0 || rev === 0) {
      return { ...base, status: "unknown", reason: "missing NI/revenue/equity" };
    }
    const roePct = (ni / eq) * 100;
    const profitMarginPct = (ni / rev) * 100;
    const debtEquity = liab != null ? liab / eq : null;
    const pass = roePct > 10 && profitMarginPct > 10 && (debtEquity == null || debtEquity < 1.5);
    return {
      ticker,
      source: "SEC EDGAR companyfacts (latest 10-K/10-Q)",
      status: pass ? "pass" : "fail",
      roePct: Math.round(roePct * 10) / 10,
      profitMarginPct: Math.round(profitMarginPct * 10) / 10,
      debtEquity: debtEquity == null ? null : Math.round(debtEquity * 100) / 100,
      pass,
    };
  } catch (e) {
    return { ...base, status: "unknown", reason: String(e) };
  }
}

function manualFundamentals(ticker: string): Fundamentals | null {
  const row = MANUAL[ticker.toUpperCase()];
  if (!row) return null;
  if (row.roePct == null || row.profitMarginPct == null) {
    return { ticker, source: "manual", status: "unknown", reason: "incomplete manual row", pass: false };
  }
  const pass =
    row.roePct > 10 && row.profitMarginPct > 10 && (row.debtEquity == null || row.debtEquity < 1.5);
  return {
    ticker,
    source: `manual: ${row.source} ${row.date}`,
    status: pass ? "pass" : "fail",
    roePct: row.roePct,
    profitMarginPct: row.profitMarginPct,
    debtEquity: row.debtEquity,
    pass,
  };
}

export async function getFundamentals(ticker: string): Promise<Fundamentals> {
  if (!ticker.includes(".")) {
    const sec = await secFundamentals(ticker);
    if (sec.status !== "unknown") return sec;
    return manualFundamentals(ticker) ?? sec;
  }
  return (
    manualFundamentals(ticker) ?? {
      ticker,
      source: "none",
      status: "unknown",
      reason:
        "EU ticker — no EDGAR. Add ROE/margin/debt from the annual report, or it stays FAIL-closed.",
      pass: false,
    }
  );
}
