// Market universe + Yahoo Finance chart access (spec: docs, cross-asset scan).
// Free Yahoo chart API, no key. Momentum = 12m return minus 1m return
// (Moskowitz–Ooi–Pedersen time-series momentum), above/below 200-day average.

import type { HistoryPoint, OhlcPoint, ScanRow } from "./types";
import { UNIVERSE, searchUniverse, type Instrument } from "./universe";

export const TICKERS: Record<string, string> = {
  SPY: "US large cap S&P 500",
  QQQ: "Nasdaq-100",
  IWM: "US small cap Russell 2000",
  VTV: "US large cap value",
  VUG: "US large cap growth",
  XLE: "Energy sector",
  XLK: "Tech sector",
  EEM: "Emerging markets",
  EFA: "Developed international",
  "^FCHI": "CAC 40 France",
  AGG: "US aggregate bonds",
  IEF: "US 7-10yr Treasuries",
  SGOV: "US T-bills 0-3m",
  VNQ: "US REITs",
  GLD: "Gold",
  SLV: "Silver",
  USO: "WTI oil ETF",
  DBC: "Diversified commodities",
  "BTC-USD": "Bitcoin",
  "ETH-USD": "Ethereum",
  "SOL-USD": "Solana",
  "EURUSD=X": "EUR/USD",
};

const UA = { "User-Agent": "Mozilla/5.0" };

/** ScanRow plus per-row provenance / honesty flags (additive). */
export type ScanRowEx = ScanRow & {
  currency: string | null;
  /** ISO time of the last bar behind `price` — may be a stale close. */
  price_as_of: string | null;
  kind: Instrument["kind"] | null;
  /** True for yields / ^VIX: shown, but never momentum-ranked. */
  momentum_excluded: boolean;
  bars: number;
};

/** Momentum ranking with yields/VIX removed (they are not bond uptrends). */
export function rankByMomentum<T extends ScanRow & { momentum_excluded?: boolean }>(rows: T[]): T[] {
  // Decorate-sort-undecorate: read momentumPct once per row instead of
  // on every comparison (fast-anything profile, 2026-12-13).
  const decorated: [number, T][] = [];
  for (const r of rows)
    if (r.available && !r.momentum_excluded) decorated.push([r.momentumPct ?? -999, r]);
  decorated.sort((a, b) => b[0] - a[0]);
  return decorated.map((d) => d[1]);
}

export async function fetchCloses(
  ticker: string,
): Promise<{
  closes: number[]; timestamps: number[]; error: string | null;
  currency: string | null; priceAsOf: string | null;
}> {
  const empty = { closes: [], timestamps: [], currency: null, priceAsOf: null };
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=2y&interval=1d&events=div%2Csplit`,
      { headers: UA, signal: AbortSignal.timeout(15000) },
    );
    if (!res.ok) return { ...empty, error: `HTTP ${res.status}` };
    const j = await res.json();
    const result = j?.chart?.result?.[0];
    const rawQuote: unknown[] = result?.indicators?.quote?.[0]?.close ?? [];
    const rawAdj: unknown[] = result?.indicators?.adjclose?.[0]?.adjclose ?? [];
    // Adjusted close where available (dividends/splits), else close.
    const rawCloses: unknown[] = rawQuote.map((c, i) =>
      typeof rawAdj[i] === "number" && Number.isFinite(rawAdj[i]) && (rawAdj[i] as number) > 0 ? rawAdj[i] : c,
    );
    const rawTs: unknown[] = result?.timestamp ?? [];
    // Filter close+timestamp TOGETHER: Yahoo returns null bars, and
    // filtering closes alone shifts every later date against its value.
    const closes: number[] = [], timestamps: number[] = [];
    for (let i = 0; i < rawCloses.length; i++) {
      const c = rawCloses[i], t = rawTs[i];
      if (typeof c === "number" && Number.isFinite(c) && c > 0 && typeof t === "number" && Number.isFinite(t)) {
        closes.push(c); timestamps.push(t);
      }
    }
    const currency = typeof result?.meta?.currency === "string" ? result.meta.currency : null;
    const priceAsOf = timestamps.length
      ? new Date(timestamps[timestamps.length - 1] * 1000).toISOString() : null;
    if (closes.length < 30) return { closes, timestamps, currency, priceAsOf, error: "too few bars" };
    return { closes, timestamps, currency, priceAsOf, error: null };
  } catch (e) {
    return { ...empty, error: String(e) };
  }
}

export type MomentumResult = {
  /** Null when fewer than 252 bars: a since-inception return is not 12m. */
  ret12m: number | null;
  ret1m: number | null;
  /** True 12-1 momentum: P(t-22)/P(t-252)-1, null without 252 bars. */
  mom: number | null;
  /** Null when fewer than 200 bars: no 200-day average exists. */
  above200d: boolean | null;
  bars: number;
  /** Actual window behind the numbers, for honest labels. */
  windowLabel: string;
  sufficient: boolean;
};

export function momentum(closes: number[]): MomentumResult {
  const n = closes.length;
  const valid = closes.every((c) => Number.isFinite(c) && c > 0);
  const ret12m = valid && n >= 252 ? closes[n - 1] / closes[n - 252] - 1 : null;
  const ret1m = valid && n > 22 ? closes[n - 1] / closes[n - 22] - 1 : null;
  const mom = valid && n >= 252 ? closes[n - 22] / closes[n - 252] - 1 : null;
  const above200d =
    valid && n >= 200
      ? closes[n - 1] > closes.slice(-200).reduce((s, c) => s + c, 0) / 200
      : null;
  return {
    ret12m, ret1m, mom, above200d, bars: n,
    windowLabel:
      n >= 252 ? "12m (252 bars), 12-1 momentum, 200-day average"
      : `${n} bars only — insufficient history for 12m/200-day labels`,
    sufficient: n >= 252 && valid,
  };
}

/** Staleness gate (RISK-03/REL-05): a price older than maxAgeDays
 *  (default 7 calendar days, covering weekends/holidays) cannot pass
 *  a scan. A FUTURE-dated price_as_of is invalid data, not fresh
 *  data: it is stale/invalid too (1h tolerance for clock skew and
 *  session-open bar timestamps). Missing/unparseable = stale. */
export function priceIsStale(priceAsOf: string | null, now = new Date(), maxAgeDays = 7): boolean {
  if (!priceAsOf) return true;
  const t = Date.parse(priceAsOf);
  if (!Number.isFinite(t)) return true;
  if (t - now.getTime() > 3_600_000) return true; // future-dated
  return now.getTime() - t > maxAgeDays * 86_400_000;
}

// Batched, cached scan over the full catalogue. Yahoo is free/no-key and
// rate-limits, so we never fire the whole catalogue at once: concurrency is
// capped, results are cached 5 minutes, and callers must report
// "scanned N of M" honestly rather than claiming everything instantly.
const scanCache = new Map<string, { ts: number; row: ScanRowEx }>();
const CACHE_MS = 5 * 60 * 1000;

async function scanOne(inst: Instrument): Promise<ScanRowEx> {
  const hit = scanCache.get(inst.symbol);
  if (hit && Date.now() - hit.ts < CACHE_MS) return hit.row;
  const { closes, error, currency, priceAsOf } = await fetchCloses(inst.symbol);
  const base = { ticker: inst.symbol, label: inst.name, category: inst.category, tags: inst.tags,
    risk: inst.risk, source: "Yahoo Finance", currency, price_as_of: priceAsOf,
    kind: inst.kind ?? null, momentum_excluded: Boolean(inst.momentumExcluded),
    bars: closes.length };
  if (error || closes.length === 0) {
    // Failures are NOT cached: a transient Yahoo 429 must not stick for
    // 5 minutes and masquerade as "this symbol has no data".
    return { ...base, available: false, error: error ?? "no data",
      price: null, ret12mPct: null, ret1mPct: null, momentumPct: null, above200d: null };
  }
  const m = momentum(closes);
  const pct = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 10);
  const row: ScanRowEx = { ...base, available: true, error: null,
    price: closes[closes.length - 1],
    ret12mPct: pct(m.ret12m), ret1mPct: pct(m.ret1m),
    momentumPct: pct(m.mom), above200d: m.above200d };
  scanCache.set(inst.symbol, { ts: Date.now(), row });
  return row;
}

export async function scanInstruments(list: Instrument[]): Promise<ScanRowEx[]> {
  const rows: ScanRowEx[] = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) { const i = next++; rows[i] = await scanOne(list[i]); }
  }
  await Promise.all(Array.from({ length: Math.min(16, list.length) }, worker));
  return rows;
}

// Market-convention base-currency priority, so the kept direction of a
// pair is EUR/USD (not USD/EUR) and USD/JPY (not JPY/USD).
const FX_BASE_PRIORITY = ["EUR", "GBP", "AUD", "NZD", "USD", "CAD", "CHF", "JPY"];

/** One direction per unordered forex pair — reciprocals are mirror images
 *  with opposite momentum and must not both crowd the default scan. */
export function dedupeForexReciprocals(list: Instrument[]): Instrument[] {
  const best = new Map<string, Instrument>();
  const out: Instrument[] = [];
  for (const i of list) {
    if (!/^[A-Z]{6}=X$/.test(i.symbol)) { out.push(i); continue; }
    const [a, b] = [i.symbol.slice(0, 3), i.symbol.slice(3, 6)];
    const key = [a, b].sort().join("/");
    const cur = best.get(key);
    const rank = (x: string) => { const r = FX_BASE_PRIORITY.indexOf(x); return r === -1 ? 99 : r; };
    if (!cur || rank(a) < rank(cur.symbol.slice(0, 3))) best.set(key, i);
  }
  // Preserve catalogue order of the kept rows, non-pairs in place at end.
  const kept = new Set(best.values());
  return [...list.filter((i) => kept.has(i)), ...out.filter((i) => !kept.has(i))];
}

/** Representative cross-category sample for the dashboard strip.
 *  Yields/^VIX (momentumExcluded) are left out — they are indicators,
 *  not momentum candidates; bond futures are included. */
let defaultScanCache: Instrument[] | null = null;
export function defaultScanSet(limit = 160): Instrument[] {
  // Static catalogue: compute the quota sample once, return a copy.
  if (!defaultScanCache) {
    const quotas: Record<string, number> = { forex: 20, crypto: 40, companies: 64, etfs: 16, indices: 10, commodities: 6, bonds: 4 };
    const picked: Instrument[] = [];
    for (const [cat, n] of Object.entries(quotas)) {
      let pool = UNIVERSE.filter((i) => i.category === cat && !i.momentumExcluded);
      if (cat === "forex") pool = dedupeForexReciprocals(pool);
      picked.push(...pool.slice(0, n));
    }
    defaultScanCache = picked;
  }
  return defaultScanCache.slice(0, limit);
}

export async function scanAll(limit = 160): Promise<ScanRowEx[]> {
  return rankByMomentum(await scanInstruments(defaultScanSet(limit)));
}

export { searchUniverse };

export async function historyFor(ticker: string): Promise<{
  points: HistoryPoint[];
  error: string | null;
  currency: string | null;
  price_as_of: string | null;
}> {
  const { closes, timestamps, error, currency, priceAsOf } = await fetchCloses(ticker);
  if (error) return { points: [], error, currency, price_as_of: priceAsOf };
  const points: HistoryPoint[] = closes.map((v, i) => ({
    t: new Date(timestamps[i] * 1000).toISOString().slice(0, 10),
    // 8 significant figures, not 2dp: small coins (ACT ~0.0001) must not
    // round to 0.00 and flat-line the chart.
    v: Number(v.toPrecision(8)),
  }));
  return { points, error: null, currency, price_as_of: priceAsOf };
}


export const TIMEFRAME_PARAMS: Record<string, { range: string; interval: string }> = {
  "1D": { range: "1d", interval: "5m" },
  "1W": { range: "5d", interval: "15m" },
  "1M": { range: "1mo", interval: "1d" },
  "1Y": { range: "1y", interval: "1d" },
  "5Y": { range: "5y", interval: "1wk" },
  // Maximum history the source returns for this symbol (inception where
  // Yahoo has it), monthly bars so decades fit one response. This is
  // Yahoo Finance history, NOT TradingView data: TradingView has no
  // free public data API for redistribution and scraping it would
  // violate its terms. Coverage metadata below states exactly what
  // came back (first bar, bar count) instead of claiming "all history".
  MAX: { range: "max-daily", interval: "1d" },
  // Back-compat alias for old clients/bookmarks.
  ALL: { range: "max-daily", interval: "1d" },
};

export type HistoryCoverage = {
  source: string;
  range: string;
  interval: string;
  bars: number;
  first_bar: string | null;
  last_bar: string | null;
  /** Bars the source returned with null OHLC, dropped not invented. */
  gaps_dropped: number;
  adjusted_close_available: boolean;
  note: string;
};

export async function ohlcvFor(
  ticker: string,
  timeframe = "1Y",
): Promise<{
  candles: OhlcPoint[];
  error: string | null;
  currency: string | null;
  price_as_of: string | null;
  coverage: HistoryCoverage;
}> {
  const { range, interval } = TIMEFRAME_PARAMS[timeframe] ?? TIMEFRAME_PARAMS["1Y"];
  const coverage = (candles: OhlcPoint[], gaps: number, adj: boolean): HistoryCoverage => ({
    source: "Yahoo Finance chart API (free, no key; delayed/cached, not a live feed)",
    range,
    interval,
    bars: candles.length,
    first_bar: candles.length ? new Date(candles[0].time * 1000).toISOString() : null,
    last_bar: candles.length
      ? new Date(candles[candles.length - 1].time * 1000).toISOString()
      : null,
    gaps_dropped: gaps,
    adjusted_close_available: adj,
    note:
      timeframe === "MAX" || timeframe === "ALL"
        ? "Daily bars from the earliest date Yahoo returns for this symbol (period1=0). First bar may post-date inception. Not TradingView data."
        : "History from Yahoo Finance. First/last bar and gaps are reported, not hidden.",
  });
  try {
    // range=max coarsens to monthly/quarterly; period1=0 keeps daily
    // bars back to the earliest date Yahoo has (research 2026-12-13).
    const query =
      range === "max-daily"
        ? `period1=0&period2=${Math.floor(Date.now() / 1000)}&interval=${interval}`
        : `range=${range}&interval=${interval}`;
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${query}&events=div%2Csplit`,
      { headers: UA, signal: AbortSignal.timeout(20000) },
    );
    if (!res.ok)
      return { candles: [], error: `HTTP ${res.status}`, currency: null, price_as_of: null, coverage: coverage([], 0, false) };
    const j = await res.json();
    const result = j?.chart?.result?.[0];
    const ts: number[] = result?.timestamp ?? [];
    const q = result?.indicators?.quote?.[0] ?? {};
    const adj: unknown[] = result?.indicators?.adjclose?.[0]?.adjclose ?? [];
    const byTime = new Map<number, OhlcPoint>();
    let gaps = 0;
    let adjAvailable = false;
    for (let i = 0; i < ts.length; i++) {
      const [o, h, l, c] = [q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i]];
      if (![o, h, l, c].every((v) => typeof v === "number" && Number.isFinite(v))) {
        gaps++;
        continue;
      }
      const v = q.volume?.[i];
      const a = adj[i];
      const adjustedClose = typeof a === "number" && Number.isFinite(a) ? a : null;
      if (adjustedClose !== null) adjAvailable = true;
      byTime.set(ts[i], {
        time: ts[i],
        open: o, high: h, low: l, close: c,
        volume: typeof v === "number" && Number.isFinite(v) ? v : null,
        adjustedClose,
      });
    }
    const candles = [...byTime.values()].sort((a, b) => a.time - b.time);
    const currency = typeof result?.meta?.currency === "string" ? result.meta.currency : null;
    const price_as_of = candles.length
      ? new Date(candles[candles.length - 1].time * 1000).toISOString() : null;
    const cov = coverage(candles, gaps, adjAvailable);
    if (candles.length < 2) return { candles, error: "too few bars", currency, price_as_of, coverage: cov };
    return { candles, error: null, currency, price_as_of, coverage: cov };
  } catch (e) {
    return { candles: [], error: String(e), currency: null, price_as_of: null, coverage: coverage([], 0, false) };
  }
}
