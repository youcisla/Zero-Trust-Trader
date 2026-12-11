"use client";

// TradingView-style chart via the open-source lightweight-charts library:
// candlesticks, volume histogram, EMA 50/200, crosshair OHLC readout.
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type HistoryResponse } from "@/lib/client";
import { useUi, type Timeframe } from "@/lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { fmtPct } from "@/lib/utils";

const FRAMES: Timeframe[] = ["1D", "1W", "1M", "1Y", "ALL"];
export const CHART_SYMBOLS = ["USO", "SPY", "QQQ", "GLD", "SLV", "XLE", "XLK", "BTC-USD", "ETH-USD", "SOL-USD", "EURUSD=X", "^FCHI"]; // quick picks only — full catalogue is in the Universe browser below

function ema(values: number[], period: number): (number | null)[] {
  const k = 2 / (period + 1);
  let prev: number | null = null;
  return values.map((v, i) => {
    if (i < period - 1) return null;
    prev = prev === null ? values.slice(0, period).reduce((a, b) => a + b, 0) / period : v * k + prev * (1 - k);
    return prev;
  });
}

export function HeroChart() {
  const ticker = useUi((s) => s.ticker);
  const setTicker = useUi((s) => s.setTicker);
  const timeframe = useUi((s) => s.timeframe);
  const setTimeframe = useUi((s) => s.setTimeframe);
  const theme = useUi((s) => s.theme);
  const hostRef = useRef<HTMLDivElement>(null);
  const [ohlc, setOhlc] = useState<string>("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["history", ticker, timeframe],
    queryFn: () => api<HistoryResponse>(`/api/history?ticker=${encodeURIComponent(ticker)}&timeframe=${timeframe}`),
    refetchInterval: 60_000,
  });
  const candles = useMemo(() => data?.candles ?? [], [data]);
  const change = candles.length >= 2 ? ((candles.at(-1)!.close - candles[0].close) / candles[0].close) * 100 : 0;
  const last = candles.at(-1);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || candles.length < 2) return;
    let chart: import("lightweight-charts").IChartApi | null = null;
    let disposed = false;
    (async () => {
      const { createChart, CandlestickSeries, HistogramSeries, LineSeries, ColorType, CrosshairMode } =
        await import("lightweight-charts");
      if (disposed || !hostRef.current) return;
      const dark = theme === "dark";
      chart = createChart(host, {
        autoSize: true,
        height: 380,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: dark ? "#cbd5e1" : "#334155",
          fontFamily: "inherit",
        },
        grid: {
          vertLines: { color: dark ? "rgba(148,163,184,.12)" : "rgba(100,116,139,.15)" },
          horzLines: { color: dark ? "rgba(148,163,184,.12)" : "rgba(100,116,139,.15)" },
        },
        crosshair: { mode: CrosshairMode.Normal },
        rightPriceScale: { borderVisible: false },
        timeScale: { borderVisible: false, timeVisible: timeframe === "1D" || timeframe === "1W" },
      });
      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: "#10b981", downColor: "#ef4444",
        borderUpColor: "#10b981", borderDownColor: "#ef4444",
        wickUpColor: "#10b981", wickDownColor: "#ef4444",
      });
      candleSeries.setData(candles.map((c) => ({
        time: c.time as import("lightweight-charts").UTCTimestamp,
        open: c.open, high: c.high, low: c.low, close: c.close,
      })));
      const volume = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" } });
      chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      volume.setData(candles.filter((c) => c.volume !== null).map((c) => ({
        time: c.time as import("lightweight-charts").UTCTimestamp,
        value: c.volume as number,
        color: c.close >= c.open ? "rgba(16,185,129,.45)" : "rgba(239,68,68,.45)",
      })));
      const closes = candles.map((c) => c.close);
      for (const [period, color] of [[50, "#38bdf8"], [200, "#f59e0b"]] as const) {
        const line = chart.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        line.setData(ema(closes, period).flatMap((v, i) =>
          v === null ? [] : [{ time: candles[i].time as import("lightweight-charts").UTCTimestamp, value: v }]));
      }
      chart.subscribeCrosshairMove((param) => {
        const d = param.seriesData.get(candleSeries) as
          | { open: number; high: number; low: number; close: number } | undefined;
        setOhlc(d
          ? `O ${d.open.toFixed(2)}  H ${d.high.toFixed(2)}  L ${d.low.toFixed(2)}  C ${d.close.toFixed(2)}  ${d.close >= d.open ? "↑ up" : "↓ down"}`
          : "");
      });
      chart.timeScale().fitContent();
    })();
    return () => { disposed = true; chart?.remove(); };
  }, [candles, theme, timeframe]);

  return (
    <Card id="chart">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>
              {ticker}
              {last && <span className="tnum ml-2">${last.close.toFixed(2)}</span>}
              {candles.length >= 2 && (
                <span className={`tnum ml-2 text-base ${change >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                  {change >= 0 ? "↑" : "↓"} {fmtPct(change)} ({timeframe})
                </span>
              )}
            </CardTitle>
            <CardDescription>
              Candles ↑ green / ↓ red · volume below · <span className="text-sky-500">EMA 50</span> ·{" "}
              <span className="text-amber-500">EMA 200</span>
              {data ? ` · ${candles.length} bars · Yahoo Finance, no key` : ""}
            </CardDescription>
            <p className="tnum mt-1 min-h-5 text-sm text-muted-foreground" aria-live="polite">
              {ohlc || (last ? `O ${last.open.toFixed(2)}  H ${last.high.toFixed(2)}  L ${last.low.toFixed(2)}  C ${last.close.toFixed(2)}` : "")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="chart-symbol">Symbol (any of the full catalogue)</label>
            <input id="chart-symbol" list="chart-symbol-list" value={ticker}
              onChange={(e) => setTicker(e.target.value.toUpperCase())}
              placeholder="Any symbol…"
              className="tnum h-9 w-36 rounded-md border border-input bg-background px-2 text-sm" />
            <datalist id="chart-symbol-list">
              {CHART_SYMBOLS.map((s) => <option key={s} value={s} />)}
            </datalist>
            <div className="flex rounded-md border" role="group" aria-label="Timeframe">
              {FRAMES.map((f) => (
                <Button key={f} size="sm" variant={timeframe === f ? "default" : "ghost"}
                  onClick={() => setTimeframe(f)}
                  className="rounded-none first:rounded-l-md last:rounded-r-md">{f}</Button>
              ))}
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading && <p className="text-sm text-muted-foreground">Loading chart…</p>}
        {error && <p className="text-sm text-destructive">Chart unavailable: {String(error)}</p>}
        {!isLoading && !error && candles.length < 2 && (
          <p className="text-sm text-muted-foreground">
            No OHLC data returned for {ticker} on {timeframe}{data?.candles_error ? ` (${data.candles_error})` : ""}. Nothing is drawn instead of guessing.
          </p>
        )}
        <div ref={hostRef} className="h-[380px] w-full" role="img"
          aria-label={`${ticker} candlestick chart, ${timeframe}, ${change >= 0 ? "up" : "down"} ${fmtPct(change)}`} />
        <p className="mt-2 text-xs text-muted-foreground">
          TradingView Lightweight Charts. Past performance is not a prediction — this shows what already happened.
        </p>
      </CardContent>
    </Card>
  );
}
