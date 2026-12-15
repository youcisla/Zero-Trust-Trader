"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useWatchlist } from "@/lib/watchlist";
import { useUi } from "@/lib/store";
import { api } from "@/lib/client";
import type { QuotesResponse } from "@/lib/quotes";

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
    <section aria-label="Watchlist" className="min-w-0 rounded-lg border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-1">
        <h2 className="font-semibold">Watchlist <span className="text-xs text-muted-foreground">{symbols.length}/10</span></h2>
        <Link href="/markets" className="inline-flex min-h-11 items-center gap-1 text-sm text-accent"><Plus size={16}/> Markets</Link>
      </div>
      <div className="flex items-center justify-between border-b px-3 text-xs">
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
      {symbols.length === 0 && <p className="p-4 text-sm">Add symbols from Markets to follow their prices here.</p>}
      <div className="flex overflow-x-auto lg:block">
        {symbols.map(symbol => {
          const quote = data?.quotes.find(q => q.symbol === symbol);
          const change = quote?.changePct;
          return <div key={symbol} className="flex min-w-[310px] items-center border-b">
            <button type="button" aria-pressed={symbol === ticker} onClick={() => select(symbol)}
              className="flex min-h-16 flex-1 items-center justify-between gap-2 border-l-2 border-transparent px-3 text-left hover:bg-secondary aria-pressed:border-accent aria-pressed:bg-accent/10">
              <span className="break-all font-mono text-sm font-semibold">{symbol}
                <span className="block whitespace-nowrap font-sans text-xs font-normal text-muted-foreground">{quote?.asOf ? quote.asOf.slice(5,16).replace("T", " ") : (isFetching ? "Checking" : "Unavailable")}</span>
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
      {symbols.length > 0 && <div className="px-4 pb-3 text-xs leading-5 text-muted-foreground">
        <button type="button" disabled={isFetching} onClick={() => refetch()} className="min-h-11 text-foreground underline underline-offset-4">
          {isError ? "Refresh failed · retry" : isFetching ? "Refreshing…" : "Refresh prices"}
        </button>
        {data && " · Checked " + new Date(data.asOf).toLocaleTimeString()}
        <p>{period === "1D" ? "Yahoo 5-minute bars (UTC). Change from the first close shown." : "Yahoo daily bars (UTC). Change from the previous close."} Checks every 30 seconds.</p>
      </div>}
    </section>
  );
}
