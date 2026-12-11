import { NextResponse } from "next/server";
import { scanAll, scanInstruments } from "@/lib/yahoo";
import { searchUniverse, UNIVERSE_COUNTS } from "@/lib/universe";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Default: representative cross-category sample, batched + cached.
// ?category=crypto&limit=100&offset=0 scans a slice of that category.
// Always reports scanned N of M — never claims the whole universe was
// scanned instantly.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const category = url.searchParams.get("category");
  const q = url.searchParams.get("q") ?? "";
  let rows; let total = UNIVERSE_COUNTS.all; let requested = 160;
  if (category || q) {
    const all = searchUniverse(q, category ?? "all");
    total = all.length;
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
    requested = Math.min(limit, Math.max(0, total - offset));
    rows = (await scanInstruments(all.slice(offset, offset + limit))).filter((r) => r.available);
    rows.sort((a, b) => (b.momentumPct ?? -999) - (a.momentumPct ?? -999));
  } else {
    rows = await scanAll(160);
  }
  return NextResponse.json({
    status: "ok", mode: "paper-only, no live orders",
    deepseek_configured: Boolean(process.env.DEEPSEEK_API_KEY),
    jev_configured: Boolean(process.env.OPENROUTER_API_KEY),
    etoro_configured: Boolean(process.env.ETORO_CLIENT_ID),
    trade_republic_configured: false,
    top: rows.slice(0, 5), bottom: rows.slice(-5), rows,
    n: rows.length, scanned: rows.length, requested, universe_total: total,
    counts: UNIVERSE_COUNTS, source: "Yahoo Finance chart API (no key), batched + 5-min cache",
    as_of: new Date().toISOString(),
  });
}
