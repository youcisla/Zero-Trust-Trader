import { NextResponse } from "next/server";
import { historyFor, ohlcvFor } from "@/lib/yahoo";
import { validTicker } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ticker = (new URL(req.url).searchParams.get("ticker") ?? "USO").trim().toUpperCase();
  if (!validTicker(ticker)) {
    return NextResponse.json({ error: "bad_ticker" }, { status: 400 });
  }
  const timeframe = (new URL(req.url).searchParams.get("timeframe") ?? "1Y").toUpperCase();
  const [{ points, error, currency, price_as_of }, ohlc] = await Promise.all([
    historyFor(ticker),
    ohlcvFor(ticker, timeframe),
  ]);
  if (error) {
    return NextResponse.json({ error: "history_unavailable", message: error }, { status: 502 });
  }
  return NextResponse.json({ ticker, timeframe, points, candles: ohlc.candles, candles_error: ohlc.error, n: points.length, currency: currency ?? ohlc.currency, price_as_of: price_as_of ?? ohlc.price_as_of, as_of: new Date().toISOString() });
}
