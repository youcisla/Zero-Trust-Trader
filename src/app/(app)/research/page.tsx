"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/states";
import { SymbolSearch } from "@/components/SymbolSearch";
import { normalizeSymbolInput } from "@/lib/chart-defaults";
import { api, type HistoryResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { validTicker } from "@/lib/utils";
import { backtest, completedDailyBars, isoDay, rules, type Rule } from "@/lib/backtest";
import { rankedStrategies } from "@/lib/strategies";
import { walkForward } from "@/lib/walk-forward";

const pct = (v: number) => (v * 100).toFixed(2) + "%";
const field = "mt-1 block min-h-11 w-full min-w-0 rounded border bg-background px-2 text-sm text-foreground";
type Result = NonNullable<ReturnType<typeof backtest>>;

function Plot({ curve, dip, index }: { curve: Result["curve"]; dip?: boolean; index: number }) {
  const paths = useMemo(() => {
  const series = curve.map((p) => dip ? p.dip : p.equity);
  const hold = curve.map((p) => dip ? p.holdDip : p.benchmark);
  const low = Math.min(dip ? -0.01 : 1, ...series, ...hold);
  const high = Math.max(dip ? 0 : 1.01, ...series, ...hold);
  const path = (values: number[]) => values.map((v, i) =>
    (i ? "L" : "M") + (1000 * i / (values.length - 1)).toFixed(2) + "," + (150 * (high - v) / (high - low)).toFixed(2)
  ).join("");
  return { high, low, hold: path(hold), series: path(series) };
  }, [curve, dip]);
  const { high, low } = paths;
  const format = (v: number) => dip ? pct(v) : v.toFixed(2) + "×";
  const label = dip ? "Drawdown" : "Capital multiple";
  return (
    <figure>
      <figcaption className="mb-2 text-sm font-medium">{label}</figcaption>
      <div className="flex gap-2">
        <div className="tnum flex w-20 shrink-0 flex-col justify-between text-right text-xs text-muted-foreground">
          <span>{format(high)}</span><span>{format(low)}</span>
        </div>
        <svg role="img" aria-label={label + " by session, strategy solid and hold dashed"} viewBox="0 0 1000 150" preserveAspectRatio="none"
          className={"min-w-0 flex-1 border-y " + (dip ? "h-28" : "h-56")}>
          <path d={"M" + (index * 1000 / (curve.length - 1)) + " 0v150"} stroke="currentColor" opacity=".7" vectorEffect="non-scaling-stroke" />
          <path d="M0 75H1000" stroke="currentColor" opacity=".15" />
          <path d={paths.hold} fill="none" stroke="currentColor" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
          <path d={paths.series} fill="none" stroke="var(--up)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
    </figure>
  );
}

function Report({ result: r, currency, bps }: { result: Result; currency: string; bps: number }) {
  const [offset, setOffset] = useState(0);
  const index = Math.max(0, r.curve.length - 1 - offset);
  const point = r.curve[index];
  return (
    <section aria-label="Simulation results" className="space-y-4">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4 border-y py-4 sm:grid-cols-4 xl:grid-cols-7">
        {[
          ["Net return", pct(r.net)], ["Hold", pct(r.hold)], ["Max drawdown", pct(r.drawdown)],
          ["Hold drawdown", pct(r.holdDrawdown)], ["Time invested", pct(r.exposure)],
          ["Mean per trade", r.expectancy == null ? "No trades" : pct(r.expectancy)],
          ["Stress · " + (bps + 20) + " bps", pct(r.stressed)],
        ].map(([label, value]) => <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="tnum mt-1 text-lg font-semibold">{value}</dd>
        </div>)}
      </dl>
      <div className="flex flex-wrap gap-4 text-sm">
        <span className="font-semibold text-up">━ Strategy</span><span>┄ Hold</span>
        <span className="text-muted-foreground">{r.curve.length} daily opens · {r.trades.length} trades</span>
      </div>
      <div className="space-y-2 bg-muted/40 p-3">
        <label htmlFor="replay-cursor" className="tnum flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
          <strong>{isoDay(point.time)} UTC</strong>
          <span>Strategy {point.equity.toFixed(3)}× · {pct(point.dip)} drawdown</span>
          <span>Hold {point.benchmark.toFixed(3)}× · {pct(point.holdDip)} drawdown</span>
        </label>
        <input id="replay-cursor" type="range" min={0} max={r.curve.length - 1} value={index}
          aria-valuetext={isoDay(point.time)} className="block h-8 w-full accent-[var(--up)]"
          onChange={event => setOffset(r.curve.length - 1 - Number(event.target.value))} />
      </div>
      <Plot curve={r.curve} index={index} />
      <Plot curve={r.curve} index={index} dip />
      <div className="tnum flex justify-between pl-20 text-xs text-muted-foreground">
        <span>{isoDay(r.curve[0].time)}</span><span>{isoDay(r.curve[r.curve.length - 1].time)}</span>
      </div>
      <details className="border-y text-sm">
        <summary className="cursor-pointer py-3 font-medium">Simulated trades · {currency} · UTC</summary>
        {!r.trades.length ? <p className="pb-3">The rule stayed in cash.</p> :
          <div className="max-h-80 overflow-auto" role="region" aria-label="Trade history" tabIndex={0}>
            <table className="tnum w-full whitespace-nowrap text-right [&_td]:p-2 [&_th]:p-2">
              <thead className="sticky top-0 bg-background"><tr><th>Entry date</th><th>Open</th><th>Exit date</th><th>Open</th><th>Net return</th></tr></thead>
              <tbody className="divide-y">{r.trades.map((t) => <tr key={t.start}><td>{isoDay(t.start)}</td><td>{t.entry.toPrecision(6)}</td><td>{isoDay(t.end)}</td><td>{t.exit.toPrecision(6)}</td><td>{pct(t.net)}</td></tr>)}</tbody>
            </table>
          </div>}
      </details>
    </section>
  );
}

export default function ResearchPage() {
  return <Suspense fallback={<LoadingState label="Loading research" />}><Research /></Suspense>;
}

function Research() {
  const router = useRouter();
  const selected = useUi((s) => s.ticker);
  const params = useSearchParams();
  const ticker = normalizeSymbolInput(params.get("ticker") ?? selected);
  useEffect(() => {
    if (validTicker(ticker)) useUi.getState().setTicker(ticker);
  }, [ticker]);
  const [rule, setRule] = useState<Rule>("trend_200d");
  const [cost, setCost] = useState("10");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const bps = cost === "" ? NaN : Number(cost);
  const { data, isLoading, error, refetch, dataUpdatedAt } = useQuery({
    queryKey: ["history", ticker, "MAX"],
    queryFn: () => api<HistoryResponse>("/api/history?timeframe=MAX&ticker=" + encodeURIComponent(ticker)),
    enabled: validTicker(ticker),
    staleTime: 600_000,
  });
  const bars = useMemo(() => data?.ticker === ticker && data.coverage?.interval === "1d" && !data.candles_error
    ? completedDailyBars(data.candles, data.as_of) : null, [ticker, data]);
  const result = useMemo(() => bars && backtest(bars, rule, bps, from, to), [bars, rule, bps, from, to]);
  const comparison = useMemo(() => {
    if (!bars || bars.length < 202) return [];
    const earliest = isoDay(bars[200].time);
    const commonStart = from > earliest ? from : earliest;
    return (Object.keys(rules) as Rule[]).flatMap(id => {
      const run = backtest(bars, id, bps, commonStart, to);
      return run ? [{ id, first: isoDay(run.curve[0].time), net: run.net,
        excess: run.net - run.hold, drawdown: run.drawdown, trades: run.trades.length }] : [];
    });
  }, [bars, bps, from, to]);
  const folds = useMemo(() => bars && walkForward(bars), [bars]);
  return (
    <>
      <PageHeader title="Research lab" description="Backtest a daily rule against buying and holding the same symbol."
        meta="Experimental · Paper trading · no real orders"
        actions={<div className="flex flex-wrap gap-4"><Link className="py-3 text-sm text-accent" href={"/practice?ticker=" + encodeURIComponent(ticker)}>Practice {ticker}</Link><Link className="py-3 text-sm underline underline-offset-4" href="/evidence">Recorded agent votes and outcomes</Link></div>} />
      <div className="grid items-start gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="grid gap-3 border-b pb-4 sm:grid-cols-2 lg:grid-cols-1 lg:border-b-0 lg:border-r lg:pr-5 [&_label]:min-w-0 [&_label]:text-xs [&_label]:text-muted-foreground">
        <h2 className="col-span-full text-base font-semibold">Replay settings</h2>
        <div className="min-w-0">
          <label htmlFor="research-symbol" className="block pb-1">Symbol</label>
          <SymbolSearch id="research-symbol" value={ticker} onSelect={(s) => {
            useUi.getState().setTicker(s);
            router.replace("/research?ticker=" + encodeURIComponent(s), { scroll: false });
          }} />
        </div>
        <label>Strategy
          <select className={field} value={rule} onChange={(e) => setRule(e.target.value as Rule)}>
            {Object.entries(rules).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>From · UTC<input className={field} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To · UTC<input className={field} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <label>bps per side<input className={field} type="number" value={cost} min={0} max={500} onChange={(e) => setCost(e.target.value)} /></label>
        <div role="group" aria-label="History window" className="flex flex-wrap gap-1">
          {[1, 3, 5].map(years => (
            <button key={years} className="min-h-11 flex-1 border px-2 text-sm" disabled={!bars?.length} onClick={() => {
              if (!bars?.length) return;
              const start = new Date(bars[bars.length - 1].time * 1000);
              start.setUTCFullYear(start.getUTCFullYear() - years);
              setFrom(start.toISOString().slice(0, 10));
              setTo("");
            }}>{years}Y</button>
          ))}
          <button className="min-h-11 flex-1 border px-2 text-sm aria-pressed:border-accent" aria-pressed={!from && !to}
            onClick={() => { setFrom(""); setTo(""); }}>All</button>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">Signals use prior closes. Trades fill at the next open. Costs apply on entry and exit.</p>
      </aside>
      <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="text-muted-foreground">{ticker} · Yahoo Finance daily · {data?.currency ?? "currency unavailable"}
          {bars?.length ? " · " + bars.length.toLocaleString() + " bars from " + isoDay(bars[0].time) + " · Last eligible observation " + isoDay(bars[bars.length - 1].time) + " UTC · Refreshed " + new Date(dataUpdatedAt).toLocaleString() : ""}
        </p>

      </div>
      {!validTicker(ticker) ? <ErrorBanner message="Choose a valid symbol." />
        : isLoading ? <LoadingState label={"Loading daily history for " + ticker} />
        : error ? <ErrorBanner message={"Daily history unavailable for " + ticker} onRetry={() => refetch()} />
        : !Number.isInteger(bps) || bps < 0 || bps > 500 ? <ErrorBanner message="Enter a whole cost between 0 and 500 basis points." />
        : from && to && from >= to ? <ErrorBanner message="Choose an end date after the start date." />
        : !result ? <EmptyState title="No replay available">
          Use a wider date range or another symbol. This rule needs {rule === "channel" ? 21 : 200} earlier closes and two ordered daily opens. Invalid or duplicate bars block the replay.
        </EmptyState> : (
          <Report result={result} currency={data?.currency ?? "unknown currency"} bps={bps} />
        )}
      </div>
      </div>
      {result && !error && comparison.length === 3 && (
        <section className="space-y-2 border-t pt-4 text-sm">
          <h2 className="text-lg font-semibold">Compare rules</h2>
          <p className="text-muted-foreground">All three start on {comparison[0].first} after a shared 200-session warm-up. Select a rule to inspect that window.</p>
          <div className="overflow-auto" role="region" aria-label="Strategy comparison" tabIndex={0}>
            <table className="tnum w-full whitespace-nowrap text-right [&_td]:px-2 [&_th]:px-2">
              <thead><tr><th className="text-left">Rule</th><th>Net</th><th>Net minus hold</th><th>Max drawdown</th><th>Trades</th></tr></thead>
              <tbody>{comparison.map(row => <tr key={row.id} className={rule === row.id ? "border-t bg-muted" : "border-t"}>
                <td className="text-left"><button className="min-h-11 text-accent underline underline-offset-4"
                  onClick={() => { setRule(row.id); setFrom(row.first); document.getElementById("replay-cursor")?.focus(); }}>{rules[row.id]}</button></td>
                <td>{pct(row.net)}</td><td>{(row.excess * 100).toFixed(2)} pp</td>
                <td>{pct(row.drawdown)}</td><td>{row.trades}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </section>
      )}
      <p className="text-sm text-muted-foreground">Single-symbol price simulation. Selection bias, missing sessions and corporate actions can distort returns. No dividends, taxes, FX or cash interest. Not financial advice. You can lose money.</p>
      <details className="border-y text-sm leading-6">
        <summary className="cursor-pointer py-3 font-medium">Execution assumptions and strategy coverage</summary>
        <div className="max-w-3xl space-y-3 pb-4">
          <p>Daily bars become eligible 24 hours after their opening timestamp. Both portfolios start with one unit of capital after warm-up. The rule invests fully or holds cash. Decisions use the prior close and fill at the next reported open. Each purchase and sale deducts the selected fee and slippage assumption. Both liquidate at the last open. Stress adds 20 basis points per side. Drawdown uses opens and fees, excluding intraday lows.</p>
          <p>Trend holds above the 200-close simple average. Crossover holds while the 50-close average exceeds the 200-close average. Channel enters above the preceding 20 closes and exits below the preceding 10. Each replay starts flat. {data?.coverage?.gaps_dropped ?? "Unknown number of"} bars dropped by the source adapter.</p>
          <p>Only the 200-session trend filter has a catalog implementation here. Crossover and channel are independent research rules. The following catalog entries have no executable implementation in this simulator.</p>
          <ul className="list-disc pl-5">{rankedStrategies().filter((s) => s.id !== "trend_200d").map((s) => <li key={s.id}>{s.name}</li>)}</ul>
        </div>
      </details>
      {folds && !error && (
        <details className="border-b text-sm">
          <summary className="cursor-pointer py-3 font-medium">Independent reference · Fixed 200-session trend across {folds.folds.length} periods</summary>
          <p className="mb-3">Separate from the controls above. Latest full-history blocks of 126 sessions, reset to cash each time at 10 bps per side. Trend minus hold ranged from {(folds.min * 100).toFixed(2)} to {(folds.max * 100).toFixed(2)} percentage points. This range describes past observations only.</p>
          <div className="overflow-auto"><table className="tnum w-full whitespace-nowrap text-right [&_td]:p-2">
            <thead><tr><th>End date</th><th>Trend</th><th>Hold</th><th>Drawdown</th><th>Trend · 30 bps</th></tr></thead>
            <tbody>{folds.folds.map((f) => <tr key={f.to}><td>{isoDay(f.to)}</td><td>{pct(f.trend.net)}</td><td>{pct(f.hold.net)}</td><td>{pct(f.trend.drawdown)}</td><td>{pct(f.stressed.net)}</td></tr>)}</tbody>
          </table></div>
        </details>
      )}
    </>
  );
}
