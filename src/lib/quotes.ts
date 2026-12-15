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
};
export type QuotesResponse = { asOf: string; quotes: Quote[] };

export function quoteSymbols(input: string | null): string[] | null {
  if (!input || input.length > 300) return null;
  const symbols = input.split(",").map(normalizeSymbolInput);
  if (symbols.length > 12 || symbols.some(s => !s || !findInstrument(s))) return null;
  return [...new Set(symbols)];
}

async function readQuote(symbol: string, deps: YahooDeps, window: "1D" | "1M"): Promise<Quote> {
  const missing = { symbol, price: null, currency: null, changePct: null, asOf: null, series: [] };
  try {
    const { candles, error, currency, price_as_of: asOf, coverage } = await ohlcvFor(symbol, window, deps);
    const now = new Date((deps.now ?? Date.now)());
    if (error || !asOf || Date.parse(asOf) > now.getTime() || priceIsStale(asOf, now)) return missing;
    const series = candles.map(c => c.close);
    if (series.some(p => !Number.isFinite(p) || p <= 0)) return missing;
    const price = series[series.length - 1];
    const base = window === "1D" ? series[0] : series[series.length - 2];
    const change = (price / base - 1) * 100;
    // A missing bar can turn a reported daily move into a multi-session change.
    const changePct = coverage.gaps_dropped || !Number.isFinite(change) ? null : change;
    return { symbol, price, currency, changePct, asOf, series };
  } catch {
    return missing;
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
  return { asOf: new Date((deps.now ?? Date.now)()).toISOString(), quotes };
}
