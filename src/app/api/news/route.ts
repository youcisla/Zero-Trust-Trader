import { NextResponse } from "next/server";
import { newsFor } from "@/lib/news";
import { logActivity } from "@/lib/state";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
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
      as_of: new Date().toISOString(),
      note: "Sentiment is a crude keyword count — noisy, not a fact. Each item links to its source; read the source before acting on a headline.",
    });
  } catch (e) {
    return NextResponse.json({ error: "news_unavailable", message: String(e) }, { status: 502 });
  }
}
