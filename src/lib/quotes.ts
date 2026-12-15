import { normalizeSymbolInput } from "./chart-defaults";
import { findInstrument } from "./universe";
import { ohlcvFor, priceIsStale, type YahooDeps } from "./yahoo";

export type Quote = {
  symbol: string;
  price: number | null;
  currency: string | null;
  changePct: number | null;
  asOf: string | null;
  series: number[];
  health: "delayed" | "older" | "gaps" | "stale" | "future" | "invalid" | "insufficient" | "unavailable";
  receivedAt: string | null;
  lookupMs: number;
  gaps: number | null;
};
export type QuotesResponse = { asOf: string; quotes: Quote[]; source: "Yahoo Finance"; interval: "5m" | "1d" };

export function quoteSymbols(input: string | null): string[] | null {
  if (!input || input.length > 300) return null;
  const symbols = input.split(",").map(normalizeSymbolInput);
  if (symbols.length > 12 || symbols.some(s => !s || !findInstrument(s))) return null;
  return [...new Set(symbols)];
}

async function readQuote(symbol: string, deps: YahooDeps, window: "1D" | "1M"): Promise<Quote> {
  const clock = deps.now ?? Date.now;
  const start = clock();
  const missing = { symbol, price: null, currency: null, changePct: null, series: [] };
  try {
    const { candles, error, currency, price_as_of: asOf, coverage } = await ohlcvFor(symbol, window, deps);
    const now = new Date(clock());
    const lookupMs = Math.max(0, now.getTime() - start);
    const received = {
      symbol, asOf, lookupMs, receivedAt: candles.length ? now.toISOString() : null,
      gaps: candles.length ? coverage.gaps_dropped : null,
    };
    const reject = (health: Quote["health"]) => ({ ...missing, ...received, health });
    if (error || !asOf) return reject(candles.length ? "insufficient" : "unavailable");
    const age = now.getTime() - Date.parse(asOf);
    if (age < 0) return reject("future");
    if (priceIsStale(asOf, now)) return reject("stale");
    const series = candles.map(c => c.close);
    if (series.some(p => !Number.isFinite(p) || p <= 0)) return reject("invalid");
    const price = series[series.length - 1];
    const base = window === "1D" ? series[0] : series[series.length - 2];
    const change = (price / base - 1) * 100;
    // A missing bar can turn a reported daily move into a multi-session change.
    const changePct = coverage.gaps_dropped || !Number.isFinite(change) ? null : change;
    const older = age > (window === "1D" ? 30 * 60_000 : 2 * 86_400_000);
    return { ...received, price, currency, changePct, series,
      health: older ? "older" : coverage.gaps_dropped ? "gaps" : "delayed" };
  } catch {
    return { ...missing, health: "unavailable", asOf: null, receivedAt: null, gaps: null,
      lookupMs: Math.max(0, clock() - start) };
  }
}

export async function watchQuotes(symbols: string[], deps: YahooDeps = {}, window: "1D" | "1M" = "1M"): Promise<QuotesResponse> {
  // Yahoo coalesces identical requests across callers. Bound distinct reads per watchlist.
  const quotes: Quote[] = [];
  let next = 0;
  async function worker() {
    while (next < symbols.length) {
      const index = next++;
      quotes[index] = await readQuote(symbols[index], deps, window);
    }
  }
  await Promise.all(Array.from({ length: Math.min(symbols.length, 4) }, worker));
  return { asOf: new Date((deps.now ?? Date.now)()).toISOString(), quotes,
    source: "Yahoo Finance", interval: window === "1D" ? "5m" : "1d" };
}
