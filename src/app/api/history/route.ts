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
  const [{ points, error }, ohlc] = await Promise.all([
    historyFor(ticker),
    ohlcvFor(ticker, timeframe),
  ]);
  if (error) {
    return NextResponse.json({ error: "history_unavailable", message: error }, { status: 502 });
  }
  return NextResponse.json({ ticker, timeframe, points, candles: ohlc.candles, candles_error: ohlc.error, n: points.length, as_of: new Date().toISOString() });
}
