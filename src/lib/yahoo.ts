// Market universe + Yahoo Finance chart access (spec: docs, cross-asset scan).
// Free Yahoo chart API, no key. Momentum = 12m return minus 1m return
// (Moskowitz–Ooi–Pedersen time-series momentum), above/below 200-day average.

import type { HistoryPoint, OhlcPoint, ScanRow } from "./types";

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

export async function fetchCloses(
  ticker: string,
): Promise<{ closes: number[]; timestamps: number[]; error: string | null }> {
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d`,
      { headers: UA, signal: AbortSignal.timeout(15000) },
    );
    if (!res.ok) return { closes: [], timestamps: [], error: `HTTP ${res.status}` };
    const j = await res.json();
    const result = j?.chart?.result?.[0];
    const closes: number[] = (result?.indicators?.quote?.[0]?.close ?? []).filter(
      (c: unknown): c is number => typeof c === "number",
    );
    const timestamps: number[] = result?.timestamp ?? [];
    if (closes.length < 30) return { closes, timestamps, error: "too few bars" };
    return { closes, timestamps, error: null };
  } catch (e) {
    return { closes: [], timestamps: [], error: String(e) };
  }
}

export function momentum(closes: number[]) {
  const n = closes.length;
  const ret12m =
    n >= 252 ? closes[n - 1] / closes[n - 252] - 1 : closes[n - 1] / closes[0] - 1;
  const ret1m = n > 22 ? closes[n - 1] / closes[n - 22] - 1 : 0;
  const mom = ret12m - ret1m;
  const window = closes.slice(-200);
  const ma200 = window.reduce((s, c) => s + c, 0) / window.length;
  return { ret12m, ret1m, mom, above200d: closes[n - 1] > ma200 };
}

export async function scanAll(): Promise<ScanRow[]> {
  const rows: ScanRow[] = [];
  await Promise.all(
    Object.entries(TICKERS).map(async ([ticker, label]) => {
      const { closes, error } = await fetchCloses(ticker);
      if (error || closes.length === 0) return;
      const m = momentum(closes);
      rows.push({
        ticker,
        label,
        price: Math.round(closes[closes.length - 1] * 100) / 100,
        ret12mPct: Math.round(m.ret12m * 1000) / 10,
        ret1mPct: Math.round(m.ret1m * 1000) / 10,
        momentumPct: Math.round(m.mom * 1000) / 10,
        above200d: m.above200d,
      });
    }),
  );
  rows.sort((a, b) => b.momentumPct - a.momentumPct);
  return rows;
}

export async function historyFor(ticker: string): Promise<{
  points: HistoryPoint[];
  error: string | null;
}> {
  const { closes, timestamps, error } = await fetchCloses(ticker);
  if (error) return { points: [], error };
  const points: HistoryPoint[] = closes.map((v, i) => ({
    t: new Date((timestamps[i] ?? 0) * 1000).toISOString().slice(0, 10),
    v: Math.round(v * 100) / 100,
  }));
  return { points, error: null };
}


export const TIMEFRAME_PARAMS: Record<string, { range: string; interval: string }> = {
  "1D": { range: "1d", interval: "5m" },
  "1W": { range: "5d", interval: "15m" },
  "1M": { range: "1mo", interval: "1d" },
  "1Y": { range: "1y", interval: "1d" },
  ALL: { range: "5y", interval: "1wk" },
};

export async function ohlcvFor(
  ticker: string,
  timeframe = "1Y",
): Promise<{ candles: OhlcPoint[]; error: string | null }> {
  const { range, interval } = TIMEFRAME_PARAMS[timeframe] ?? TIMEFRAME_PARAMS["1Y"];
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=${interval}`,
      { headers: UA, signal: AbortSignal.timeout(15000) },
    );
    if (!res.ok) return { candles: [], error: `HTTP ${res.status}` };
    const j = await res.json();
    const result = j?.chart?.result?.[0];
    const ts: number[] = result?.timestamp ?? [];
    const q = result?.indicators?.quote?.[0] ?? {};
    const byTime = new Map<number, OhlcPoint>();
    for (let i = 0; i < ts.length; i++) {
      const [o, h, l, c] = [q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i]];
      if (![o, h, l, c].every((v) => typeof v === "number" && Number.isFinite(v))) continue;
      const v = q.volume?.[i];
      byTime.set(ts[i], {
        time: ts[i],
        open: o, high: h, low: l, close: c,
        volume: typeof v === "number" && Number.isFinite(v) ? v : null,
      });
    }
    const candles = [...byTime.values()].sort((a, b) => a.time - b.time);
    if (candles.length < 2) return { candles, error: "too few bars" };
    return { candles, error: null };
  } catch (e) {
    return { candles: [], error: String(e) };
  }
}
