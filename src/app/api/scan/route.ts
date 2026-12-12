import { NextResponse } from "next/server";
import { defaultScanSet, rankByMomentum, scanInstruments } from "@/lib/yahoo";
import { searchUniverse, UNIVERSE_COUNTS } from "@/lib/universe";
import { rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Default: representative cross-category sample, batched + cached.
// ?category=crypto&limit=100&offset=0 scans a slice of that category.
// Honest counts, one convention everywhere (same as /api/universe):
//   requested = scanned = symbols attempted in this batch
//   available = symbols Yahoo actually priced
//   unavailable[] = attempted symbols that failed, with the error
//   rows/top/bottom = priced rows momentum-ranked, yields/^VIX excluded
//   indicators[] = priced yields/^VIX, shown but never ranked
// Never claims the whole catalogue was scanned instantly.
export async function GET(req: Request) {
  // Cron: when CRON_SECRET is set, a request presenting as Vercel Cron
  // (or carrying an Authorization header) must prove it. Ordinary public
  // scans stay available but rate-limited below.
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  const looksLikeCron =
    (req.headers.get("user-agent") ?? "").includes("vercel-cron") || auth != null;
  if (cronSecret && looksLikeCron && auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "unauthorized_cron" }, { status: 401 });
  }
  const rl = rateLimit(req, "scan", 60);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: `Too many scan requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const url = new URL(req.url);
  const category = url.searchParams.get("category");
  const q = url.searchParams.get("q") ?? "";
  let batch; let total = UNIVERSE_COUNTS.all;
  if (category || q) {
    const all = searchUniverse(q, category ?? "all");
    total = all.length;
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
    batch = all.slice(offset, offset + limit);
  } else {
    batch = defaultScanSet(160);
  }
  const attempted = await scanInstruments(batch);
  const rows = rankByMomentum(attempted);
  const indicators = attempted.filter((r) => r.available && r.momentum_excluded);
  const unavailable = attempted
    .filter((r) => !r.available)
    .map((r) => ({ ticker: r.ticker, error: r.error }));
  const available = attempted.filter((r) => r.available).length;
  return NextResponse.json({
    status: "ok", mode: "paper-only, no live orders",
    deepseek_configured: Boolean(process.env.DEEPSEEK_API_KEY),
    jev_configured: Boolean(process.env.OPENROUTER_API_KEY),
    etoro_configured: Boolean(process.env.ETORO_CLIENT_ID),
    trade_republic_configured: false,
    top: rows.slice(0, 5), bottom: rows.slice(-5), rows, indicators, unavailable,
    n: rows.length, available,
    scanned: attempted.length, requested: attempted.length,
    universe_total: total, matching_total: total,
    catalogue_total: UNIVERSE_COUNTS.all,
    counts: UNIVERSE_COUNTS, source: "Yahoo Finance chart API (no key), batched + 5-min cache (failures not cached)",
    note: "Yields and ^VIX are indicators in `indicators`, excluded from momentum ranking. Leveraged/inverse/volatility ETFs and meme coins carry risk flags on their rows. Not financial advice.",
    as_of: new Date().toISOString(),
  });
}
