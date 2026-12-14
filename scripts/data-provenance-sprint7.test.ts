// Sprint 7 DATA slice: EDGAR/GDELT/FRED/ECB provenance layer.
// Fixtures + injected fetch only — no live keys, no network.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DATA_SOURCES, buildProvenance, redactCredentials, isStale,
  edgarSubmissionsUrl, gdeltArtListUrl, fredObservationsUrl, ecbDataUrl,
  parseEdgarSubmissions, parseGdeltArtList, parseFredObservations, parseEcbCsv,
  isDeclaredEdgarIdentity, fetchEdgarSubmissions, fetchGdeltArticles,
  fetchFredSeries, fetchEcbSeries, type FetchFn,
} from "../src/lib/data-provenance.ts";

const NOW = "2026-12-14T12:00:00.000Z";
const okFetch = (body: string, status = 200): FetchFn =>
  async () => ({ ok: status < 300, status, text: async () => body });
const neverFetch: FetchFn = async () => { throw new Error("fetch must not be called"); };

test("registry: all four sources carry licence label, attribution, terms, verified date", () => {
  assert.deepEqual(Object.keys(DATA_SOURCES).sort(), ["ecb", "fred", "gdelt", "sec-edgar"]);
  for (const s of Object.values(DATA_SOURCES)) {
    assert.ok(s.licenseLabel.length > 20, s.id);
    assert.ok(s.attribution.length > 10, s.id);
    assert.match(s.termsUrl, /^https:\/\//, s.id);
    assert.equal(s.verifiedOn, "2026-12-14", s.id);
    assert.ok(s.caveats.length >= 2, s.id);
  }
  // Exact FRED non-endorsement notice required by its terms.
  assert.equal(DATA_SOURCES.fred.attribution,
    "This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.");
  assert.equal(DATA_SOURCES.fred.auth, "api_key");
  assert.equal(DATA_SOURCES.fred.commercialUse, "check_series_terms");
  assert.equal(DATA_SOURCES["sec-edgar"].auth, "declared_user_agent");
  assert.equal(DATA_SOURCES.gdelt.auth, "none");
  assert.equal(DATA_SOURCES.ecb.auth, "none");
});

test("provenance: carries label/attribution and redacts credentials from sourceUrl", () => {
  const p = buildProvenance("fred", NOW, "2026-11-01",
    "https://api.stlouisfed.org/fred/series/observations?series_id=DGS10&api_key=SECRETVALUE&file_type=json");
  assert.equal(p.sourceName, DATA_SOURCES.fred.name);
  assert.ok(!p.sourceUrl!.includes("SECRETVALUE"));
  assert.match(p.sourceUrl!, /api_key=REDACTED/);
  assert.equal(redactCredentials("not a url?api_key=abc123&x=1"), "not a url?api_key=REDACTED&x=1");
});

test("isStale: unparseable/missing asOf is stale (fail closed)", () => {
  const now = Date.parse(NOW);
  assert.equal(isStale(null, 86_400_000, now), true);
  assert.equal(isStale("garbage", 86_400_000, now), true);
  assert.equal(isStale("2026-12-14T11:00:00Z", 86_400_000, now), false);
  assert.equal(isStale("2026-12-01T00:00:00Z", 86_400_000, now), true);
});

test("URL builders validate instead of guessing", () => {
  assert.equal(edgarSubmissionsUrl("320193"), "https://data.sec.gov/submissions/CIK0000320193.json");
  assert.equal(edgarSubmissionsUrl("AAPL"), null);
  assert.equal(edgarSubmissionsUrl(""), null);
  assert.match(gdeltArtListUrl("Apple earnings", 9999)!, /maxrecords=250/);
  assert.equal(gdeltArtListUrl("  "), null);
  assert.equal(gdeltArtListUrl("x", 25, "forever"), null);
  assert.equal(fredObservationsUrl("DGS10", ""), null);
  assert.equal(fredObservationsUrl("bad id!", "k"), null);
  assert.equal(ecbDataUrl("EXR", "D.USD.EUR.SP00.A"),
    "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?format=csvdata&lastNObservations=30");
  assert.equal(ecbDataUrl("exr", "D.USD.EUR.SP00.A"), null);
  assert.equal(ecbDataUrl("EXR", "d.usd"), null);
});

const EDGAR_FIXTURE = {
  cik: 320193, name: "Apple Inc.",
  filings: { recent: {
    accessionNumber: ["0000320193-26-000001", "0000320193-26-000002"],
    form: ["10-K", "8-K"],
    filingDate: ["2026-10-30", "2026-11-15"],
    primaryDocument: ["aapl-20260926.htm", ""],
  } },
};

test("EDGAR parser: fixture parses with provenance + asOf = latest filing", () => {
  const r = parseEdgarSubmissions(EDGAR_FIXTURE, NOW);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.data.cik, "0000320193");
  assert.equal(r.data.filings.length, 2);
  assert.equal(r.data.filings[1].primaryDocument, null);
  assert.equal(r.provenance.asOf, "2026-11-15");
  assert.match(r.provenance.attribution, /SEC EDGAR/);
});

test("EDGAR parser: mismatched parallel arrays / missing identity fail closed", () => {
  const bad = structuredClone(EDGAR_FIXTURE);
  bad.filings.recent.form = ["10-K"];
  assert.equal(parseEdgarSubmissions(bad, NOW).status, "unavailable");
  assert.equal(parseEdgarSubmissions({ filings: EDGAR_FIXTURE.filings }, NOW).status, "unavailable");
  assert.equal(parseEdgarSubmissions(null, NOW).status, "unavailable");
  const empty = structuredClone(EDGAR_FIXTURE);
  for (const k of Object.keys(empty.filings.recent) as (keyof typeof empty.filings.recent)[]) empty.filings.recent[k] = [];
  const r = parseEdgarSubmissions(empty, NOW);
  assert.equal(r.status, "unavailable");
  if (r.status === "unavailable") assert.equal(r.reason, "empty_result");
});

test("EDGAR identity: placeholder/example contact rejected, real declared UA accepted", () => {
  assert.equal(isDeclaredEdgarIdentity(undefined), false);
  assert.equal(isDeclaredEdgarIdentity("Mozilla/5.0"), false);
  assert.equal(isDeclaredEdgarIdentity("Zero-Trust-Trader youcef@example.com"), false);
  assert.equal(isDeclaredEdgarIdentity("Zero-Trust-Trader contact@real-domain.fr"), true);
});

test("EDGAR fetch: missing identity never calls fetch; declared identity parses fixture", async () => {
  const noId = await fetchEdgarSubmissions("320193", { userAgent: "bot example@example.com", fetchFn: neverFetch });
  assert.equal(noId.status, "unavailable");
  if (noId.status === "unavailable") assert.equal(noId.reason, "missing_identity");
  let seenUa = "";
  const spy: FetchFn = async (_u, init) => { seenUa = init?.headers?.["User-Agent"] ?? ""; return { ok: true, status: 200, text: async () => JSON.stringify(EDGAR_FIXTURE) }; };
  const r = await fetchEdgarSubmissions("320193", { userAgent: "Zero-Trust-Trader contact@real-domain.fr", fetchFn: spy, now: () => NOW });
  assert.equal(r.status, "ok");
  assert.equal(seenUa, "Zero-Trust-Trader contact@real-domain.fr");
});

const GDELT_FIXTURE = { articles: [
  { url: "https://example-news.test/a", title: "Apple beats estimates", domain: "example-news.test", seendate: "20261214T100000Z", language: "English" },
  { url: "not-a-url", title: "Broken row", domain: "x", seendate: "20261214T110000Z" },
  { url: "https://example-news.test/b", title: "", domain: "example-news.test" },
] };

test("GDELT parser: usable rows kept, broken rows dropped+counted, attribution present", () => {
  const r = parseGdeltArtList(GDELT_FIXTURE, NOW);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.data.articles.length, 1);
  assert.equal(r.data.dropped, 2);
  assert.match(r.provenance.attribution, /GDELT Project/);
  assert.match(r.provenance.licenseLabel, /publishers' copyright/);
});

test("GDELT: zero usable articles and plain-text throttle both fail closed", async () => {
  const empty = parseGdeltArtList({ articles: [] }, NOW);
  assert.equal(empty.status, "unavailable");
  if (empty.status === "unavailable") assert.equal(empty.reason, "empty_result");
  const throttled = await fetchGdeltArticles("Apple", {
    fetchFn: okFetch("Please limit requests to one every 5 seconds."), now: () => NOW,
  });
  assert.equal(throttled.status, "unavailable");
  if (throttled.status === "unavailable") assert.equal(throttled.reason, "rate_limited");
});

const FRED_FIXTURE = { observations: [
  { date: "2026-11-03", value: "4.21" },
  { date: "2026-11-04", value: "." },
  { date: "2026-11-05", value: "4.25" },
] };

test("FRED parser: '.' stays missing (never zero), points sorted, asOf set", () => {
  const r = parseFredObservations(FRED_FIXTURE, "DGS10", NOW, "Source: Board of Governors.");
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.deepEqual(r.data.points, [{ date: "2026-11-03", value: 4.21 }, { date: "2026-11-05", value: 4.25 }]);
  assert.equal(r.data.missingCount, 1);
  assert.equal(r.data.copyrightedSeries, false);
  assert.equal(r.data.redistributionAllowed, true);
  assert.equal(r.provenance.asOf, "2026-11-05");
});

test("FRED parser: Copyright notes (or unknown notes) block redistribution label", () => {
  const copy = parseFredObservations(FRED_FIXTURE, "SP500", NOW, "Copyright S&P Dow Jones Indices LLC.");
  assert.equal(copy.status, "ok");
  if (copy.status === "ok") {
    assert.equal(copy.data.copyrightedSeries, true);
    assert.equal(copy.data.redistributionAllowed, false);
  }
  const unknown = parseFredObservations(FRED_FIXTURE, "DGS10", NOW);
  assert.equal(unknown.status, "ok");
  if (unknown.status === "ok") assert.equal(unknown.data.redistributionAllowed, false);
});

test("FRED fetch: missing key fails closed without calling fetch; key never leaks into provenance", async () => {
  const saved = process.env.FRED_API_KEY;
  delete process.env.FRED_API_KEY;
  try {
    const noKey = await fetchFredSeries("DGS10", { fetchFn: neverFetch });
    assert.equal(noKey.status, "unavailable");
    if (noKey.status === "unavailable") assert.equal(noKey.reason, "missing_key");
  } finally { if (saved) process.env.FRED_API_KEY = saved; }
  const r = await fetchFredSeries("DGS10", {
    apiKey: "fixture-key-not-real", seriesNotes: "public domain",
    fetchFn: okFetch(JSON.stringify(FRED_FIXTURE)), now: () => NOW,
  });
  assert.equal(r.status, "ok");
  if (r.status === "ok") assert.ok(!r.provenance.sourceUrl!.includes("fixture-key-not-real"));
});

const ECB_CSV = [
  "KEY,FREQ,CURRENCY,TIME_PERIOD,OBS_VALUE",
  "EXR.D.USD.EUR.SP00.A,D,USD,2026-12-11,1.1632",
  "EXR.D.USD.EUR.SP00.A,D,USD,2026-12-12,",
  "EXR.D.USD.EUR.SP00.A,D,USD,2026-12-14,1.1650",
].join("\n");

test("ECB parser: csvdata parses, empty OBS_VALUE stays missing, citation label present", () => {
  const r = parseEcbCsv(ECB_CSV, NOW);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.deepEqual(r.data.points, [{ period: "2026-12-11", value: 1.1632 }, { period: "2026-12-14", value: 1.165 }]);
  assert.equal(r.data.missingCount, 1);
  assert.match(r.provenance.attribution, /European Central Bank/);
  assert.match(r.provenance.licenseLabel, /sold documents/);
});

test("ECB parser: missing columns / quoted rows / header-only fail closed", () => {
  assert.equal(parseEcbCsv("A,B\n1,2", NOW).status, "unavailable");
  assert.equal(parseEcbCsv('TIME_PERIOD,OBS_VALUE\n"2026-12-14",1.1', NOW).status, "unavailable");
  const empty = parseEcbCsv("TIME_PERIOD,OBS_VALUE", NOW);
  assert.equal(empty.status, "unavailable");
  if (empty.status === "unavailable") assert.equal(empty.reason, "empty_result");
});

test("fetch wrappers: HTTP error, 429 and network failure are unavailable, never empty ok", async () => {
  const http = await fetchEcbSeries("EXR", "D.USD.EUR.SP00.A", { fetchFn: okFetch("nope", 500) });
  assert.equal(http.status, "unavailable");
  if (http.status === "unavailable") assert.equal(http.reason, "http_error");
  const limited = await fetchGdeltArticles("Apple", { fetchFn: okFetch("", 429) });
  assert.equal(limited.status, "unavailable");
  if (limited.status === "unavailable") assert.equal(limited.reason, "rate_limited");
  const net = await fetchEcbSeries("EXR", "D.USD.EUR.SP00.A", {
    fetchFn: async () => { throw new Error("socket hang up"); },
  });
  assert.equal(net.status, "unavailable");
  if (net.status === "unavailable") assert.equal(net.reason, "network_error");
  const badReq = await fetchEcbSeries("EXR", "guessed key!", { fetchFn: neverFetch });
  assert.equal(badReq.status, "unavailable");
  if (badReq.status === "unavailable") assert.equal(badReq.reason, "invalid_request");
});
