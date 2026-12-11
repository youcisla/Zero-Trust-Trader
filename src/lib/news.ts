// News from free RSS sources, no key. Every item carries source, link and
// time. Sentiment is a crude keyword count — NOT a verdict, never a fact.
// Sources: Google News RSS (per query + site:x.com), Yahoo Finance RSS.
// Reddit RSS was 403 from the VM on 2026-12-11; kept as best-effort only.

import type { NewsItem, NewsResult } from "./types";

const UA = { "User-Agent": "Mozilla/5.0" };
const POS = [
  "beat", "beats", "record", "profit", "growth", "upgrade", "buyback",
  "dividend increase", "strong", "outperform", "guidance raised", "surge", "rally",
];
const NEG = [
  "miss", "misses", "loss", "downgrade", "cut", "fraud", "investigation",
  "lawsuit", "bankrupt", "warning", "guidance cut", "plunge", "crash", "recall", "fine",
];

const NAMES: Record<string, string> = {
  PSX: "Phillips 66",
  "TTE.PA": "TotalEnergies",
  "AI.PA": "Air Liquide",
  AMGN: "Amgen",
  KO: "Coca-Cola",
  AAPL: "Apple",
};

function parseRss(xml: string): NewsItem[] {
  const items: NewsItem[] = [];
  const blocks = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  for (const b of blocks) {
    const pick = (tag: string) => {
      const m = b.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
      return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() : "";
    };
    const title = pick("title");
    if (title) items.push({ title, link: pick("link"), pubDate: pick("pubDate"), via: "" });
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
  } catch (e) {
    return { items: [], error: String(e) };
  }
}

export async function newsFor(query: string, limit = 10): Promise<NewsResult> {
  const q = NAMES[query] ?? query;
  const feeds: [string, string][] = [
    ["google_news", `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`],
    ["google_news_x", `https://news.google.com/rss/search?q=${encodeURIComponent(q + " site:x.com")}&hl=en-US&gl=US&ceid=US:en`],
    ["yahoo", `https://finance.yahoo.com/rss/headline?s=${encodeURIComponent(q)}`],
  ];
  const out: NewsItem[] = [];
  const sources: NewsResult["sources"] = [];
  for (const [name, url] of feeds) {
    const { items, error } = await rss(url);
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
    items: uniq.slice(0, limit),
    total: uniq.length,
    sentimentScore: pos - neg,
    pos,
    neg,
    sources,
  };
}
