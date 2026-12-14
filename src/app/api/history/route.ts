import { NextResponse } from "next/server";
import { historyFor, ohlcvFor } from "@/lib/yahoo";
import { validTicker } from "@/lib/utils";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";
import { DEFAULT_SYMBOL, DEFAULT_TIMEFRAME, normalizeSymbolInput } from "@/lib/chart-defaults";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const rl = rateLimit(req, "history", 120);
  if (!rl.ok)
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } });
  const ticker = normalizeSymbolInput(new URL(req.url).searchParams.get("ticker") ?? DEFAULT_SYMBOL);
  if (!validTicker(ticker)) {
    return NextResponse.json({ error: "bad_ticker" }, { status: 400 });
  }
  const timeframe = (new URL(req.url).searchParams.get("timeframe") ?? DEFAULT_TIMEFRAME).toUpperCase();
  if (!["1D", "1W", "1M", "1Y", "5Y", "MAX", "ALL"].includes(timeframe)) {
    return NextResponse.json({ error: "bad_timeframe" }, { status: 400 });
  }
  const [{ points, error, currency, price_as_of }, ohlc] = await Promise.all([
    historyFor(ticker),
    ohlcvFor(ticker, timeframe),
  ]);
  if (error && ohlc.candles.length === 0) {
    return NextResponse.json({ error: "history_unavailable", message: error }, { status: 502 });
  }
  return NextResponse.json({ ticker, timeframe, points, candles: ohlc.candles, candles_error: ohlc.error, coverage: ohlc.coverage, n: points.length, currency: currency ?? ohlc.currency, price_as_of: price_as_of ?? ohlc.price_as_of, as_of: new Date().toISOString(), source: ohlc.coverage.source, polling_note: "Polling refresh, delayed/cached source — not a live streaming feed." });
}
