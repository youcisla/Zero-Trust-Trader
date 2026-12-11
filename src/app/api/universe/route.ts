import { NextResponse } from "next/server";
import { searchUniverse, UNIVERSE_COUNTS } from "@/lib/universe";
import { scanInstruments } from "@/lib/yahoo";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Searchable catalogue: ?q=&category=&page=&pageSize=&withPrices=1
// Without prices it is instant (catalogue only). With prices, only the
// requested page is fetched from Yahoo (batched + cached server-side),
// and unavailable symbols come back available:false, never invented.
export async function GET(req: Request) {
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
  let scanned = 0;
  if (withPrices) {
    const rows = await scanInstruments(slice);
    scanned = rows.filter((r) => r.available).length;
    items = rows;
    if (sort === "momentum") items = [...rows].sort((a, b) => (b.momentumPct ?? -999) - (a.momentumPct ?? -999));
    if (sort === "price") items = [...rows].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
  }
  return NextResponse.json({
    status: "ok", source: "Catalogue: Yahoo Finance symbols. Prices: Yahoo Finance chart API (no key). eToro market-data enriches portfolio instruments when connected.",
    q, category, page, pageSize, total, pages: Math.max(1, Math.ceil(total / pageSize)),
    counts: UNIVERSE_COUNTS, scanned, scanned_of: withPrices ? slice.length : 0,
    universe_total: UNIVERSE_COUNTS.all, items, as_of: new Date().toISOString(),
    note: "Listing is not a promise of a live price. Meme coins are extremely high risk. Not financial advice.",
  });
}
