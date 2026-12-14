// News from free RSS sources, no key. Every item carries source, link and
// time. Sentiment is a crude keyword count — NOT a verdict, never a fact.
// Sources: Google News RSS (per query + site:x.com), Yahoo Finance RSS.
// Reddit RSS was 403 from the VM on 2026-12-11; kept as best-effort only.
//
// AI-11/QUANT-06 gate integrity (Sprint 4): only fresh, deduplicated
// headlines count toward `total`/sentiment, so the callers' existing
// `total > 0 && sentimentScore >= 0` gate fails closed when no fresh
// headline exists. Syndicated copies collapse to one item (normalised
// title), stale/undated/future-dated items are excluded from `items`
// and reported labelled in `excludedItems`, and sentiment matches on
// word boundaries only. P1-5: a differing negation/opposing token
// (not/fraud/warning/crash/…) blocks any near-duplicate or same-link
// merge, a shared link merges only similar titles, and negated
// keywords never score for their own side. This fixes headline
// integrity, not evidence:
// a keyword count still has no measured edge (QUANT-06 stays open).

import type { NewsItem, NewsResult } from "./types";
import { findInstrument } from "./universe";

const UA = { "User-Agent": "Mozilla/5.0" };

/** Explicit freshness bound for the news gate: a headline older than
 *  7 calendar days cannot pass or steer sentiment. Mirrors the price
 *  staleness bound (`priceIsStale`, default 7 days, covering weekends/
 *  holidays); it is a stated policy bound, not tuned on outcomes.
 *  Missing/unparseable pubDate = not fresh. Future-dated beyond the
 *  1h clock-skew tolerance (same as priceIsStale) = invalid, not fresh. */
export const MAX_HEADLINE_AGE_HOURS = 7 * 24;
export const MAX_HEADLINE_AGE_MS = MAX_HEADLINE_AGE_HOURS * 3_600_000;
export const FUTURE_HEADLINE_TOLERANCE_MS = 3_600_000;

export type HeadlineFreshness = "fresh" | "stale" | "undated" | "future_dated";

/** Additive labelling on top of NewsItem (types.ts unchanged, so every
 *  existing caller stays compatible). `duplicateCount` is how many
 *  syndicated copies collapsed into this item; `duplicateSources`
 *  preserves where those copies came from. */
export type LabelledNewsItem = NewsItem & {
  ageHours: number | null;
  freshness: HeadlineFreshness;
  duplicateCount: number;
  duplicateSources: string[];
};

/** NewsResult plus integrity metadata. `total` is the fresh,
 *  deduplicated count (== freshTotal); excluded headlines never count
 *  toward it. Counts reconcile:
 *  headlinesConsidered = total + staleExcluded + undatedExcluded +
 *  futureDatedExcluded + invalidExcluded + duplicatesRemoved. */
export type NewsResultEx = Omit<NewsResult, "items"> & {
  items: LabelledNewsItem[];
  freshTotal: number;
  hasFreshHeadlines: boolean;
  maxHeadlineAgeHours: number;
  headlinesConsidered: number;
  duplicatesRemoved: number;
  staleExcluded: number;
  undatedExcluded: number;
  futureDatedExcluded: number;
  invalidExcluded: number;
  /** Labelled stale/undated/future-dated groups (capped at 25; the
   *  counts above are complete). For display/audit only — never feed
   *  these to the gate or an AI prompt as current evidence. */
  excludedItems: LabelledNewsItem[];
};

// Inflections are listed explicitly because matching is word-boundary
// only (below): "cuts"/"upgraded" must match on purpose, while the
// substring inside "execute"/"Mississippi"/"glossy" must not.
const POS = [
  "beat", "beats", "record", "records", "profit", "profits", "profitable",
  "growth", "upgrade", "upgrades", "upgraded", "buyback", "buybacks",
  "dividend increase", "dividend increased", "strong", "outperform",
  "outperforms", "outperformed", "guidance raised", "surge", "surges",
  "surged", "rally", "rallies", "rallied",
];
const NEG = [
  "miss", "misses", "missed", "loss", "losses", "downgrade", "downgrades",
  "downgraded", "cut", "cuts", "fraud", "investigation", "investigations",
  "lawsuit", "lawsuits", "bankrupt", "bankruptcy", "warning", "warnings",
  "warns", "warned", "guidance cut", "plunge", "plunges", "plunged",
  "crash", "crashes", "crashed", "recall", "recalls", "recalled",
  "fine", "fines", "fined",
];

// Negators for sentiment: a keyword in their scope is not evidence
// for its own side ("will not surge", "no profit growth", "fails to
// beat"). It is suppressed, never flipped — "no fraud" must not
// manufacture a positive either. Crude window, clause-bounded.
const SENTIMENT_NEGATORS = new Set([
  "not", "no", "never", "neither", "nor", "without", "cannot", "can't",
  "won't", "don't", "doesn't", "didn't", "isn't", "aren't", "wasn't",
  "weren't", "hasn't", "haven't", "hadn't", "shouldn't", "wouldn't",
  "couldn't", "fail", "fails", "failed", "failing", "deny", "denies",
  "denied", "refuse", "refuses", "refused", "unlikely", "lack", "lacks",
  "lacking", "absence", "absent",
]);
const CLAUSE_BREAKERS = new Set(["but", "however", "yet", "while", "although", "though"]);

type HeadlineToken = { text: string; clause: number };

function tokenizeHeadline(title: string): HeadlineToken[] {
  const tokens: HeadlineToken[] = [];
  let clause = 0;
  const parts =
    title.toLowerCase().replace(/[’‘]/g, "'").match(/[a-z0-9]+(?:'[a-z]+)?|[,;:!?.]/g) ?? [];
  for (const part of parts) {
    if (/^[,;:!?.]$/.test(part)) {
      clause += 1;
      continue;
    }
    tokens.push({ text: part, clause });
    if (CLAUSE_BREAKERS.has(part)) clause += 1;
  }
  return tokens;
}

function occurrenceIsNegated(tokens: HeadlineToken[], start: number, end: number): boolean {
  const clause = tokens[start].clause;
  // Preceding negator within 4 tokens ("not expected to surge").
  for (let i = Math.max(0, start - 4); i < start; i++)
    if (tokens[i].clause === clause && SENTIMENT_NEGATORS.has(tokens[i].text)) return true;
  // Postposed negation ("surge unlikely", "rally fails", "growth no
  // longer expected"). Narrow on purpose: "profit growth, not fraud"
  // must not suppress the affirmed positives before the comma clause.
  const after = tokens.slice(end, end + 2).filter((t) => t.clause === clause);
  if (after[0] && ["fails", "failed", "failing"].includes(after[0].text)) return true;
  if (after.some((t) => t.text === "unlikely" || t.text === "denied")) return true;
  if (after[0]?.text === "no" && after[1]?.text === "longer") return true;
  if (after[0]?.text === "not" && ["expected", "likely"].includes(after[1]?.text ?? ""))
    return true;
  return false;
}

/** Word-boundary keyword sentiment for one headline. Each keyword
 *  counts at most once per headline (repetition cannot inflate it),
 *  a matched phrase ("guidance cut") consumes its words so the
 *  constituent single keyword ("cut") is not double-counted, and a
 *  negated occurrence ("will not surge") never counts for its side.
 *  A keyword with both a negated and an affirmed occurrence counts. */
export function headlineSentiment(title: string): { pos: number; neg: number; score: number } {
  const tokens = tokenizeHeadline(title);
  const consumed = new Set<number>();
  let pos = 0;
  let neg = 0;
  const terms = [
    ...POS.map((term) => ({ term, positive: true })),
    ...NEG.map((term) => ({ term, positive: false })),
  ].sort((a, b) => b.term.split(" ").length - a.term.split(" ").length);
  for (const { term, positive } of terms) {
    const words = term.split(" ");
    let affirmed = false;
    for (let i = 0; i + words.length <= tokens.length; i++) {
      if (!words.every((w, j) => tokens[i + j].text === w)) continue;
      if (words.length === 1 && consumed.has(i)) continue;
      if (!occurrenceIsNegated(tokens, i, i + words.length)) affirmed = true;
      if (words.length > 1) for (let j = 0; j < words.length; j++) consumed.add(i + j);
    }
    if (!affirmed) continue;
    if (positive) pos += 1;
    else neg += 1;
  }
  return { pos, neg, score: pos - neg };
}

/** Normalised dedupe key: case/accent/punctuation-insensitive, with
 *  syndication prefixes ("UPDATE 2-", "Breaking:") stripped. Display
 *  titles are never altered — this key is for grouping only. */
export function normalizeHeadlineTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(update \d+|brief|breaking|exclusive|analysis|opinion) /, "");
}

function normalizedLink(link: string): string {
  if (!link) return "";
  try {
    const u = new URL(link);
    for (const k of [...u.searchParams.keys()])
      if (k.startsWith("utm_") || k === "ref" || k === "source") u.searchParams.delete(k);
    u.hash = "";
    const s = u.toString().replace(/\/$/, "");
    return u.pathname === "/" && !u.search ? "" : s;
  } catch {
    return "";
  }
}

// P1-5 merge blockers: tokens whose presence in one headline but not
// the other changes what the headline says, so the pair must never
// collapse into one — however similar the rest is. Covers negation
// (normalised titles split contractions: "won't" -> "won t", "can't"
// -> "can t", hence the stems and the bare "t"), every sentiment
// keyword above (fraud/warning/crash/surge/rally/…), and directional
// or material-event words sentiment does not score. A blocker present
// in BOTH headlines does not block: only differing tokens do.
const MERGE_BLOCKER_TOKENS = new Set<string>([
  // Negation / refusal / failure.
  "not", "no", "never", "neither", "nor", "without", "cannot", "t",
  "won", "don", "doesn", "didn", "isn", "aren", "wasn", "weren", "hasn",
  "haven", "hadn", "shouldn", "wouldn", "couldn", "mustn", "needn",
  "fail", "fails", "failed", "failing", "failure", "deny", "denies",
  "denied", "refuse", "refuses", "refused", "unlikely", "lack", "lacks",
  "lacking", "absence", "absent",
  // Directional antonyms (a swap or an added direction is a new claim).
  "rise", "rises", "rose", "risen", "rising", "fall", "falls", "fell",
  "fallen", "falling", "drop", "drops", "dropped", "gain", "gains",
  "gained", "climb", "climbs", "climbed", "slide", "slides", "slid",
  "jump", "jumps", "jumped", "soar", "soars", "soared", "tumble",
  "tumbles", "tumbled", "sink", "sinks", "sank", "rebound", "rebounds",
  "rebounded", "recover", "recovers", "recovered", "recovery", "decline",
  "declines", "declined", "shrink", "shrinks", "shrank", "expand",
  "expands", "expanded", "higher", "lower", "up", "down", "hike",
  "hikes", "hiked", "raise", "raises", "slash", "slashes", "slashed",
  "boost", "boosts", "boosted", "win", "wins", "lose", "loses", "lost",
  // Material events beyond the sentiment list.
  "probe", "probes", "scandal", "default", "defaults", "defaulted",
  "layoff", "layoffs", "shutdown", "halt", "halts", "halted", "suspend",
  "suspends", "suspended", "delist", "delisting", "delisted", "approval",
  "approved", "approves", "cleared", "ban", "bans", "banned", "blocked",
  "reject", "rejects", "rejected", "delay", "delays", "delayed",
  "cancel", "cancels", "cancelled", "canceled", "resign", "resigns",
  "resigned", "arrest", "arrested", "charges", "charged", "guilty",
  "acquit", "acquitted", "settlement", "dead", "death", "deaths",
  "rejection", "denial", "refusal", "weak", "weakness", "strength",
  "slump","slumps","slumped","resignation","resignations","disappointing","disappoints","disappointed","bullish", "bearish", "optimistic", "pessimistic", "buy", "buys",
  "bought", "sell", "sells", "sold",
  // Every sentiment keyword token (fraud, warning, crash, surge, …).
  ...[...POS, ...NEG].flatMap((term) => term.split(" ")),
]);

function hasBlockerDifference(a: Set<string>, b: Set<string>): boolean {
  for (const t of a) if (!b.has(t) && MERGE_BLOCKER_TOKENS.has(t)) return true;
  for (const t of b) if (!a.has(t) && MERGE_BLOCKER_TOKENS.has(t)) return true;
  return false;
}

/** Near-duplicate = one headline's token set is a subset of the
 *  other's (syndication adds an outlet name / "today" / a prefix)
 *  covering >=80% of the larger set — unless the added tokens carry
 *  a blocker: "Fed will cut …" vs "Fed will not cut …" and a rally
 *  headline republished with "amid fraud warning" are different
 *  stories, not syndication. */
function isNearDuplicate(a: Set<string>, b: Set<string>): boolean {
  if (hasBlockerDifference(a, b)) return false;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  if (small.size < 4 || small.size / big.size < 0.8) return false;
  for (const t of small) if (!big.has(t)) return false;
  return true;
}

/** Same-link merge needs similar titles too: a URL is reused and
 *  stories are updated in place ("shares surge" -> "shares crash" at
 *  the same URL), so link equality alone proves nothing. Similar =
 *  at least 3 shared tokens covering >=60% of the shorter title,
 *  with no blocker difference. */
function titlesSimilarForSameLink(a: Set<string>, b: Set<string>): boolean {
  if (hasBlockerDifference(a, b)) return false;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += 1;
  return shared >= 3 && shared / Math.min(a.size, b.size) >= 0.6;
}

export type HeadlineAssessment = {
  items: LabelledNewsItem[];
  excludedItems: LabelledNewsItem[];
  total: number;
  pos: number;
  neg: number;
  sentimentScore: number;
  headlinesConsidered: number;
  duplicatesRemoved: number;
  staleExcluded: number;
  undatedExcluded: number;
  futureDatedExcluded: number;
  invalidExcluded: number;
};

/** Dedupe + freshness-filter raw feed items. The representative of a
 *  duplicate group is its EARLIEST dated copy (source/time/link kept
 *  as one coherent triple), so a syndicated repost with a fresh
 *  timestamp cannot refresh an old story past the age bound. */
export function assessHeadlines(items: NewsItem[], now = new Date()): HeadlineAssessment {
  type Group = { key: string; tokens: Set<string>; links: Set<string>; members: NewsItem[] };
  const groups: Group[] = [];
  let invalidExcluded = 0;
  for (const it of items) {
    const key = normalizeHeadlineTitle(it.title);
    if (!key) {
      invalidExcluded += 1;
      continue;
    }
    const tokens = new Set(key.split(" "));
    const link = normalizedLink(it.link);
    const group = groups.find(
      (g) =>
        g.key === key ||
        isNearDuplicate(g.tokens, tokens) ||
        (link !== "" && g.links.has(link) && titlesSimilarForSameLink(g.tokens, tokens)),
    );
    if (group) {
      group.members.push(it);
      if (link) group.links.add(link);
    } else {
      groups.push({ key, tokens, links: new Set(link ? [link] : []), members: [it] });
    }
  }

  const fresh: LabelledNewsItem[] = [];
  const excluded: LabelledNewsItem[] = [];
  let duplicatesRemoved = 0;
  for (const g of groups) {
    duplicatesRemoved += g.members.length - 1;
    const dated = g.members
      .map((m, i) => ({ m, i, t: Date.parse(m.pubDate) }))
      .sort((a, b) => {
        const av = Number.isFinite(a.t);
        const bv = Number.isFinite(b.t);
        if (av !== bv) return av ? -1 : 1;
        return av && a.t !== b.t ? a.t - b.t : a.i - b.i;
      });
    const rep = dated[0];
    const ageMs = Number.isFinite(rep.t) ? now.getTime() - rep.t : null;
    const freshness: HeadlineFreshness =
      ageMs === null
        ? "undated"
        : ageMs < -FUTURE_HEADLINE_TOLERANCE_MS
          ? "future_dated"
          : ageMs > MAX_HEADLINE_AGE_MS
            ? "stale"
            : "fresh";
    const labelled: LabelledNewsItem = {
      ...rep.m,
      ageHours: ageMs === null ? null : Math.round((ageMs / 3_600_000) * 100) / 100,
      freshness,
      duplicateCount: g.members.length - 1,
      duplicateSources: [...new Set(g.members.filter((m) => m !== rep.m).map((m) => m.via))],
    };
    (freshness === "fresh" ? fresh : excluded).push(labelled);
  }

  let pos = 0;
  let neg = 0;
  for (const it of fresh) {
    const s = headlineSentiment(it.title);
    pos += s.pos;
    neg += s.neg;
  }
  const count = (f: HeadlineFreshness) => excluded.filter((it) => it.freshness === f).length;
  return {
    items: fresh,
    excludedItems: excluded,
    total: fresh.length,
    pos,
    neg,
    sentimentScore: pos - neg,
    headlinesConsidered: items.length,
    duplicatesRemoved,
    staleExcluded: count("stale"),
    undatedExcluded: count("undated"),
    futureDatedExcluded: count("future_dated"),
    invalidExcluded,
  };
}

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

export async function newsFor(query: string, limit = 10, now = new Date()): Promise<NewsResultEx> {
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
  // Integrity filter: `total`/sentiment cover fresh deduplicated
  // headlines only, so zero fresh headlines => total 0 => the news
  // gate fails closed in every existing caller, unchanged.
  const assessed = assessHeadlines(out, now);
  return {
    query: q,
    items: assessed.items.slice(0, cappedLimit),
    total: assessed.total,
    sentimentScore: assessed.sentimentScore,
    pos: assessed.pos,
    neg: assessed.neg,
    sources,
    freshTotal: assessed.total,
    hasFreshHeadlines: assessed.total > 0,
    maxHeadlineAgeHours: MAX_HEADLINE_AGE_HOURS,
    headlinesConsidered: assessed.headlinesConsidered,
    duplicatesRemoved: assessed.duplicatesRemoved,
    staleExcluded: assessed.staleExcluded,
    undatedExcluded: assessed.undatedExcluded,
    futureDatedExcluded: assessed.futureDatedExcluded,
    invalidExcluded: assessed.invalidExcluded,
    excludedItems: assessed.excludedItems.slice(0, 25),
  };
}
