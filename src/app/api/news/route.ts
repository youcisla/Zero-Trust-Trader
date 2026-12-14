import { NextResponse } from "next/server";
import { newsFor } from "@/lib/news";
import { logActivity } from "@/lib/state";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const rl = rateLimit(req, "news", 60);
  if (!rl.ok)
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } });
  const q = (new URL(req.url).searchParams.get("q") ?? "stock market").slice(0, 100);
  try {
    const row = await newsFor(q, 10);
    logActivity("news", `News for ${q}: ${row.total} headlines, sentiment ${row.sentimentScore}`);
    return NextResponse.json({
      query: row.query,
      items: row.items,
      total: row.total,
      sentiment_score: row.sentimentScore,
      sentimentScore: row.sentimentScore,
      pos: row.pos,
      neg: row.neg,
      sources: row.sources,
      headlines_considered: row.headlinesConsidered,
      duplicates_removed: row.duplicatesRemoved,
      stale_excluded: row.staleExcluded,
      undated_excluded: row.undatedExcluded,
      future_dated_excluded: row.futureDatedExcluded,
      max_headline_age_hours: row.maxHeadlineAgeHours,
      as_of: new Date().toISOString(),
      note: "Sentiment is a crude keyword count — noisy, not a fact. Each item links to its source; read the source before acting on a headline.",
    });
  } catch {
    return NextResponse.json({ error: "news_unavailable", message: "news source unavailable" }, { status: 502 });
  }
}
