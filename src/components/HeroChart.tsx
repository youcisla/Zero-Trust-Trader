"use client";

// TradingView-style chart via the open-source lightweight-charts library:
// candlesticks, volume histogram, EMA 50/200, crosshair OHLC readout.
// The chart instance is created once and its series updated on refetch, so
// the user's zoom/pan survives the 60s poll (fitContent only on symbol or
// timeframe change).
import { useEffect, useMemo, useRef, useState } from "react";
import { useHistory } from "@/lib/use-history";
import { useUi, type Timeframe } from "@/lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { fmtPct } from "@/lib/utils";
import { windowRisk } from "@/lib/window-risk";
import { formatPrice, friendlyError } from "./format";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";
import { Skeleton } from "./ui/skeleton";
import { displaySymbol, downsampleForRender, normalizeSymbolInput } from "@/lib/chart-defaults";

const FRAMES: Timeframe[] = ["1D", "1W", "1M", "1Y", "5Y", "MAX"];
export const CHART_SYMBOLS = ["BTC-USD", "ETH-USD", "SOL-USD", "EURUSD=X", "SPY", "QQQ", "GLD", "SLV", "XLE", "XLK", "USO", "^FCHI"]; // quick picks only — full catalogue is in the Universe browser below

// Canvas colours mirroring the --up/--down/--info/--warn design tokens
// (lightweight-charts needs concrete colours, not CSS variables).
const PALETTE = {
  dark: { up: "#34d399", down: "#f87171", info: "#38bdf8", warn: "#fbbf24", text: "#cbd5e1", grid: "rgba(148,163,184,.12)" },
  light: { up: "#047857", down: "#b91c1c", info: "#0369a1", warn: "#b45309", text: "#334155", grid: "rgba(100,116,139,.15)" },
} as const;

function ema(values: number[], period: number): (number | null)[] {
  const k = 2 / (period + 1);
  let prev: number | null = null;
  return values.map((v, i) => {
    if (i < period - 1) return null;
    prev = prev === null ? values.slice(0, period).reduce((a, b) => a + b, 0) / period : v * k + prev * (1 - k);
    return prev;
  });
}

type ChartRefs = {
  chart: import("lightweight-charts").IChartApi;
  candles: import("lightweight-charts").ISeriesApi<"Candlestick">;
  volume: import("lightweight-charts").ISeriesApi<"Histogram">;
  ema50: import("lightweight-charts").ISeriesApi<"Line">;
  ema200: import("lightweight-charts").ISeriesApi<"Line">;
};

export function HeroChart({ symbol }: { symbol?: string } = {}) {
  const storeTicker = useUi((s) => s.ticker);
  // URL symbol wins on first paint (UX-04): no wrong-symbol flash.
  const ticker = symbol ?? storeTicker;
  const setTicker = useUi((s) => s.setTicker);
  const timeframe = useUi((s) => s.timeframe);
  const setTimeframe = useUi((s) => s.setTimeframe);
  const theme = useUi((s) => s.theme);
  const hostRef = useRef<HTMLDivElement>(null);
  const refsRef = useRef<ChartRefs | null>(null);
  const fitKeyRef = useRef<string>("");
  const [chartReady, setChartReady] = useState(0);
  const [ohlc, setOhlc] = useState<string>("");
  // The symbol field edits locally and commits on Enter/blur. Writing the
  // store per keystroke fought the /decide/[symbol] URL prop (the field
  // reverted to the URL symbol mid-word) and fired a history query for
  // every partial ticker.
  const [symbolInput, setSymbolInput] = useState(ticker);
  const [prevTicker, setPrevTicker] = useState(ticker);
  if (prevTicker !== ticker) {
    setPrevTicker(ticker);
    setSymbolInput(ticker);
    // A crosshair readout belongs to the old symbol/timeframe; never
    // show it under the new one.
    setOhlc("");
  }
  const [prevTimeframe, setPrevTimeframe] = useState(timeframe);
  if (prevTimeframe !== timeframe) {
    setPrevTimeframe(timeframe);
    setOhlc("");
  }
  const commitSymbol = () => {
    const next = normalizeSymbolInput(symbolInput);
    if (next && next !== ticker) setTicker(next);
    else setSymbolInput(ticker);
  };

  const { data, isLoading, error, refetch, isFetching } = useHistory(ticker, timeframe);
  const candles = useMemo(() => data?.candles ?? [], [data]);
  const renderCandles = useMemo(() => downsampleForRender(candles), [candles]);
  const risk = useMemo(() => windowRisk(candles), [candles]);
  const last = candles.length ? candles[candles.length - 1] : undefined;
  // Unknown change stays null (rendered "—"/omitted), never a false 0.0% "up".
  const change = candles.length >= 2 && last && candles[0].close !== 0
    ? ((last.close - candles[0].close) / candles[0].close) * 100 : null;
  const digits = last && last.close < 1 ? 4 : 2;
  const volumeChange = (() => {
    const vols = candles.map((c) => c.volume).filter((v): v is number => v !== null);
    if (vols.length < 10) return null;
    const recent = vols.slice(-5).reduce((a, b) => a + b, 0) / 5;
    const prior = vols.slice(-10, -5).reduce((a, b) => a + b, 0) / 5;
    return prior > 0 ? ((recent - prior) / prior) * 100 : null;
  })();

  // Create once.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let motion: MediaQueryList | null = null;
    let onMotionChange: (() => void) | null = null;
    (async () => {
      const { createChart, CandlestickSeries, HistogramSeries, LineSeries, ColorType, CrosshairMode } =
        await import("lightweight-charts");
      if (disposed || !hostRef.current) return;
      const chart = createChart(host, {
        autoSize: true,
        height: 380,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: PALETTE.dark.text,
          fontFamily: "inherit",
          attributionLogo: true,
        },
        grid: {
          vertLines: { color: PALETTE.dark.grid },
          horzLines: { color: PALETTE.dark.grid },
        },
        crosshair: { mode: CrosshairMode.Normal },
        // Inertial scrolling is motion the user did not ask for twice:
        // off under prefers-reduced-motion (mouse kinetic stays off,
        // as upstream defaults it).
        kineticScroll: {
          touch: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          mouse: false,
        },
        rightPriceScale: { borderVisible: false },
        timeScale: { borderVisible: false },
      });
      const candleSeries = chart.addSeries(CandlestickSeries, {});
      const volume = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" } });
      chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      const ema50 = chart.addSeries(LineSeries, { lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      const ema200 = chart.addSeries(LineSeries, { lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      chart.subscribeCrosshairMove((param) => {
        const d = param.seriesData.get(candleSeries) as
          | { open: number; high: number; low: number; close: number } | undefined;
        setOhlc(d
          ? `O ${d.open.toFixed(d.close < 1 ? 4 : 2)}  H ${d.high.toFixed(d.close < 1 ? 4 : 2)}  L ${d.low.toFixed(d.close < 1 ? 4 : 2)}  C ${d.close.toFixed(d.close < 1 ? 4 : 2)}  ${d.close >= d.open ? "↑ up" : "↓ down"}`
          : "");
      });
      refsRef.current = { chart, candles: candleSeries, volume, ema50, ema200 };
      motion = window.matchMedia("(prefers-reduced-motion: reduce)");
      onMotionChange = () =>
        chart.applyOptions({ kineticScroll: { touch: !motion?.matches, mouse: false } });
      if (typeof motion.addEventListener === "function") {
        motion.addEventListener("change", onMotionChange);
      }
      setChartReady((n) => n + 1);
    })().catch(() => {
      // Chart chunk failed to load (e.g. stale shell after a deploy):
      // leave the OHLC text readout in place instead of an unhandled
      // rejection taking the page down. The error boundary handles
      // page-level chunk failures with a guarded reload.
    });
    return () => {
      disposed = true;
      if (motion && onMotionChange && typeof motion.removeEventListener === "function") {
        motion.removeEventListener("change", onMotionChange);
      }
      refsRef.current?.chart.remove();
      refsRef.current = null;
    };
  }, []);

  // Theme / timeframe options without recreating the chart.
  useEffect(() => {
    const r = refsRef.current;
    if (!r) return;
    const p = PALETTE[theme];
    r.chart.applyOptions({
      layout: { textColor: p.text },
      grid: { vertLines: { color: p.grid }, horzLines: { color: p.grid } },
      timeScale: { timeVisible: timeframe === "1D" || timeframe === "1W" },
    });
    r.candles.applyOptions({
      upColor: p.up, downColor: p.down,
      borderUpColor: p.up, borderDownColor: p.down,
      wickUpColor: p.up, wickDownColor: p.down,
    });
    r.ema50.applyOptions({ color: p.info });
    r.ema200.applyOptions({ color: p.warn });
  }, [theme, timeframe, chartReady]);

  // Data updates in place; refit only when symbol/timeframe changes.
  useEffect(() => {
    const r = refsRef.current;
    if (!r || renderCandles.length < 2) return;
    const p = PALETTE[theme];
    type Ts = import("lightweight-charts").UTCTimestamp;
    r.candles.setData(renderCandles.map((c) => ({
      time: c.time as Ts, open: c.open, high: c.high, low: c.low, close: c.close,
    })));
    r.volume.setData(renderCandles.filter((c) => c.volume !== null).map((c) => ({
      time: c.time as Ts,
      value: c.volume as number,
      color: c.close >= c.open ? `${p.up}73` : `${p.down}73`,
    })));
    const closes = candles.map((c) => c.close);
    const stride = Math.max(1, Math.ceil(candles.length / Math.max(1, renderCandles.length)));
    const line = (period: number) => {
      const full = ema(closes, period);
      return renderCandles.flatMap((c, i) => {
        const v = full[Math.min(candles.length - 1, (i + 1) * stride - 1)];
        return v === null || v === undefined ? [] : [{ time: c.time as Ts, value: v }];
      });
    };
    r.ema50.setData(line(50));
    r.ema200.setData(line(200));
    const fitKey = `${ticker}|${timeframe}`;
    if (fitKeyRef.current !== fitKey) {
      fitKeyRef.current = fitKey;
      r.chart.timeScale().fitContent();
    }
  }, [candles, renderCandles, ticker, timeframe, theme, chartReady]);

  const [averages, setAverages] = useState({ 50: true, 200: true });
  useEffect(() => {
    const chart = refsRef.current;
    chart?.ema50.applyOptions({ visible: averages[50] });
    chart?.ema200.applyOptions({ visible: averages[200] });
  }, [averages, chartReady]);

  const stale = Boolean(error) && candles.length >= 2;
  const refreshing = isFetching && !isLoading;

  return (
    <Card id="chart" className="rounded-none border-0 shadow-none">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <CardTitle className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5 text-xl tracking-tight">
              <span>{displaySymbol(ticker)}</span>
              {last && <span className="tnum font-semibold">{formatPrice(ticker, last.close, digits)}</span>}
              {change != null && (
                <span
                  className={`tnum inline-flex items-center gap-1 self-center rounded-full border px-2 py-0.5 text-sm font-medium ${
                    change > 0 ? "border-up/40 bg-up/10 text-up" : change < 0 ? "border-down/40 bg-down/10 text-down" : "border-border bg-muted/50 text-muted-foreground"
                  }`}
                >
                  <span aria-hidden="true">{change > 0 ? "↑" : change < 0 ? "↓" : "→"}</span>
                  {fmtPct(change)} ({timeframe})
                </span>
              )}
              {stale && (
                <span className="self-center rounded-full border border-warn/50 bg-warn/10 px-2 py-0.5 text-xs font-medium text-warn">
                  Stale — last loaded data
                </span>
              )}
              {refreshing && (
                <span className="self-center text-xs font-normal text-muted-foreground" aria-live="polite">
                  Refreshing…
                </span>
              )}
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Yahoo Finance &middot; delayed {data?.coverage?.interval} bars {data?.currency && " / " + data.currency}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="chart-symbol">
                Symbol
              </label>
              <input id="chart-symbol" list="chart-symbol-list" value={symbolInput}
                onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
                onBlur={commitSymbol}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); commitSymbol(); }
                  if (e.key === "Escape") setSymbolInput(ticker);
                }}
                placeholder="Any symbol"
                className="tnum h-11 w-36 rounded-md border border-input bg-background px-2.5 text-base shadow-sm transition-shadow motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm" />
              <datalist id="chart-symbol-list">
                {CHART_SYMBOLS.map((s) => <option key={s} value={s} />)}
              </datalist>
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-muted-foreground" aria-hidden="true">
                Timeframe
              </span>
              <div className="flex overflow-hidden rounded-md border bg-background shadow-sm" role="group" aria-label="Timeframe">
                {FRAMES.map((f) => (
                  <Button key={f} size="sm" aria-pressed={timeframe === f}
                    variant={timeframe === f ? "default" : "ghost"}
                    onClick={() => setTimeframe(f)}
                    className="min-h-11 min-w-11 rounded-none transition-colors motion-reduce:transition-none first:rounded-l-md last:rounded-r-md">{f}</Button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between border-y">
            <p className="tnum flex min-h-9 flex-wrap items-center gap-x-3 font-mono text-xs">
              <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                {ohlc ? "Crosshair" : "Last bar"}
              </span>
              <span>
                {ohlc || (last ? `O ${last.open.toFixed(digits)}  H ${last.high.toFixed(digits)}  L ${last.low.toFixed(digits)}  C ${last.close.toFixed(digits)}` : "—")}
              </span>
            </p>
            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs leading-relaxed text-muted-foreground" aria-label="Chart legend">
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="inline-block h-2.5 w-1.5 rounded-[1px] bg-up" />
                <span aria-hidden="true" className="-ml-1 inline-block h-2.5 w-1.5 rounded-[1px] bg-down" />
                Candles ↑ green / ↓ red
              </li>
              {([50, 200] as const).map(period => (
                <li key={period}>
                  <button type="button" className="inline-flex min-h-11 items-center gap-1.5 aria-pressed:text-foreground hover:underline"
                    aria-pressed={averages[period]} onClick={() => setAverages(prev => ({ ...prev, [period]: !prev[period] }))}>
                    <span aria-hidden="true" className={"h-0.5 w-4 " + ( averages[period] ? period === 50 ? "bg-info" : "bg-warn" : "bg-muted-foreground")} />
                    EMA {period}
                  </button>
                </li>
              ))}
              <li><button type="button" className="min-h-11 underline underline-offset-4" onClick={() => refsRef.current?.chart.timeScale().fitContent()}>Fit chart</button></li>
            </ul>
        </div>
      </CardHeader>
      <CardContent>
        {error && (
          <div className="mb-2">
            <ErrorBanner
              message={`Chart unavailable: ${friendlyError(error, "price history could not be loaded for this symbol. Please try again.")}${candles.length >= 2 ? " The chart below is the last loaded data and may be stale." : ""}`}
              onRetry={() => refetch()} />
          </div>
        )}
        {!isLoading && !error && candles.length < 2 && (
          <EmptyState title={`No price history for ${displaySymbol(ticker)} on ${timeframe}`} className="mb-2">
            No OHLC data was returned, so nothing is drawn instead of guessing. Try another timeframe or symbol.
          </EmptyState>
        )}
        {/* The frame keeps one height in every state: the loading
            skeleton overlays it, and with no data to draw it collapses
            instead of leaving a blank 380px box under the empty or
            error message. The host stays mounted (hidden) so the
            chart instance survives; autoSize refits on return. */}
        <div
          className={
            !isLoading && candles.length < 2
              ? "hidden"
              : "relative h-[clamp(320px,47vh,640px)] w-full overflow-hidden"
          }
        >
          <div ref={hostRef} className="h-full w-full" />
          <div className="sr-only" role="img"
            aria-label={`${displaySymbol(ticker)} candlestick chart, ${timeframe}${last ? `, last ${formatPrice(ticker, last.close, digits)}` : ", no data"}${change != null ? `, ${change > 0 ? "up" : change < 0 ? "down" : "unchanged"} ${fmtPct(change)}` : ""}`} />
          {isLoading && (
            <LoadingState label={`Loading ${displaySymbol(ticker)} chart…`} className="absolute inset-0">
              <Skeleton className="h-full w-full rounded-none" />
            </LoadingState>
          )}
        </div>
        {risk && (
          <div className="border-b py-3">
            <p className="mb-2 text-xs text-muted-foreground">
              {timeframe} · All {candles.length.toLocaleString()} reported closes, including bars outside the zoomed view.
              {stale && " Data may be stale."}
            </p>
            <dl className="grid grid-cols-3 gap-2 text-xs text-muted-foreground">
              {([
                ["Max drawdown", risk.maxDrawdown],
                ["Worst close-to-close change", risk.worstChange],
                ["Last close vs peak", risk.underwater],
              ] as const).map(([label, value]) => (
                <div key={label} className="flex flex-col justify-between gap-1">
                  <dt>{label}</dt>
                  <dd className="tnum text-base font-semibold text-foreground">{value === 0 ? "0.00%" : fmtPct(value, 2)}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        <details className="mt-2 border-t text-sm">
          <summary className="min-h-11 cursor-pointer py-3">Price source and calculations</summary>
            <CardDescription className="mt-2 max-w-3xl text-xs leading-relaxed">
              Change is first-to-last close in this window{data?.currency ? `, prices in ${data.currency}` : ", currency not returned by the source"}.
              Bar = this timeframe&apos;s interval; EMAs are seeded in-window.
              {data?.coverage
                ? ` ${data.coverage.bars.toLocaleString()} bars · ${data.coverage.first_bar?.slice(0, 10) ?? "?"} → ${data.coverage.last_bar?.slice(0, 10) ?? "?"} · ${data.coverage.interval} · Yahoo Finance.`
                : data
                  ? ` ${candles.length} bars · Yahoo Finance, no key.`
                  : ""}
            </CardDescription>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          TradingView Lightweight Charts library; price history is Yahoo Finance, not
          TradingView data. MAX is daily history from the earliest date Yahoo returns for this symbol
          {data?.coverage ? ` (first bar ${data.coverage.first_bar?.slice(0, 10) ?? "unknown"}, ${data.coverage.gaps_dropped} gap bars dropped, adjusted close ${data.coverage.adjusted_close_available ? "available" : "not returned"})` : ""}
          . Polling refresh, delayed/cached — not a live stream.
          {volumeChange !== null ? ` Volume vs prior 5 bars: ${volumeChange >= 0 ? "↑" : "↓"} ${fmtPct(volumeChange)}.` : ""}
          {renderCandles.length < candles.length ? ` Chart draws ${renderCandles.length.toLocaleString()} aggregated points from all ${candles.length.toLocaleString()} bars; coverage and table keep every bar.` : ""}
          {data?.price_as_of ? ` Last bar ${new Date(data.price_as_of).toLocaleString()}.` : ""}
          {" "}Past performance is not a prediction.
        </p>
        </details>
        {candles.length > 0 && (
          <details className="mt-2 text-sm">
            <summary className="flex min-h-11 cursor-pointer items-center rounded font-medium transition-colors motion-reduce:transition-none hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Chart data as a table (last 10 bars)</summary>
            <div className="overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="region" aria-label="Chart data table">
              <table className="mt-2 w-full text-left text-sm">
                <caption className="sr-only">{ticker} OHLCV, last 10 bars{data?.currency ? `, ${data.currency}` : ""}</caption>
                <thead><tr className="border-b text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  <th scope="col" className="py-1 pr-2">Date</th><th scope="col" className="pr-2 text-right">Open</th>
                  <th scope="col" className="pr-2 text-right">High</th><th scope="col" className="pr-2 text-right">Low</th>
                  <th scope="col" className="pr-2 text-right">Close</th><th scope="col" className="text-right">Volume</th>
                </tr></thead>
                <tbody>
                  {candles.slice(-10).map((c) => (
                    <tr key={c.time} className="border-b transition-colors motion-reduce:transition-none last:border-0 hover:bg-muted/40">
                      <td className="tnum py-1.5 pr-2">{new Date(c.time * 1000).toISOString().slice(0, 10)}</td>
                      <td className="tnum pr-2 text-right">{c.open.toFixed(digits)}</td>
                      <td className="tnum pr-2 text-right">{c.high.toFixed(digits)}</td>
                      <td className="tnum pr-2 text-right">{c.low.toFixed(digits)}</td>
                      <td className="tnum pr-2 text-right">{c.close.toFixed(digits)}</td>
                      <td className="tnum text-right">{c.volume === null ? "—" : c.volume.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
