"use client";

import Link from "next/link";
import { ArrowUpRight, ChartNoAxesCombined, History, ListChecks, Play } from "lucide-react";
import { useUi } from "@/lib/store";
import { useHistory } from "@/lib/use-history";
import { findInstrument } from "@/lib/universe";
import { SymbolSearch } from "./SymbolSearch";

export function InstrumentDock() {
  const { ticker, timeframe, setTicker } = useUi();
  const { data, error, isLoading } = useHistory(ticker, timeframe, false);
  const bars = !error && !data?.candles_error && data?.ticker === ticker ? data.candles : [];
  const last = bars.at(-1);
  const low = bars.reduce((min, b) => Math.min(min, b.low), Infinity);
  const high = bars.reduce((max, b) => Math.max(max, b.high), -Infinity);
  const format = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: 6 });
  const symbol = encodeURIComponent(ticker);
  const steps = [
    { href: "/research?ticker=" + symbol, name: "Backtest", hint: "Compare three rules", icon: History },
    { href: "/decide/" + symbol, name: "Review " + ticker, hint: "Check risk and agent votes", icon: ListChecks },
    { href: "/practice?ticker=" + symbol, name: "Practice", hint: "Replay with virtual cash", icon: Play },
  ];
  return <aside aria-label="Instrument tools" className="min-w-0 space-y-4 rounded-lg border bg-card p-4">
    <div>
      <label htmlFor="active-symbol" className="mb-2 flex items-center gap-2 text-sm font-medium">
        <ChartNoAxesCombined size={17} aria-hidden="true" />Instrument
      </label>
      <SymbolSearch id="active-symbol" value={ticker} onSelect={setTicker} />
      <p className="mt-2 text-sm text-muted-foreground">{findInstrument(ticker)?.name ?? ticker}</p>
    </div>
    {last && Number.isFinite(low + high) ? <div className="space-y-2 text-xs">
      <div className="flex justify-between gap-2"><span>{timeframe} range</span><span>{data?.currency}</span></div>
      <div className="relative h-1 rounded bg-border-strong">
        {high > low && <span className="absolute -top-1 h-3 w-1 bg-accent" style={{left: (last.close-low)/(high-low)*100+"%"}} />}
      </div>
      <div className="flex justify-between font-mono"><span>{format(low)}</span><span>{format(high)}</span></div>
      <p className="text-muted-foreground">Last close {format(last.close)} · {bars.length.toLocaleString("en-US")} bars</p>
    </div> : <p className="text-sm text-muted-foreground">{isLoading ? "Loading range…" : "Price range unavailable"}</p>}
    <nav aria-label="Work with this instrument" className="divide-y border-y">
      {steps.map(({href,name,hint,icon: Icon}) => <Link key={href} href={href}
        className="group flex items-center gap-3 py-3 hover:text-accent">
        <Icon size={18} className="text-accent" aria-hidden="true"/>
        <div className="min-w-0 flex-1 text-sm font-semibold">{name}
          <span className="block text-xs font-normal text-muted-foreground">{hint}</span>
        </div><ArrowUpRight size={15} aria-hidden="true"/>
      </Link>)}
    </nav>
    <Link href="/markets" className="inline-flex min-h-11 items-center text-sm text-accent underline underline-offset-4">Explore all markets</Link>
  </aside>;
}
