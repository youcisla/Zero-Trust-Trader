// Sprint 4 slice C — news gate integrity (AI-11 / QUANT-06).
// Syndicated duplicates collapse, stale/undated/future-dated headlines
// are excluded from the gate count and sentiment, sentiment matches on
// word boundaries, and zero fresh headlines fails closed (total 0).
// Deterministic: fixed `now`, fake fetch only, no network, no keys.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assessHeadlines, headlineSentiment, MAX_HEADLINE_AGE_HOURS,
  newsFor, normalizeHeadlineTitle,
} from "../src/lib/news.ts";
import type { NewsItem } from "../src/lib/types.ts";

const NOW = new Date("2026-12-14T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const item = (title: string, ageH: number, via = "google_news", link = ""): NewsItem => ({
  title, link, pubDate: hoursAgo(ageH), via,
});

test("AI-11: syndicated copies collapse on normalised title, counted once", () => {
  const r = assessHeadlines([
    item("Apple shares surge after strong earnings beat - Reuters", 5, "google_news", "https://example.com/a"),
    item("APPLE shares surge after strong earnings beat!", 1, "yahoo", "https://example.com/b"),
    item("UPDATE 1-Apple shares surge after strong earnings beat", 2, "google_news_x", "https://example.com/c"),
  ], NOW);
  assert.equal(r.total, 1);
  assert.equal(r.duplicatesRemoved, 2);
  // Sentiment once, not per copy: surge + strong + beat.
  assert.equal(r.pos, 3);
  assert.equal(r.sentimentScore, 3);
  // Earliest dated copy is the representative; its source/time/link
  // are preserved as one triple, duplicate provenance is kept.
  const [rep] = r.items;
  assert.equal(rep.via, "google_news");
  assert.equal(rep.link, "https://example.com/a");
  assert.equal(rep.pubDate, hoursAgo(5));
  assert.equal(rep.ageHours, 5);
  assert.equal(rep.freshness, "fresh");
  assert.equal(rep.duplicateCount, 2);
  assert.deepEqual([...rep.duplicateSources].sort(), ["google_news_x", "yahoo"]);
});

test("AI-11: near-duplicate superset merges, opposing headline does not", () => {
  const r = assessHeadlines([
    item("Apple shares surge after strong earnings beat", 3),
    item("Apple shares surge after strong earnings beat today", 2, "yahoo"),
    // One swapped word breaks the subset relation: both must survive.
    item("Apple profit rises sharply in the December quarter results", 3),
    item("Apple profit falls sharply in the December quarter results", 3, "yahoo"),
  ], NOW);
  assert.equal(r.total, 3);
  assert.equal(r.duplicatesRemoved, 1);
});

test("AI-11: same link (tracking params aside) + similar titles is the same story", () => {
  const r = assessHeadlines([
    item("Apple unveils new chip for laptops", 4, "google_news", "https://example.com/story?utm_source=rss"),
    item("Apple unveils new laptop chip", 3, "yahoo", "https://example.com/story"),
  ], NOW);
  assert.equal(r.total, 1);
  assert.equal(r.duplicatesRemoved, 1);
});

test("P1-5: negation blocks the merge — Fed will / will not cut", () => {
  const r = assessHeadlines([
    item("Fed will cut interest rates at December policy meeting", 3),
    item("Fed will not cut interest rates at December policy meeting", 2, "yahoo"),
  ], NOW);
  assert.equal(r.total, 2);
  assert.equal(r.duplicatesRemoved, 0);
  // "cut" scores once; the negated "not cut" is not negative evidence.
  assert.equal(r.neg, 1);
});

test("P1-5: added fraud warning blocks the merge — rally + fraud warning", () => {
  const r = assessHeadlines([
    item("Apple shares rally after strong earnings beat expectations in December quarter results", 3),
    item(
      "Apple shares rally after strong earnings beat expectations in December quarter results amid fraud warning",
      2, "yahoo",
    ),
  ], NOW);
  assert.equal(r.total, 2);
  assert.equal(r.duplicatesRemoved, 0);
  // The fraud/warning headline keeps its own negative sentiment.
  assert.equal(r.neg, 2);
});

test("P1-5: same URL updated surge -> crash does not merge", () => {
  const url = "https://example.com/story";
  const r = assessHeadlines([
    item("Apple shares surge after strong earnings beat", 4, "google_news", url),
    item("Apple shares crash after strong earnings beat", 1, "yahoo", url),
  ], NOW);
  assert.equal(r.total, 2);
  assert.equal(r.duplicatesRemoved, 0);
  assert.equal(r.neg, 1); // crash survives; it is not swallowed by surge
});

test("P1-5: same link with dissimilar titles does not merge", () => {
  const url = "https://example.com/story";
  const r = assessHeadlines([
    item("Apple unveils new chip for laptops", 4, "google_news", url),
    item("Apple announces dividend policy for shareholders", 1, "yahoo", url),
  ], NOW);
  assert.equal(r.total, 2);
  assert.equal(r.duplicatesRemoved, 0);
});

test("P1-5: blocker present in both headlines does not block syndication", () => {
  const r = assessHeadlines([
    item("Fed will not cut interest rates at December policy meeting", 3),
    item("Fed will not cut interest rates at December policy meeting today", 2, "yahoo"),
    item("Apple shares crash amid fraud warning in December quarter", 3),
    item("Apple shares crash amid fraud warning in December quarter today", 2, "yahoo"),
  ], NOW);
  assert.equal(r.total, 2);
  assert.equal(r.duplicatesRemoved, 2);
});

test("AI-11: stale headlines are excluded and labelled, bound is explicit", () => {
  assert.equal(MAX_HEADLINE_AGE_HOURS, 7 * 24);
  const r = assessHeadlines([
    item("Apple profit growth beats estimates", MAX_HEADLINE_AGE_HOURS), // exactly at bound: fresh
    item("Apple shares crash amid fraud investigation", MAX_HEADLINE_AGE_HOURS + 1 / 60),
    item("Apple shares plunge on lawsuit warning", 24 * 30, "yahoo"),
  ], NOW);
  assert.equal(r.total, 1);
  assert.equal(r.staleExcluded, 2);
  // Stale sentiment never steers the score.
  assert.equal(r.neg, 0);
  assert.equal(r.pos, 3); // profit + growth + beats, fresh item only
  assert.ok(r.excludedItems.every((it) => it.freshness === "stale"));
  assert.ok(r.excludedItems.every((it) => (it.ageHours ?? 0) > MAX_HEADLINE_AGE_HOURS));
  // Excluded items keep source/time/link for audit/display.
  assert.equal(r.excludedItems[1].via, "yahoo");
  assert.equal(r.excludedItems[1].pubDate, hoursAgo(24 * 30));
});

test("AI-11: a fresh syndicated repost cannot refresh a stale story", () => {
  const r = assessHeadlines([
    item("Apple shares surge after strong earnings beat", 24 * 10, "google_news"),
    item("Apple shares surge after strong earnings beat", 1, "yahoo"),
  ], NOW);
  assert.equal(r.total, 0);
  assert.equal(r.staleExcluded, 1);
  assert.equal(r.duplicatesRemoved, 1);
  assert.equal(r.sentimentScore, 0);
});

test("AI-11: undated and future-dated headlines are not fresh evidence", () => {
  const r = assessHeadlines([
    { title: "Apple profit surge", link: "", pubDate: "", via: "google_news" },
    { title: "Apple record growth", link: "", pubDate: "not a date", via: "yahoo" },
    item("Apple rally continues", -2), // 2h in the future: invalid
    item("Apple dividend increase announced", -0.5), // within 1h skew: fresh
  ], NOW);
  assert.equal(r.total, 1);
  assert.equal(r.undatedExcluded, 2);
  assert.equal(r.futureDatedExcluded, 1);
  assert.deepEqual(
    r.excludedItems.map((it) => it.freshness).sort(),
    ["future_dated", "undated", "undated"],
  );
  assert.ok(r.excludedItems.filter((it) => it.freshness === "undated")
    .every((it) => it.ageHours === null));
});

test("AI-11: zero fresh headlines fails closed (total 0, neutral score)", () => {
  const r = assessHeadlines([
    item("Apple shares surge after strong earnings beat", 24 * 20),
    { title: "Apple profit growth", link: "", pubDate: "", via: "yahoo" },
  ], NOW);
  assert.equal(r.total, 0);
  assert.equal(r.items.length, 0);
  assert.equal(r.sentimentScore, 0);
  // The exact gate condition existing callers use must not pass.
  assert.equal(r.total > 0 && r.sentimentScore >= 0, false);
});

test("AI-11: sentiment is word-boundary only, no substring false hits", () => {
  // cut in execute, miss in Mississippi, loss in glossy, fine in define/refined.
  assert.deepEqual(
    headlineSentiment("Firm to execute Mississippi plan, glossy define refined"),
    { pos: 0, neg: 0, score: 0 },
  );
  // Standalone keywords and listed inflections still match.
  assert.equal(headlineSentiment("Bank cuts guidance, shares plunge").neg, 2);
  assert.equal(headlineSentiment("Apple upgraded after profits surge").pos, 3);
  assert.equal(headlineSentiment("Regulator imposes fine after recall").neg, 2);
  // Repetition cannot inflate a keyword within one headline.
  assert.equal(headlineSentiment("surge surge surge").pos, 1);
  // A phrase consumes its words: no double count of the single keyword.
  assert.equal(headlineSentiment("Apple guidance cut disappoints").neg, 1);
  assert.equal(headlineSentiment("Apple guidance-cut disappoints").neg, 1);
  assert.equal(headlineSentiment("Apple dividend increase announced").pos, 1);
  assert.equal(headlineSentiment("Apple guidance raised").pos, 1);
});

test("P1-5: negated keywords never score for their own side", () => {
  // Negated positives are not positive evidence.
  assert.deepEqual(headlineSentiment("Apple shares will not surge after earnings"),
    { pos: 0, neg: 0, score: 0 });
  assert.equal(headlineSentiment("No profit growth for Apple this quarter").pos, 0);
  assert.equal(headlineSentiment("Apple fails to beat estimates").pos, 0);
  assert.equal(headlineSentiment("Apple dividend increase not expected").pos, 0);
  assert.equal(headlineSentiment("Shares never rallied on the announcement").pos, 0);
  // Negated negatives are suppressed too, never flipped to positive.
  assert.deepEqual(headlineSentiment("No fraud found at Apple after review"),
    { pos: 0, neg: 0, score: 0 });
  assert.equal(headlineSentiment("Fed will not cut interest rates").neg, 0);
  // Negation is clause-bounded: affirmed keywords after it still count.
  const mixed = headlineSentiment("Apple not facing fraud, shares surge on profit");
  assert.equal(mixed.pos, 2); // surge + profit
  assert.equal(mixed.neg, 0); // fraud negated
  // A keyword affirmed elsewhere in the headline still counts once.
  assert.equal(headlineSentiment("Shares did not surge Monday but surge Tuesday").pos, 1);
});

test("AI-11: counts reconcile across fresh/excluded/duplicate/invalid", () => {
  const r = assessHeadlines([
    item("Apple shares surge after strong earnings beat", 2),
    item("Apple shares surge after strong earnings beat - Reuters", 3, "yahoo"),
    item("Old Apple crash story resurfaces", 24 * 9),
    { title: "Undated Apple rally", link: "", pubDate: "", via: "yahoo" },
    item("!!!", 1),
  ], NOW);
  assert.equal(r.headlinesConsidered, 5);
  assert.equal(
    r.headlinesConsidered,
    r.total + r.staleExcluded + r.undatedExcluded + r.futureDatedExcluded +
      r.invalidExcluded + r.duplicatesRemoved,
  );
});

test("AI-11: normalisation folds case, accents, punctuation, prefixes", () => {
  assert.equal(
    normalizeHeadlineTitle("Breaking: Société Générale — profit & growth!"),
    "societe generale profit and growth",
  );
  assert.equal(normalizeHeadlineTitle("UPDATE 2-Apple beats"), "apple beats");
});

function rss(items: { title: string; link: string; ageH: number }[]): string {
  const body = items.map((it) =>
    `<item><title>${it.title}</title><link>${it.link}</link>` +
    `<pubDate>${new Date(NOW.getTime() - it.ageH * 3_600_000).toUTCString()}</pubDate></item>`,
  ).join("");
  return `<rss><channel>${body}</channel></rss>`;
}

test("AI-11: newsFor dedupes across feeds and excludes stale end-to-end", async () => {
  const realFetch = globalThis.fetch;
  const fresh = { title: "Apple shares surge after strong earnings beat", link: "https://example.com/a", ageH: 4 };
  try {
    globalThis.fetch = (async (url: string) => {
      const u = String(url);
      if (u.includes("finance.yahoo.com"))
        return new Response(rss([
          { ...fresh, title: `${fresh.title} - Reuters`, link: "https://example.com/b", ageH: 2 },
          { title: "Apple shares crash amid fraud probe", link: "https://example.com/old", ageH: 24 * 14 },
        ]), { status: 200 });
      if (u.includes("site%3Ax.com")) return new Response(rss([]), { status: 200 });
      return new Response(rss([fresh]), { status: 200 });
    }) as typeof fetch;
    const r = await newsFor("AAPL", 10, NOW);
    assert.equal(r.total, 1);
    assert.equal(r.freshTotal, 1);
    assert.equal(r.hasFreshHeadlines, true);
    assert.equal(r.maxHeadlineAgeHours, MAX_HEADLINE_AGE_HOURS);
    assert.equal(r.duplicatesRemoved, 1);
    assert.equal(r.staleExcluded, 1);
    assert.equal(r.neg, 0); // stale crash headline excluded from sentiment
    assert.equal(r.items[0].via, "google_news"); // earliest copy preserved
    assert.equal(r.items[0].link, "https://example.com/a");
    assert.equal(r.excludedItems[0].freshness, "stale");
    assert.equal(r.excludedItems[0].via, "yahoo");
    // Raw per-source counts stay honest about what each feed returned.
    assert.deepEqual(r.sources.map((s) => s.n), [1, 0, 2]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("AI-11: newsFor with only stale headlines returns total 0", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response(rss([
      { title: "Apple shares surge after strong earnings beat", link: "https://example.com/a", ageH: 24 * 30 },
    ]), { status: 200 })) as typeof fetch;
    const r = await newsFor("AAPL", 10, NOW);
    assert.equal(r.total, 0);
    assert.equal(r.hasFreshHeadlines, false);
    assert.equal(r.items.length, 0);
    assert.equal(r.sentimentScore, 0);
    assert.equal(r.staleExcluded, 1); // 3 feed copies collapse to one group
    assert.equal(r.duplicatesRemoved, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});
