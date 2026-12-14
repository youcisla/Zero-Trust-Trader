// Data provenance layer — Sprint 7 (DATA slice).
//
// Effective model: Muse Spark (owner-approved latest-top-model-available;
// see AGENTS.md Frontier Model Policy). Astra unavailable, not substituted.
//
// WHAT THIS IS: a verified registry + pure parsers + fail-closed fetch
// wrappers for four free/official sources — SEC EDGAR, GDELT DOC 2.0,
// FRED, ECB Data Portal. Every successful result carries provenance:
// source, licence label, exact attribution string, terms URL, retrieval
// time and data as-of time. Every failure is an explicit `unavailable`
// result with a reason code — never an empty "ok", never invented data
// (AGENTS.md: fail closed; zero headlines = fail; unknown = fail).
//
// WHAT THIS IS NOT: wired into decisions/scanning/trading. No caller yet;
// integration is a separate slice. Parsers are pure and fixture-tested
// with injected fetch — tests need no live keys and no network.
//
// Licence facts checked 2026-12-14 against provider terms (see termsUrl
// per source). Labels are deliberately conservative: where a provider's
// terms restrict reuse (FRED third-party series, ECB sold documents,
// GDELT-linked publisher articles), the label says so instead of
// claiming a blanket permission this app does not have.

export type DataSourceId = "sec-edgar" | "gdelt" | "fred" | "ecb";

export type CommercialUse =
  | "allowed_with_attribution"
  | "allowed_with_conditions"
  | "check_series_terms";

export type DataSource = {
  id: DataSourceId;
  name: string;
  baseUrl: string;
  /** How access is authenticated. `declared_user_agent` = no key, but
   *  SEC fair-access requires an identifying User-Agent with contact. */
  auth: "none" | "api_key" | "declared_user_agent";
  /** Env var holding the credential, when auth needs one. Server-side
   *  only; never NEXT_PUBLIC_, never logged, never in provenance. */
  envVar: string | null;
  rateLimit: string;
  licenseLabel: string;
  /** Exact string a UI/export must show next to data from this source. */
  attribution: string;
  termsUrl: string;
  commercialUse: CommercialUse;
  /** May derived/displayed data be redistributed, and under what label. */
  redistribution: string;
  caveats: string[];
  /** Date the licence/access facts above were last checked. */
  verifiedOn: string;
};

export const DATA_SOURCES: Record<DataSourceId, DataSource> = {
  "sec-edgar": {
    id: "sec-edgar",
    name: "SEC EDGAR",
    baseUrl: "https://data.sec.gov",
    auth: "declared_user_agent",
    envVar: "SEC_EDGAR_USER_AGENT",
    rateLimit: "Max 10 requests/second across all SEC hosts (fair access); exceed it and the IP is limited.",
    licenseLabel: "US public filings via SEC EDGAR — free access, fair-access rules apply; not an SEC endorsement",
    attribution: "Source: SEC EDGAR (U.S. Securities and Exchange Commission)",
    termsUrl: "https://www.sec.gov/os/accessing-edgar-data",
    commercialUse: "allowed_with_attribution",
    redistribution: "Filing data may be shown/redistributed with source attribution; do not imply SEC endorsement.",
    caveats: [
      "No API key, but every request must declare a User-Agent naming the app and a real contact email — missing/generic UA gets HTTP 403.",
      "Server-side only: browsers cannot set User-Agent, and data.sec.gov sends no CORS headers.",
      "CIK in URLs must be zero-padded to 10 digits.",
    ],
    verifiedOn: "2026-12-14",
  },
  gdelt: {
    id: "gdelt",
    name: "GDELT Project (DOC 2.0)",
    baseUrl: "https://api.gdeltproject.org/api/v2/doc/doc",
    auth: "none",
    envVar: null,
    rateLimit: "No published quota; service asks for at most ~1 request per 5 seconds and throttles with plain-text (non-JSON) replies.",
    licenseLabel: "GDELT data: free for any use incl. commercial, citation + link required; linked articles remain their publishers' copyright",
    attribution: "Source: The GDELT Project (https://www.gdeltproject.org/)",
    termsUrl: "https://www.gdeltproject.org/about.html",
    commercialUse: "allowed_with_attribution",
    redistribution: "GDELT metadata (titles, links, tone) may be redistributed with citation and link; article bodies may not — GDELT does not own them.",
    caveats: [
      "Returns headline metadata only (title, URL, domain, seen date) — no article text, no company entity filter; name matching is textual and noisy.",
      "Article list window is a rolling ~3 months; max 250 records per query.",
      "Throttled/error replies are plain text, not JSON — parsers must fail closed, not coerce.",
    ],
    verifiedOn: "2026-12-14",
  },
  fred: {
    id: "fred",
    name: "FRED (Federal Reserve Bank of St. Louis)",
    baseUrl: "https://api.stlouisfed.org/fred",
    auth: "api_key",
    envVar: "FRED_API_KEY",
    rateLimit: "120 requests/minute per key (current setting, not a contractual guarantee); HTTP 429 beyond it.",
    licenseLabel: "FRED API terms apply; many series are third-party copyrighted — series notes govern reuse, API access is not permission",
    attribution: "This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.",
    termsUrl: "https://fred.stlouisfed.org/docs/api/terms_of_use.html",
    commercialUse: "check_series_terms",
    redistribution: "Do not redistribute a series whose notes contain 'Copyright' beyond personal use without the data owner's permission; check notes per series before display in a public/paid product.",
    caveats: [
      "Free API key required (one per application); missing key = unavailable, never a fallback source.",
      "Copyrighted series are identifiable by the word 'Copyright' in their notes — the parser flags this, callers must honour it.",
      "Missing observations are returned as '.' and must stay missing, never zero-filled.",
      "The exact non-endorsement attribution above must be displayed prominently where FRED data is used.",
    ],
    verifiedOn: "2026-12-14",
  },
  ecb: {
    id: "ecb",
    name: "ECB Data Portal",
    baseUrl: "https://data-api.ecb.europa.eu/service",
    auth: "none",
    envVar: null,
    rateLimit: "No published limit; keyless SDMX 2.1 REST. Cache daily series until after ~16:00 CET publication.",
    licenseLabel: "ECB free reuse with conditions: cite ECB as source, reproduce accurately, state modifications; sold documents must tell buyers the data is free from the ECB",
    attribution: "Source: European Central Bank (ECB Data Portal)",
    termsUrl: "https://www.ecb.europa.eu/services/disclaimer/html/index.en.html",
    commercialUse: "allowed_with_conditions",
    redistribution: "Allowed with ECB citation and accurate reproduction; transformations (growth rates, seasonal adjustment) must be stated; if sold, buyers must be told it is available free of charge from the ECB.",
    caveats: [
      "Euro reference rates are for information only (daily concertation ~14:10 CET, published ~16:00 CET) — never present them as transaction/tradable rates.",
      "Default response format is SDMX-ML XML; request format=csvdata or jsondata explicitly.",
      "Series are addressed by dataflow + dot-separated key (e.g. EXR/D.USD.EUR.SP00.A) — keys must come from the dataflow structure, not be guessed.",
    ],
    verifiedOn: "2026-12-14",
  },
};

export type Provenance = {
  sourceId: DataSourceId;
  sourceName: string;
  licenseLabel: string;
  attribution: string;
  termsUrl: string;
  /** Request URL with any credential redacted — safe to log/display. */
  sourceUrl: string | null;
  /** When we fetched it (ISO 8601). */
  retrievedAt: string;
  /** Latest data timestamp inside the payload (ISO/date), or null when
   *  the payload carries none — null is honest, never backfilled. */
  asOf: string | null;
};

export type UnavailableReason =
  | "missing_key"
  | "missing_identity"
  | "http_error"
  | "rate_limited"
  | "network_error"
  | "invalid_payload"
  | "empty_result"
  | "invalid_request";

export type DataResult<T> =
  | { status: "ok"; data: T; provenance: Provenance }
  | {
      status: "unavailable";
      reason: UnavailableReason;
      detail: string;
      sourceId: DataSourceId;
      licenseLabel: string;
      attribution: string;
    };

export function buildProvenance(
  sourceId: DataSourceId,
  retrievedAt: string,
  asOf: string | null,
  sourceUrl: string | null = null,
): Provenance {
  const s = DATA_SOURCES[sourceId];
  return {
    sourceId,
    sourceName: s.name,
    licenseLabel: s.licenseLabel,
    attribution: s.attribution,
    termsUrl: s.termsUrl,
    sourceUrl: sourceUrl ? redactCredentials(sourceUrl) : null,
    retrievedAt,
    asOf,
  };
}

function unavailable<T>(
  sourceId: DataSourceId,
  reason: UnavailableReason,
  detail: string,
): DataResult<T> {
  const s = DATA_SOURCES[sourceId];
  return {
    status: "unavailable",
    reason,
    detail,
    sourceId,
    licenseLabel: s.licenseLabel,
    attribution: s.attribution,
  };
}

/** Strip api_key-style credentials from a URL before it is stored,
 *  logged or shown. Unparseable input is returned with any
 *  `key=...`-shaped value masked rather than passed through raw. */
export function redactCredentials(url: string): string {
  try {
    const u = new URL(url);
    for (const p of [...u.searchParams.keys()]) {
      if (/key|token|secret|password/i.test(p)) u.searchParams.set(p, "REDACTED");
    }
    return u.toString();
  } catch {
    return url.replace(/([?&][^=&]*(?:key|token|secret|password)[^=&]*=)[^&]*/gi, "$1REDACTED");
  }
}

/** Staleness is a stated policy bound supplied by the caller, never
 *  tuned on outcomes. Unparseable asOf = stale (fail closed). */
export function isStale(asOf: string | null, maxAgeMs: number, nowMs: number): boolean {
  if (!asOf) return true;
  const t = Date.parse(asOf);
  if (!Number.isFinite(t)) return true;
  return nowMs - t > maxAgeMs;
}

// ---------- URL builders (validate inputs, never guess identifiers) ----------

/** EDGAR submissions URL. CIK must be digits; zero-padded to 10. */
export function edgarSubmissionsUrl(cik: string): string | null {
  if (!/^\d{1,10}$/.test(cik.trim())) return null;
  return `${DATA_SOURCES["sec-edgar"].baseUrl}/submissions/CIK${cik.trim().padStart(10, "0")}.json`;
}

export function gdeltArtListUrl(query: string, maxRecords = 25, timespan = "3d"): string | null {
  const q = query.trim();
  if (!q || q.length > 500) return null;
  if (!/^\d+(min|h|d|w|m)$/.test(timespan)) return null;
  const n = Math.min(250, Math.max(1, Math.floor(maxRecords) || 25));
  const u = new URL(DATA_SOURCES.gdelt.baseUrl);
  u.searchParams.set("query", q);
  u.searchParams.set("mode", "ArtList");
  u.searchParams.set("format", "json");
  u.searchParams.set("maxrecords", String(n));
  u.searchParams.set("timespan", timespan);
  u.searchParams.set("sort", "DateDesc");
  return u.toString();
}

/** FRED observations URL. Contains the key — callers must pass it only
 *  to fetch; provenance/logging go through redactCredentials. */
export function fredObservationsUrl(seriesId: string, apiKey: string): string | null {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(seriesId) || !apiKey.trim()) return null;
  const u = new URL(`${DATA_SOURCES.fred.baseUrl}/series/observations`);
  u.searchParams.set("series_id", seriesId);
  u.searchParams.set("api_key", apiKey.trim());
  u.searchParams.set("file_type", "json");
  return u.toString();
}

/** ECB SDMX csvdata URL. Flow/key charset is restrictive on purpose:
 *  a guessed key must fail here, not silently fetch the wrong series. */
export function ecbDataUrl(flowRef: string, key: string, lastNObservations = 30): string | null {
  if (!/^[A-Z0-9_]{1,32}$/.test(flowRef)) return null;
  if (!/^[A-Z0-9_.+]{1,128}$/.test(key)) return null;
  const n = Math.min(1000, Math.max(1, Math.floor(lastNObservations) || 30));
  return `${DATA_SOURCES.ecb.baseUrl}/data/${flowRef}/${key}?format=csvdata&lastNObservations=${n}`;
}

// ---------- Pure parsers (fixture-tested, fail closed) ----------

export type EdgarFiling = { accessionNumber: string; form: string; filingDate: string; primaryDocument: string | null };
export type EdgarSubmissions = { cik: string; name: string; filings: EdgarFiling[] };

/** Parse data.sec.gov submissions JSON. The recent-filings block is
 *  parallel arrays; any length mismatch or missing identity field is
 *  invalid_payload, not a partial guess. */
export function parseEdgarSubmissions(payload: unknown, retrievedAt: string, sourceUrl: string | null = null): DataResult<EdgarSubmissions> {
  const bad = (d: string) => unavailable<EdgarSubmissions>("sec-edgar", "invalid_payload", d);
  if (!payload || typeof payload !== "object") return bad("payload is not an object");
  const p = payload as Record<string, unknown>;
  const name = typeof p.name === "string" ? p.name.trim() : "";
  const cikRaw = typeof p.cik === "number" || typeof p.cik === "string" ? String(p.cik) : "";
  if (!name || !/^\d+$/.test(cikRaw)) return bad("missing company name or numeric CIK");
  const recent = (p.filings as Record<string, unknown> | undefined)?.recent as Record<string, unknown> | undefined;
  if (!recent) return bad("missing filings.recent block");
  const cols = ["accessionNumber", "form", "filingDate", "primaryDocument"] as const;
  for (const c of cols) if (!Array.isArray(recent[c])) return bad(`filings.recent.${c} is not an array`);
  const len = (recent.accessionNumber as unknown[]).length;
  for (const c of cols) {
    if ((recent[c] as unknown[]).length !== len) return bad("parallel filing arrays have mismatched lengths");
  }
  if (len === 0) return unavailable("sec-edgar", "empty_result", "no recent filings in payload");
  const filings: EdgarFiling[] = [];
  for (let i = 0; i < len; i++) {
    const accessionNumber = String((recent.accessionNumber as unknown[])[i] ?? "");
    const form = String((recent.form as unknown[])[i] ?? "");
    const filingDate = String((recent.filingDate as unknown[])[i] ?? "");
    const primaryDocument = String((recent.primaryDocument as unknown[])[i] ?? "") || null;
    if (!accessionNumber || !form || !/^\d{4}-\d{2}-\d{2}$/.test(filingDate)) {
      return bad(`filing row ${i} missing accession/form or bad filingDate`);
    }
    filings.push({ accessionNumber, form, filingDate, primaryDocument });
  }
  const asOf = filings.map((f) => f.filingDate).sort().at(-1) ?? null;
  return {
    status: "ok",
    data: { cik: cikRaw.padStart(10, "0"), name, filings },
    provenance: buildProvenance("sec-edgar", retrievedAt, asOf, sourceUrl),
  };
}

export type GdeltArticle = { url: string; title: string; domain: string | null; seenAt: string | null; language: string | null };

/** Parse GDELT DOC 2.0 ArtList JSON. Zero usable articles is
 *  empty_result (zero headlines fail the gate), and rows without a
 *  real http(s) URL + title are dropped and counted, never repaired. */
export function parseGdeltArtList(payload: unknown, retrievedAt: string, sourceUrl: string | null = null): DataResult<{ articles: GdeltArticle[]; dropped: number }> {
  type T = { articles: GdeltArticle[]; dropped: number };
  if (!payload || typeof payload !== "object") return unavailable<T>("gdelt", "invalid_payload", "payload is not an object (GDELT throttle replies are plain text)");
  const arts = (payload as Record<string, unknown>).articles;
  if (!Array.isArray(arts)) return unavailable<T>("gdelt", "invalid_payload", "missing articles array");
  const articles: GdeltArticle[] = [];
  let dropped = 0;
  for (const row of arts) {
    const r = (row ?? {}) as Record<string, unknown>;
    const url = typeof r.url === "string" ? r.url.trim() : "";
    const title = typeof r.title === "string" ? r.title.trim() : "";
    let okUrl = false;
    try { okUrl = ["http:", "https:"].includes(new URL(url).protocol); } catch { okUrl = false; }
    if (!okUrl || !title) { dropped++; continue; }
    articles.push({
      url,
      title,
      domain: typeof r.domain === "string" && r.domain ? r.domain : null,
      seenAt: typeof r.seendate === "string" && r.seendate ? r.seendate : null,
      language: typeof r.language === "string" && r.language ? r.language : null,
    });
  }
  if (articles.length === 0) return unavailable<T>("gdelt", "empty_result", `no usable articles (${dropped} dropped)`);
  const asOf = articles.map((a) => a.seenAt).filter(Boolean).sort().at(-1) ?? null;
  return { status: "ok", data: { articles, dropped }, provenance: buildProvenance("gdelt", retrievedAt, asOf, sourceUrl) };
}

export type FredSeries = {
  seriesId: string;
  points: { date: string; value: number }[];
  /** Observations FRED returned as '.' (missing) — kept missing. */
  missingCount: number;
  /** True when series notes contain 'Copyright': redistribution beyond
   *  personal use needs the data owner's permission. */
  copyrightedSeries: boolean;
  redistributionAllowed: boolean;
};

/** Parse FRED series/observations JSON. `seriesNotes` comes from the
 *  fred/series metadata call; unknown notes = treated as copyrighted
 *  (fail closed on redistribution, not on reading). */
export function parseFredObservations(
  payload: unknown,
  seriesId: string,
  retrievedAt: string,
  seriesNotes?: string | null,
  sourceUrl: string | null = null,
): DataResult<FredSeries> {
  if (!payload || typeof payload !== "object") return unavailable<FredSeries>("fred", "invalid_payload", "payload is not an object");
  const obs = (payload as Record<string, unknown>).observations;
  if (!Array.isArray(obs)) return unavailable<FredSeries>("fred", "invalid_payload", "missing observations array");
  const points: { date: string; value: number }[] = [];
  let missingCount = 0;
  for (const row of obs) {
    const r = (row ?? {}) as Record<string, unknown>;
    const date = typeof r.date === "string" ? r.date : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return unavailable<FredSeries>("fred", "invalid_payload", "observation with bad date");
    if (r.value === "." || r.value === null || r.value === undefined || r.value === "") { missingCount++; continue; }
    const value = typeof r.value === "number" ? r.value : Number(r.value);
    if (!Number.isFinite(value)) return unavailable<FredSeries>("fred", "invalid_payload", `non-numeric value on ${date}`);
    points.push({ date, value });
  }
  if (points.length === 0) return unavailable<FredSeries>("fred", "empty_result", `no numeric observations (${missingCount} missing)`);
  points.sort((a, b) => a.date.localeCompare(b.date));
  const copyrightedSeries = seriesNotes == null ? true : /copyright/i.test(seriesNotes);
  return {
    status: "ok",
    data: { seriesId, points, missingCount, copyrightedSeries, redistributionAllowed: !copyrightedSeries },
    provenance: buildProvenance("fred", retrievedAt, points.at(-1)?.date ?? null, sourceUrl),
  };
}

export type EcbSeries = { points: { period: string; value: number }[]; missingCount: number };

/** Parse ECB csvdata. Requires TIME_PERIOD + OBS_VALUE columns; empty
 *  OBS_VALUE rows count as missing, never zero. Deliberately minimal
 *  CSV handling: ECB csvdata fields here are unquoted codes/numbers —
 *  a quoted/comma-bearing row fails closed instead of misparsing. */
export function parseEcbCsv(text: string, retrievedAt: string, sourceUrl: string | null = null): DataResult<EcbSeries> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return unavailable<EcbSeries>("ecb", "empty_result", "no data rows in csvdata");
  const header = lines[0].split(",").map((h) => h.trim());
  const tIdx = header.indexOf("TIME_PERIOD");
  const vIdx = header.indexOf("OBS_VALUE");
  if (tIdx < 0 || vIdx < 0) return unavailable<EcbSeries>("ecb", "invalid_payload", "csvdata missing TIME_PERIOD/OBS_VALUE columns");
  const points: { period: string; value: number }[] = [];
  let missingCount = 0;
  for (const line of lines.slice(1)) {
    if (line.includes('"')) return unavailable<EcbSeries>("ecb", "invalid_payload", "quoted CSV row not supported — refusing to misparse");
    const cells = line.split(",");
    const period = (cells[tIdx] ?? "").trim();
    const raw = (cells[vIdx] ?? "").trim();
    if (!period) return unavailable<EcbSeries>("ecb", "invalid_payload", "row with empty TIME_PERIOD");
    if (raw === "") { missingCount++; continue; }
    const value = Number(raw);
    if (!Number.isFinite(value)) return unavailable<EcbSeries>("ecb", "invalid_payload", `non-numeric OBS_VALUE for ${period}`);
    points.push({ period, value });
  }
  if (points.length === 0) return unavailable<EcbSeries>("ecb", "empty_result", `no numeric observations (${missingCount} missing)`);
  points.sort((a, b) => a.period.localeCompare(b.period));
  return { status: "ok", data: { points, missingCount }, provenance: buildProvenance("ecb", retrievedAt, points.at(-1)?.period ?? null, sourceUrl) };
}

// ---------- Fail-closed fetch wrappers (injected fetch for tests) ----------

export type FetchFn = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

const defaultFetch: FetchFn = (url, init) => fetch(url, init);

async function fetchText(
  sourceId: DataSourceId,
  url: string,
  headers: Record<string, string>,
  fetchFn: FetchFn,
): Promise<DataResult<string>> {
  let res: Awaited<ReturnType<FetchFn>>;
  try {
    res = await fetchFn(url, { headers });
  } catch (e) {
    return unavailable(sourceId, "network_error", e instanceof Error ? e.message : "fetch failed");
  }
  if (res.status === 429) return unavailable(sourceId, "rate_limited", "HTTP 429 — back off, do not retry in a loop");
  if (!res.ok) return unavailable(sourceId, "http_error", `HTTP ${res.status} from ${DATA_SOURCES[sourceId].name}`);
  let body: string;
  try { body = await res.text(); } catch { return unavailable(sourceId, "network_error", "failed reading response body"); }
  if (!body.trim()) return unavailable(sourceId, "empty_result", "empty response body");
  return { status: "ok", data: body, provenance: buildProvenance(sourceId, new Date().toISOString(), null, url) };
}

function parseJsonBody<T>(
  sourceId: DataSourceId,
  body: string,
  parse: (payload: unknown) => DataResult<T>,
): DataResult<T> {
  let payload: unknown;
  try { payload = JSON.parse(body); } catch {
    // GDELT throttling and EDGAR 403 pages are plain text/HTML.
    const throttled = /limit requests|too many|rate/i.test(body);
    return unavailable(sourceId, throttled ? "rate_limited" : "invalid_payload",
      throttled ? "provider throttle message (non-JSON body)" : "response is not JSON");
  }
  return parse(payload);
}

/** EDGAR needs a declared identity: "App Name contact@real-domain".
 *  Placeholder/example contacts are rejected — SEC fair access asks
 *  for a real contact, and a fake one risks an IP limit for everyone. */
export function isDeclaredEdgarIdentity(ua: string | undefined): boolean {
  if (!ua) return false;
  const m = ua.trim().match(/^.{2,}?\s+([^\s@]+@[^\s@]+\.[^\s@]+)$/);
  if (!m) return false;
  return !/example\.(com|org|net)$/i.test(m[1]);
}

export async function fetchEdgarSubmissions(
  cik: string,
  opts: { userAgent?: string; fetchFn?: FetchFn; now?: () => string } = {},
): Promise<DataResult<EdgarSubmissions>> {
  const url = edgarSubmissionsUrl(cik);
  if (!url) return unavailable("sec-edgar", "invalid_request", "CIK must be 1–10 digits");
  const ua = opts.userAgent ?? process.env.SEC_EDGAR_USER_AGENT;
  if (!isDeclaredEdgarIdentity(ua)) {
    return unavailable("sec-edgar", "missing_identity",
      "SEC_EDGAR_USER_AGENT must be 'App Name contact@real-domain' (SEC fair access); refusing to call EDGAR undeclared");
  }
  const got = await fetchText("sec-edgar", url, { "User-Agent": ua!, Accept: "application/json", "Accept-Encoding": "gzip, deflate" }, opts.fetchFn ?? defaultFetch);
  if (got.status !== "ok") return got;
  const retrievedAt = (opts.now ?? (() => new Date().toISOString()))();
  return parseJsonBody("sec-edgar", got.data, (p) => parseEdgarSubmissions(p, retrievedAt, url));
}

export async function fetchGdeltArticles(
  query: string,
  opts: { maxRecords?: number; timespan?: string; fetchFn?: FetchFn; now?: () => string } = {},
): Promise<DataResult<{ articles: GdeltArticle[]; dropped: number }>> {
  const url = gdeltArtListUrl(query, opts.maxRecords, opts.timespan);
  if (!url) return unavailable("gdelt", "invalid_request", "empty/oversized query or bad timespan");
  const got = await fetchText("gdelt", url, { Accept: "application/json" }, opts.fetchFn ?? defaultFetch);
  if (got.status !== "ok") return got;
  const retrievedAt = (opts.now ?? (() => new Date().toISOString()))();
  return parseJsonBody("gdelt", got.data, (p) => parseGdeltArtList(p, retrievedAt, url));
}

export async function fetchFredSeries(
  seriesId: string,
  opts: { apiKey?: string; seriesNotes?: string | null; fetchFn?: FetchFn; now?: () => string } = {},
): Promise<DataResult<FredSeries>> {
  const key = opts.apiKey ?? process.env.FRED_API_KEY;
  if (!key?.trim()) {
    return unavailable("fred", "missing_key", "FRED_API_KEY not configured — FRED data unavailable, no fallback source substituted");
  }
  const url = fredObservationsUrl(seriesId, key);
  if (!url) return unavailable("fred", "invalid_request", "bad series id");
  const got = await fetchText("fred", url, { Accept: "application/json" }, opts.fetchFn ?? defaultFetch);
  if (got.status !== "ok") return got;
  const retrievedAt = (opts.now ?? (() => new Date().toISOString()))();
  return parseJsonBody("fred", got.data, (p) => parseFredObservations(p, seriesId, retrievedAt, opts.seriesNotes, url));
}

export async function fetchEcbSeries(
  flowRef: string,
  key: string,
  opts: { lastNObservations?: number; fetchFn?: FetchFn; now?: () => string } = {},
): Promise<DataResult<EcbSeries>> {
  const url = ecbDataUrl(flowRef, key, opts.lastNObservations);
  if (!url) return unavailable("ecb", "invalid_request", "bad dataflow or series key (keys come from the dataflow structure, never guessed)");
  const got = await fetchText("ecb", url, { Accept: "text/csv" }, opts.fetchFn ?? defaultFetch);
  if (got.status !== "ok") return got;
  const retrievedAt = (opts.now ?? (() => new Date().toISOString()))();
  return parseEcbCsv(got.data, retrievedAt, url);
}
