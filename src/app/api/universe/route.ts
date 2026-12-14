import { NextResponse } from "next/server";
import { searchUniverse, UNIVERSE_COUNTS } from "@/lib/universe";
import { scanInstruments } from "@/lib/yahoo";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";
import {
  summarizeCostEligibilityWithJoinedCurrency,
  type CurrencySourceRow,
} from "@/lib/cost-eligibility";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Searchable catalogue: ?q=&category=&page=&pageSize=&withPrices=1
// Without prices it is instant (catalogue only). With prices, only the
// requested page is fetched from Yahoo (batched + cached server-side),
// and unavailable symbols come back available:false, never invented.
export async function GET(req: Request) {
  const rl = rateLimit(req, "universe", 120);
  if (!rl.ok)
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } });
  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? "";
  const category = url.searchParams.get("category") ?? "all";
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);
  const pageSize = Math.min(50, Math.max(5, Number(url.searchParams.get("pageSize") ?? 25) || 25));
  const withPrices = url.searchParams.get("withPrices") === "1";
  const sort = url.searchParams.get("sort") ?? "catalogue";
  const all = searchUniverse(q, category);
  const total = all.length;
  const slice = all.slice((page - 1) * pageSize, page * pageSize);
  let items: unknown[] = slice;
  // Same convention as /api/scan: scanned/requested = attempted,
  // available = priced, unavailable[] = failures with errors.
  let available = 0;
  let unavailable: { ticker: string; error: string | null }[] = [];
  // PERF-07 currency source: Yahoo chart meta.currency carried on each
  // scan row (yahoo.ts parseYahooChart -> fetchCloses -> scanOne).
  // Only successfully scanned rows join — an unavailable row's
  // currency (usually null) is not treated as verified, and no extra
  // catalogue-wide fan-out is fired to widen coverage.
  let currencySource: CurrencySourceRow[] = [];
  if (withPrices) {
    const rows = await scanInstruments(slice);
    available = rows.filter((r) => r.available).length;
    currencySource = rows
      .filter((r) => r.available)
      .map((r) => ({ symbol: r.ticker, currency: r.currency }));
    unavailable = rows.filter((r) => !r.available).map((r) => ({ ticker: r.ticker, error: r.error ?? null }));
    items = rows;
    if (sort === "momentum") items = [...rows].sort((a, b) =>
      Number(a.momentum_excluded) - Number(b.momentum_excluded) ||
      (b.momentumPct ?? -999) - (a.momentumPct ?? -999));
    if (sort === "price") items = [...rows].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
  }
  const scanned = withPrices ? slice.length : 0;
  return NextResponse.json({
    status: "ok", source: "Catalogue: Yahoo Finance symbols. Prices: Yahoo Finance chart API (no key). eToro market-data enriches portfolio instruments when connected.",
    q, category, page, pageSize, total, pages: Math.max(1, Math.ceil(total / pageSize)),
    counts: UNIVERSE_COUNTS, scanned, requested: scanned, available, unavailable,
    // PERF-07: honest cost-gate eligibility over the filtered catalogue,
    // with currency joined by exact symbol from the scanned page rows
    // above (Yahoo meta.currency). Without withPrices=1 nothing is
    // joined and eligible stays 0 with currency_unknown reasons; with
    // it, eligible is the confirmed subset among joined rows and
    // currency_join reports coverage — never inferred from symbol
    // suffixes, schedule still unverified.
    cost_eligibility: summarizeCostEligibilityWithJoinedCurrency(
      all.map((i) => ({ symbol: i.symbol, category: i.category, kind: i.kind })),
      currencySource,
      { source: withPrices ? "yahoo_chart_meta" : "none" },
    ),
    scanned_of: scanned,
    universe_total: UNIVERSE_COUNTS.all, catalogue_total: UNIVERSE_COUNTS.all,
    items, as_of: new Date().toISOString(),
    note: "Listing is not a promise of a live price. Yields/^VIX are indicators (momentum_excluded), not momentum candidates. Meme coins are extremely high risk. Not financial advice.",
  });
}
