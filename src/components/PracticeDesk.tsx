"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { completedDailyBars } from "@/lib/backtest";
import { normalizeSymbolInput } from "@/lib/chart-defaults";
import { validTicker } from "@/lib/utils";
import { useUi } from "@/lib/store";
import { useMutation, useQuery } from "@tanstack/react-query";
import { SymbolSearch } from "@/components/SymbolSearch";
import { Button } from "@/components/ui/button";
import { api, type HistoryResponse } from "@/lib/client";
import { advance, openingCash, queueOrder, startSimulation, usableHistory, type Bar } from "@/lib/simulation";

const utc = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);

function DemoReference({ select }: { select: (ticker: string) => void }) {
  const demo = useMutation({
    mutationFn: async () => {
      const result = await api<{
        account: string; mode: string; stale: boolean; fetched_at: string;
        summary: { positions: { symbol?: string | null }[]; pendingOrders: number };
      }>("/api/connect?action=portfolio&account=demo");
      if (result.account !== "demo" || result.mode !== "demo-read-only" || result.stale !== false
        || !Array.isArray(result.summary?.positions) || !Number.isFinite(Date.parse(result.fetched_at))) {
        throw new Error("Unverified Demo snapshot");
      }
      const symbols = new Set(result.summary.positions.flatMap(position =>
        typeof position?.symbol === "string" && validTicker(position.symbol) ? [normalizeSymbolInput(position.symbol)] : []));
      return { symbols: [...symbols], positions: result.summary.positions.length, pending: result.summary.pendingOrders, time: result.fetched_at };
    },
    retry: false,
  });
  return (
    <aside className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-emerald-500 bg-muted/50 px-4 py-3 text-sm">
      <div>
        <h2 className="font-medium">Demo account · optional</h2>
        <p className="text-muted-foreground">Read-only eToro snapshot. Holdings and cash stay separate from practice.</p>
        <p role="status">{demo.isError ? "No verified Demo snapshot. Connect eToro or retry." :
          demo.data && `${demo.data.positions} open positions · ${demo.data.pending ?? "—"} pending orders · fetched ${new Date(demo.data.time).toLocaleString()}`}</p>
      </div>
      <Button variant="outline" disabled={demo.isPending} onClick={() => demo.mutate()}>
        {demo.isPending ? "Reading Demo…" : "Read Demo snapshot"}
      </Button>
      {demo.data && demo.data.symbols.length > 0 && (
        <div className="flex w-full flex-wrap gap-2 border-t pt-3">
          <p className="w-full text-xs text-muted-foreground">Load public history for a Demo symbol. Changing symbols resets this replay.</p>
          {demo.data.symbols.map(symbol => (
            <Button key={symbol} variant="outline" onClick={() => select(symbol)}>Replay {symbol}</Button>
          ))}
        </div>
      )}
    </aside>
  );
}

export function PracticeDesk() {
  const router = useRouter();
  const params = useSearchParams();
  const ticker = useUi(s => s.ticker);
  const setTicker = useUi(s => s.setTicker);
  const symbol = normalizeSymbolInput(params.get("ticker") ?? ticker);
  const valid = validTicker(symbol);
  useEffect(() => {
    if (valid && ticker !== symbol) setTicker(symbol);
  }, [valid, symbol, ticker, setTicker]);
  function select(next: string) {
    const query = new URLSearchParams(params);
    query.set("ticker", normalizeSymbolInput(next));
    router.replace(`/practice?${query}`, { scroll: false });
  }
  const history = useQuery({
    enabled: valid,
    queryKey: ["practice-replay", symbol],
    queryFn: ({ signal }) => api<HistoryResponse>(`/api/history?ticker=${encodeURIComponent(symbol)}&timeframe=1Y`, { signal }),
    staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false,
  });
  const data = history.data;
  const bars = useMemo(() => data?.coverage?.interval === "1d" && Array.isArray(data.candles)
    ? completedDailyBars(data.candles, data.as_of) : null, [data]);
  return (
    <div className="min-w-0 space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Practice replay</h1>
          <p className="mt-1 text-sm text-muted-foreground">Paper trading · no real orders</p>
        </div>
        <div className="w-full max-w-sm">
          <SymbolSearch key={symbol} value={symbol} onSelect={select} />
          <p className="mt-1 text-xs text-muted-foreground">Changing symbols or leaving resets this local session.</p>
        </div>
      </header>
      {!valid ? <p role="alert">Invalid ticker. Choose another symbol.</p> :
        history.isPending ? <p role="status">Fetching daily bars for {symbol}…</p> :
        !data || history.isError || data.ticker !== symbol || data.candles_error ||
        !data.currency || !/^[A-Z]{3}$/.test(data.currency) || !bars || !usableHistory(bars) ?
          <div role="alert" className="space-y-3 border-y py-6">
            <p>Cannot replay {symbol}. Choose another symbol or retry. Replay requires ordered daily bars and a supported quote currency.</p>
            <Button disabled={history.isFetching} onClick={() => history.refetch()}>Retry history</Button>
          </div> :
          <Replay key={symbol} bars={bars} symbol={symbol} currency={data.currency} fetched={data.as_of} />}
      <DemoReference select={select} />
      <p className="text-sm text-muted-foreground">Not financial advice. You can lose money.</p>
    </div>
  );
}

function Replay({ bars, symbol, currency, fetched }: { bars: Bar[]; symbol: string; currency: string; fetched: string }) {
  const [book, setBook] = useState(startSimulation);
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState(1200);
  const [size, setSize] = useState("1");
  const quantity = Number(size);
  const ended = book.index === bars.length - 1;
  const current = bars[book.index];
  const value = Math.round(book.units * current.close * 100);
  const equity = book.cash + value;
  const price = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: 7 });
  const money = (cents: number) => (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const closes = bars.slice(0, book.index + 1).map(bar => bar.close);
  const low = Math.min(...closes);
  const high = Math.max(...closes);
  const disabled = ended || !!book.pending || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000;
  useEffect(() => {
    if (!playing || ended) return;
    const timer = window.setTimeout(() => setBook(previous => advance(previous, bars)), speed);
    return () => window.clearTimeout(timer);
  }, [playing, ended, book.index, bars, speed]);

  return (
    <section aria-label="Local replay" className="min-w-0 divide-y border-y">
      <div className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div>
          <h2 className="font-mono text-lg font-semibold">{symbol} · {price(current.close)} {currency}</h2>
          <p className="text-sm text-muted-foreground">{utc(current.time)} UTC · Bar {book.index + 1} of {bars.length} {ended && "· Finished"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={ended} onClick={() => play(!playing)}>{playing && !ended ? "Pause" : "Play"}</Button>
          <Button variant="outline" disabled={ended || playing} onClick={() => setBook(previous => advance(previous, bars))}>Step one bar</Button>
          <select aria-label="Replay speed" className="rounded-md border bg-background px-2 text-sm" value={speed}
            onChange={event => setSpeed(Number(event.target.value))}>
            <option value="2400">0.5×</option>
            <option value="1200">1×</option>
            <option value="600">2×</option>
            <option value="300">4×</option>
          </select>
          <Button variant="ghost" onClick={() => { play(false); setBook(startSimulation()); }}>Restart</Button>
        </div>
      </div>
      <progress aria-label="Replay progress" max={bars.length} value={book.index + 1} className="block h-1 w-full accent-emerald-500" />
      <dl className="grid grid-cols-2 gap-3 bg-muted/40 p-3 sm:grid-cols-3 xl:grid-cols-6">
        {[["Cash", book.cash], ["Position × " + book.units, value], ["Equity", equity], ["Net P&L", equity - openingCash],
          ["Fees", book.fees], ["Slippage + rounding", book.slippageCost]].map(([label, amount]) => (
          <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 break-all font-mono text-lg">{money(Number(amount))}</dd></div>
        ))}
      </dl>
      <div className="grid min-w-0 gap-4 py-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <figure className="min-w-0 bg-zinc-950 p-4 text-zinc-100">
          <figcaption className="flex flex-wrap justify-between gap-2 text-sm">
            <span>Daily closes · {currency}</span><span className="font-mono">{price(low)} – {price(high)}</span>
          </figcaption>
          {book.index === 0 ? <div className="flex h-48 flex-col justify-center gap-3">
            <p className="text-sm text-zinc-300">First session · {utc(current.time)} UTC</p>
            <dl className="grid grid-cols-2 gap-2 border-y border-zinc-700 py-4 font-mono">
              <div><dt className="text-xs text-zinc-400">Open</dt><dd className="break-all text-xl">{price(current.open)}</dd></div>
              <div><dt className="text-xs text-zinc-400">Close</dt><dd className="break-all text-xl">{price(current.close)}</dd></div>
            </dl>
            <p className="text-sm text-zinc-300">Step or play to reveal the next close.</p>
          </div> :
            <svg role="img" aria-label={`Daily closes from ${closes[0]} to ${current.close}`} className="my-2 h-44 w-full border-y border-zinc-800 text-emerald-400"
              viewBox="0 0 600 200" preserveAspectRatio="none">
              <polyline fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"
                points={closes.map((c, i) => `${600*i/book.index},${low === high ? 100 : 195-190*(c-low)/(high-low)}`).join(" ")} />
            </svg>}
          <div className="flex justify-between font-mono text-xs text-zinc-400"><span>{utc(bars[0].time)}</span><span>{utc(current.time)}</span></div>
        </figure>
        <div className="min-w-0 space-y-3 lg:border-l lg:pl-4">
          <h3 className="font-semibold">Practice ticket</h3>
          <label className="block text-sm font-medium" htmlFor="practice-size">Whole units · {currency}</label>
          <input id="practice-size" type="number" value={size} min={1} max={10000} step={1} disabled={ended || !!book.pending}
            className="h-11 w-full rounded-md border bg-background px-3 font-mono" onChange={event => setSize(event.target.value)} />
          <div className="flex flex-wrap gap-1">
            {[1, 5, 10].map(n => <Button key={n} size="sm" variant="outline" disabled={ended || !!book.pending}
              onClick={() => setSize(String(n))}>{n}</Button>)}
            <Button size="sm" variant="ghost" disabled={ended || !!book.pending || !book.units}
              onClick={() => setSize(String(Math.min(book.units, 10000)))}>Held units</Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(["Buy", "Sell"] as const).map(side => (
              <Button key={side} variant={side === "Buy" ? "default" : "outline"}
                disabled={disabled || (side === "Sell" && quantity > book.units)}
                onClick={() => setBook(previous => queueOrder(previous, bars, { side, quantity }))}>{side}</Button>
            ))}
          </div>
          <p role="status" className="text-sm text-muted-foreground">{ended ? "Replay finished. Open units remain marked at the final close." :
            book.pending ? `${book.pending.side} × ${book.pending.quantity} queued. Advance to fill.` :
            disabled ? "Enter 1 to 10,000 whole units." : "Next available open · 0.05% adverse slippage + 1.00 fee per fill. Sell up to your position."}</p>
        </div>
      </div>
      <div className="space-y-2 py-4">
        <h3 className="text-sm font-semibold">Event monitor · UTC · {currency}</h3>
        <ol aria-live="polite" tabIndex={0} aria-label="Practice events" className="max-h-44 overflow-auto font-mono text-xs">
          {book.events.map((event, i) => <li className="border-b py-2" key={book.events.length-i}>{utc(event.time)} · {event.message}</li>)}
          <li className="py-2">{utc(bars[0].time)} · Started with {money(openingCash)} {currency} practice cash</li>
        </ol>
      </div>
      <p className="py-3 text-xs text-muted-foreground">Yahoo Finance · 1Y daily history · delayed and cached · snapshot fetched {new Date(fetched).toLocaleString()} · 1 bar every {speed / 1000} seconds</p>
      <details className="py-3 text-sm">
        <summary className="cursor-pointer">Fill assumptions and limitations</summary>
        <p className="mt-2 max-w-prose leading-6 text-muted-foreground">Each synthetic unit tracks one quoted price. Cash rounds against you to two decimals. The replay rejects unaffordable purchases and sales that cannot cover fees. Net P&amp;L includes cash and open units at the current close, before exit costs. This exercise ignores contract multipliers, dividends, taxes, liquidity, partial fills and missing sessions. Replaying a known path cannot validate a strategy.</p>
      </details>
    </section>
  );
}
