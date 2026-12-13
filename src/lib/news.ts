// News from free RSS sources, no key. Every item carries source, link and
// time. Sentiment is a crude keyword count — NOT a verdict, never a fact.
// Sources: Google News RSS (per query + site:x.com), Yahoo Finance RSS.
// Reddit RSS was 403 from the VM on 2026-12-11; kept as best-effort only.

import type { NewsItem, NewsResult } from "./types";
import { findInstrument } from "./universe";

const UA = { "User-Agent": "Mozilla/5.0" };
const POS = [
  "beat", "beats", "record", "profit", "growth", "upgrade", "buyback",
  "dividend increase", "strong", "outperform", "guidance raised", "surge", "rally",
];
const NEG = [
  "miss", "misses", "loss", "downgrade", "cut", "fraud", "investigation",
  "lawsuit", "bankrupt", "warning", "guidance cut", "plunge", "crash", "recall", "fine",
];

// Preferred news-search names where the catalogue name is ambiguous or
// abbreviated. Everything else falls back to the universe instrument's
// real name / plain-language alias (see newsQueryFor) instead of the
// raw symbol, which searched poorly for most of the catalogue.
const NAMES: Record<string, string> = {
  PSX: "Phillips 66", "TTE.PA": "TotalEnergies", "AI.PA": "Air Liquide",
  AMGN: "Amgen", KO: "Coca-Cola", AAPL: "Apple", MSFT: "Microsoft",
  NVDA: "NVIDIA", AMZN: "Amazon", GOOGL: "Alphabet Google", GOOG: "Alphabet Google",
  META: "Meta Facebook", TSLA: "Tesla", JPM: "JPMorgan Chase",
  "BRK.B": "Berkshire Hathaway", AVGO: "Broadcom", LLY: "Eli Lilly",
  "BTC-USD": "Bitcoin", "ETH-USD": "Ethereum", "SOL-USD": "Solana",
  "^FCHI": "CAC 40 France", "^GDAXI": "DAX Germany", "^FTSE": "FTSE 100 UK",
  "^GSPC": "S&P 500", "^IXIC": "Nasdaq Composite", "^VIX": "VIX volatility index",
  "GC=F": "gold futures", "CL=F": "WTI crude oil", "BZ=F": "Brent crude oil",
  SPY: "S&P 500 ETF", QQQ: "Nasdaq-100 ETF", GLD: "gold ETF", USO: "oil ETF",
  "EURUSD=X": "euro US dollar exchange rate", "USDJPY=X": "US dollar yen exchange rate",
};

/** Human search phrase for a symbol/query: explicit name, else the
 *  universe name, else its first plain-language alias when the
 *  catalogue name is just the bare ticker (most crypto/ETFs). */
export function newsQueryFor(query: string): string {
  if (NAMES[query]) return NAMES[query];
  const inst = findInstrument(query);
  if (!inst) return query;
  const bare =
    inst.name === inst.symbol ||
    inst.name === `${inst.symbol} ETF` ||
    inst.name === inst.symbol.replace(/-USD$/, "");
  if (!bare) return inst.name;
  const alias = inst.aliases?.find((a) => a.length > 2);
  return alias ? alias.replace(/^\w/, (c) => c.toUpperCase()) : inst.name;
}

// SEC-07/AI-03 bounds at ingestion: a feed cannot hand us unbounded
// or markup-laden headline text. Titles are stripped of tags and
// entities and capped here; ai.ts sanitises again before prompting.
export const MAX_RSS_ITEMS_PER_FEED = 50;
export const MAX_HEADLINE_CHARS = 300;

function cleanFeedText(raw: string, cap: number): string {
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, cap);
}

function parseRss(xml: string): NewsItem[] {
  const items: NewsItem[] = [];
  const blocks = (xml.match(/<item>[\s\S]*?<\/item>/g) ?? []).slice(0, MAX_RSS_ITEMS_PER_FEED);
  for (const b of blocks) {
    const pick = (tag: string) => {
      const m = b.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
      return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() : "";
    };
    const title = cleanFeedText(pick("title"), MAX_HEADLINE_CHARS);
    if (title)
      items.push({
        title,
        link: cleanFeedText(pick("link"), 500),
        pubDate: cleanFeedText(pick("pubDate"), 64),
        via: "",
      });
  }
  return items;
}

async function rss(
  url: string,
): Promise<{ items: NewsItem[]; error: string | null }> {
  try {
    const res = await fetch(url, {
      headers: UA,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { items: [], error: `HTTP ${res.status}` };
    return { items: parseRss(await res.text()), error: null };
  } catch {
    // AI-13/SEC-12: never surface raw exception text to callers.
    return { items: [], error: "fetch failed (timeout or network)" };
  }
}

export async function newsFor(query: string, limit = 10): Promise<NewsResult> {
  const cappedLimit = Math.min(25, Math.max(0, Math.floor(limit) || 0));
  const q = newsQueryFor(query);
  const feeds: [string, string][] = [
    ["google_news", `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`],
    ["google_news_x", `https://news.google.com/rss/search?q=${encodeURIComponent(q + " site:x.com")}&hl=en-US&gl=US&ceid=US:en`],
    // Yahoo's headline RSS takes a ticker symbol, not a company name.
    ["yahoo", `https://finance.yahoo.com/rss/headline?s=${encodeURIComponent(query)}`],
  ];
  const results = await Promise.all(feeds.map(async ([name, url]) => ({ name, ...(await rss(url)) })));
  const out: NewsItem[] = [];
  const sources: NewsResult["sources"] = [];
  for (const { name, items, error } of results) {
    sources.push({ source: name, n: items.length, error });
    out.push(...items.map((it) => ({ ...it, via: name })));
  }
  const seen = new Set<string>();
  const uniq = out.filter((it) => {
    if (seen.has(it.title)) return false;
    seen.add(it.title);
    return true;
  });
  let pos = 0;
  let neg = 0;
  for (const it of uniq) {
    const t = it.title.toLowerCase();
    pos += POS.filter((w) => t.includes(w)).length;
    neg += NEG.filter((w) => t.includes(w)).length;
  }
  return {
    query: q,
    items: uniq.slice(0, cappedLimit),
    total: uniq.length,
    sentimentScore: pos - neg,
    pos,
    neg,
    sources,
  };
}
