"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useWatchlist } from "@/lib/watchlist";
import { useUi } from "@/lib/store";
import { api } from "@/lib/client";
import type { Quote, QuotesResponse } from "@/lib/quotes";

const healthLabel: Record<Quote["health"], string> = {
  delayed: "Delayed",
  older: "Older bar",
  gaps: "Incomplete bars",
  stale: "Over 7 days old",
  future: "Future timestamp",
  invalid: "Invalid price",
  insufficient: "Too few bars",
  unavailable: "No usable data",
};

function utc(value: string | null) {
  return value ? value.slice(0, 19).replace("T", " ") : "—";
}

function Trend({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const points = values.map((value, i) =>
    [i * 64 / (values.length - 1), span ? 25 - 22 * (value - low) / span : 14].join(",")
  ).join(" ");
  return <svg viewBox="0 0 64 28" className="w-14 text-accent" aria-hidden="true">
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>;
}

export function Watchlist() {
  const [period, setPeriod] = useState<"1D" | "1M">("1D");
  const { symbols, toggle } = useWatchlist();
  const ticker = useUi(s => s.ticker);
  const select = useUi(s => s.setTicker);
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ["quotes", period, symbols],
    queryFn: ({ signal }) => api<QuotesResponse>("/api/quotes?window=" + period + "&symbols=" + encodeURIComponent(symbols.join(",")), { signal }),
    enabled: symbols.length > 0,
    refetchInterval: 30_000,
    retry: false,
  });
  return (
    <section aria-label="Watchlist" className="min-w-0 overflow-hidden rounded-lg border bg-surface">
      <div className="flex flex-wrap items-center gap-x-4 px-3">
        <h2 className="font-semibold">Watchlist <span className="text-xs text-muted-foreground">{symbols.length}/10</span></h2>
        <Link href="/markets" className="inline-flex min-h-11 items-center gap-1 text-sm text-accent"><Plus size={16}/> Markets</Link>
      <div className="ml-auto flex items-center gap-2 text-xs">
        <span className="text-muted-foreground">Delayed prices</span>
        <div className="flex">
          {(["1D", "1M"] as const).map(value => (
            <button type="button" key={value} aria-pressed={period === value}
              onClick={() => setPeriod(value)}
              className="min-h-11 px-3 font-medium aria-pressed:border-b-2 aria-pressed:border-accent aria-pressed:text-accent">
              {value === "1D" ? "Intraday" : "Month"}
            </button>
          ))}
        </div>
      </div>
      </div>
      {symbols.length === 0 && <p className="p-4 text-sm">Add symbols from Markets to follow their prices here.</p>}
      <div className="flex snap-x overflow-x-auto border-y">
        {symbols.map(symbol => {
          const quote = data?.quotes.find(q => q.symbol === symbol);
          const change = quote?.changePct;
          return <div key={symbol} className="flex w-72 shrink-0 snap-start items-center border-r">
            <button type="button" aria-pressed={symbol === ticker} onClick={() => select(symbol)}
              className="flex min-h-16 flex-1 items-center justify-between gap-2 border-l-2 border-transparent px-3 text-left hover:bg-secondary aria-pressed:border-accent aria-pressed:bg-accent/10">
              <span className="break-all font-mono text-sm font-semibold">{symbol}
                <span className="block font-sans text-xs font-normal text-muted-foreground">
                  {isError ? "Refresh failed" : !quote ? (isFetching ? "Checking" : "Unavailable")
                    : quote.health === "delayed" ? utc(quote.asOf).slice(5, 16)
                    : <span className="text-warn">{healthLabel[quote.health]}</span>}
                </span>
              </span>
              {quote && <Trend values={quote.series}/>}
              <span className="tnum text-right text-sm">{quote?.price == null ? "—" : quote.price.toLocaleString(undefined, { maximumSignificantDigits: 7 })} <small>{quote?.currency}</small>
                <span className={"block text-xs " + (change == null || change === 0 ? "text-muted-foreground" : change > 0 ? "text-up" : "text-down")}>
                  {change == null ? "—" : (change > 0 ? "+" : "") + change.toFixed(2) + "%"}
                </span>
              </span>
            </button>
            <button type="button" className="grid size-11 place-items-center text-muted-foreground hover:text-foreground" aria-label={"Remove " + symbol} onClick={() => toggle(symbol)}><X size={15}/></button>
          </div>;
        })}
      </div>
      {symbols.length > 0 && <div className="flex flex-wrap items-center gap-x-2 px-3 text-xs leading-5 text-muted-foreground">
        <button type="button" disabled={isFetching} onClick={() => refetch()} className="min-h-11 text-foreground underline underline-offset-4">
          {isError ? "Refresh failed · retry" : isFetching ? "Refreshing…" : "Refresh prices"}
        </button>
        {data && " · Checked " + new Date(data.asOf).toLocaleTimeString()}
        <p className="ml-auto">{period === "1D" ? "Yahoo 5-minute bars (UTC). Change from the first close shown." : "Yahoo daily bars (UTC). Change from the previous close."} Checks every 30 seconds.</p>
        {data && <details className="mt-2 border-t">
          <summary className="min-h-11 cursor-pointer py-3 font-medium text-foreground">Price sources and timing</summary>
          <p>{data.source} · {data.interval} · UTC. Yahoo supplies the bar time. The server records when it receives the data. Lookup time includes retries and shared requests.</p>
          <p className="mt-1">Older bars are more than {period === "1D" ? "30 minutes" : "48 hours"} old. Markets may be closed. We hide prices after seven days and omit changes when bars are incomplete.</p>
          {isError && <p className="text-warn">Showing the last successful check.</p>}
          {data.quotes.map(q => <div key={q.symbol} className="mt-2 border-t pt-2">
            <div className="flex justify-between gap-2 font-medium text-foreground">
              <span>{q.symbol}</span><span>{healthLabel[q.health]}</span>
            </div>
            <dl className="tnum grid grid-cols-[auto_1fr] gap-x-2 [&_dd]:text-right">
              <dt>Latest bar</dt><dd>{utc(q.asOf)}</dd>
              <dt>Received</dt><dd>{utc(q.receivedAt)}</dd>
              <dt>Lookup</dt><dd>{q.lookupMs} ms</dd>
              <dt>Bars dropped</dt><dd>{q.gaps ?? "—"}</dd>
            </dl>
          </div>)}
        </details>}
      </div>}
    </section>
  );
}
