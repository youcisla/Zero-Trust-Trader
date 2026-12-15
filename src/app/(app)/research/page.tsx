"use client";

import { Suspense, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/states";
import { Button } from "@/components/ui/button";
import { normalizeSymbolInput } from "@/lib/chart-defaults";
import { api, type HistoryResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { validTicker } from "@/lib/utils";
import { walkForward } from "@/lib/walk-forward";

const date = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);
const pct = (value: number) => (value * 100).toFixed(2) + "%";
const points = (value: number) => (value * 100).toFixed(2) + " pp";

export default function ResearchPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading research" />}>
      <Research />
    </Suspense>
  );
}

function Research() {
  const selected = useUi((s) => s.ticker);
  const params = useSearchParams();
  const ticker = normalizeSymbolInput(params.get("ticker") ?? selected);
  const valid = validTicker(ticker);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["history", ticker, "MAX"],
    queryFn: () => api<HistoryResponse>("/api/history?timeframe=MAX&ticker=" + encodeURIComponent(ticker)),
    enabled: valid,
    staleTime: 600_000,
  });
  const result = useMemo(() =>
    data?.ticker === ticker && data.coverage?.interval === "1d" && !data.candles_error
      ? walkForward(data.candles) : null, [data, ticker]);

  return (
    <>
      <PageHeader title="Research lab"
        description="Does a 200-day trend rule beat holding the same asset after costs? Compare historical periods without tuning the rule."
        meta="Experimental · Paper trading · no real orders"
        actions={
          <form action="/research" className="flex items-end gap-2">
            <label className="text-sm">Symbol
              <input key={ticker} defaultValue={ticker} name="ticker" required maxLength={32}
                className="mt-1 block h-11 w-36 rounded-md border bg-background px-3 font-mono text-base uppercase" />
            </label>
            <Button className="min-h-11" type="submit">Replay</Button>
          </form>
        }
      />
      {!valid ? <ErrorBanner message="Enter a valid ticker, such as SPY." />
        : isLoading ? <LoadingState label={"Loading daily history for " + ticker} />
        : error ? <ErrorBanner message={"Daily history unavailable for " + ticker} onRetry={() => refetch()} />
        : !result ? (
          <EmptyState title={"Insufficient daily data for " + ticker}>
            Replay needs 453 ordered daily bars with valid opens and closes. Try a longer-listed symbol.
          </EmptyState>
        ) : (
          <section aria-labelledby="replay-title" className="space-y-5">
            <h2 id="replay-title" className="text-lg font-semibold">
              {ticker} · {result.folds.length} consecutive 126-session periods
            </h2>
            <dl className="grid grid-cols-2 gap-4 border-y py-4 sm:grid-cols-4">
              {[
                ["Median lead over hold", points(result.median)],
                ["Worst trend drawdown", pct(result.worstDrawdown)],
                ["Time invested", pct(result.exposure)],
                ["Trend entries", result.folds.reduce((n, f) => n + f.trend.entries, 0)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="tnum text-xl font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="text-sm leading-6">
              The difference ranged from {points(result.min)} to {points(result.max)} across periods.
              These are observed percentage points, not a confidence interval. Market regimes can persist across periods.
            </p>
            <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="Period comparison">
              <table className="tnum w-full whitespace-nowrap text-right text-sm [&_td]:p-3 [&_th]:p-3">
                <caption className="p-3 text-left text-muted-foreground">
                  Net price returns · 0.10% per side for both rules, 0.30% for the trend stress test
                </caption>
                <thead className="border-y bg-muted">
                  <tr>{["Period (UTC)", "Trend", "Hold", "Difference", "Trend drawdown", "Trend stress"].map((label) =>
                    <th scope="col" key={label} className="first:text-left">{label}</th>)}</tr>
                </thead>
                <tbody className="divide-y">
                  {result.folds.map((f) => (
                    <tr key={f.from} className="hover:bg-muted">
                      <th scope="row" className="text-left font-normal">{date(f.from)} – {date(f.to)}</th>
                      <td>{pct(f.trend.net)}</td><td>{pct(f.hold.net)}</td>
                      <td className={f.excess < 0 ? "text-down" : "text-foreground"}>{points(f.excess)}</td>
                      <td>{pct(f.trend.drawdown)}</td><td>{pct(f.stressed.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="max-w-3xl space-y-2 text-sm leading-6 text-muted-foreground">
              <h3 className="font-semibold text-foreground">How the replay works</h3>
              <p>At each open, invest fully if the previous close exceeded the mean of the last 200 closes. Otherwise stay in cash.
                Hold buys at the first open. Both sell at the final open and reset each period. Drawdown uses opens and fees within each period.</p>
              <p>Yahoo Finance · {data?.coverage?.gaps_dropped} skipped bars. The last ten complete periods at most use reported prices.
                Gaps and corporate actions can distort results. The assumed costs cover fees and slippage. Dividends, cash interest, taxes and FX are excluded.</p>
              <p>One selected symbol can introduce survivorship bias. This retrospective replay cannot establish an edge or change a decision.</p>
            </div>
          </section>
        )}
      <p className="text-sm text-muted-foreground">Not financial advice. You can lose money.</p>
    </>
  );
}
