"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useWatchlist } from "@/lib/watchlist";
import { useQuery } from "@tanstack/react-query";
import { Star, ChartLine, ArrowDownRight, ArrowUpRight, Search, TriangleAlert, X } from "lucide-react";
import { api, type HistoryResponse } from "@/lib/client";
import type { ScanRow } from "@/lib/types";
import { useUi } from "@/lib/store";
import { fmtPct } from "@/lib/utils";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { friendlyError } from "./format";
import { searchUniverse } from "@/lib/universe";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";
import { Skeleton } from "./ui/skeleton";

const TABS = [
  ["all", "All"], ["forex", "Forex"], ["crypto", "Crypto"],
  ["companies", "Companies / shares"], ["etfs", "ETFs"], ["indices", "Indices"],
  ["commodities", "Commodities"], ["bonds", "Bonds / rates"],
] as const;

const PAGE_SIZE = 25;

type UniverseResponse = {
  total: number; page: number; pages: number; scanned: number; available: number;
  universe_total: number; counts: Record<string, number>;
  items: (ScanRow & { currency: string | null; price_as_of: string | null; momentum_excluded: boolean })[];
  as_of: string; source: string; note: string;
};

function categoryLabel(id: string | undefined): string {
  if (!id) return "—";
  return TABS.find(([tabId]) => tabId === id)?.[1] ?? id;
}

/** Signed return: sign + arrow carry the meaning, colour only reinforces it. */
function SignedPct({ value, arrow = false }: { value: number | null | undefined; arrow?: boolean }) {
  if (value === null || value === undefined) return <span className="text-muted-foreground">—</span>;
  // Exactly zero is unchanged, not "up".
  const up = value > 0;
  return (
    <span className={value === 0 ? "text-muted-foreground" : up ? "text-up" : "text-down"}>
      {arrow && value !== 0 && (
        <>
          {up
            ? <ArrowUpRight className="mr-0.5 inline size-4 align-[-2px]" aria-hidden="true" />
            : <ArrowDownRight className="mr-0.5 inline size-4 align-[-2px]" aria-hidden="true" />}
          <span className="sr-only">{up ? "up " : "down "}</span>
        </>
      )}
      {fmtPct(value)}
    </span>
  );
}

function MarketPreview({ ticker }: { ticker: string }) {
  const { data, error, refetch } = useQuery({
    queryKey: ["history", ticker, "1Y"],
    queryFn: () => api<HistoryResponse>(`/api/history?ticker=${encodeURIComponent(ticker)}&timeframe=1Y`),
    staleTime: 60_000,
  });
  const bars = data?.candles ?? [];
  const closes = bars.map(bar => bar.close);
  const low = Math.min(...closes);
  const high = Math.max(...closes);
  const date = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);
  return (
    <div className="sticky left-2 w-[min(70vw,42rem)] space-y-2 py-3 text-xs">
      <strong>{ticker} · 1Y · Delayed closes ({data?.currency ?? "—"})</strong>
      {error ? <ErrorBanner message="Price history unavailable." onRetry={() => refetch()} /> :
        !data ? <LoadingState label="Fetching price history"><Skeleton className="h-28 w-full" /></LoadingState> :
        bars.length < 2 ? <p>Too few closes to chart.</p> : (
          <>
            <svg viewBox="0 0 600 100" preserveAspectRatio="none" className="h-28 w-full border-y" role="img"
              aria-label={`Closes by trading bar from ${closes[0]} to ${closes.at(-1)}`}>
              <polyline stroke="currentColor" fill="none" strokeWidth="1.5" vectorEffect="non-scaling-stroke"
                points={closes.map((c, i) => `${600*i/(bars.length-1)},${high === low ? 50 : 96-92*(c-low)/(high-low)}`).join(" ")} />
            </svg>
            <p className="tnum flex flex-wrap justify-between gap-2">
              <span>{date(bars[0].time)} to {date(bars[bars.length-1].time)}</span>
              <span>{bars.length} bars · Low {low} · High {high}</span>
            </p>
          </>
        )}
    </div>
  );
}

export function UniverseBrowser() {
  const { symbols, toggle } = useWatchlist();
  const [preview, setPreview] = useState<string | null>(null);
  const setTicker = useUi((s) => s.setTicker);
  const ticker = useUi((s) => s.ticker);
  const [q, setQ] = useState("");
  const [input, setInput] = useState("");
  const wanted = useSearchParams().get("category");
  const category = wanted && TABS.some(([id]) => id === wanted) ? wanted : "all";
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("catalogue");
  const [filter, setFilter] = useState("All rows");
  const inputRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  function setCategory(id: string) {
    const url = new URL(window.location.href);
    if (id === "all") url.searchParams.delete("category");
    else url.searchParams.set("category", id);
    window.history.replaceState(null, "", url);
  }

  // "/" jumps to search from anywhere on the page, unless the user is
  // already typing somewhere. Escape in the field clears the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["universe", q, category, page],
    queryFn: () => api<UniverseResponse>(
      `/api/universe?q=${encodeURIComponent(q)}&category=${category}&page=${page}&pageSize=${PAGE_SIZE}&withPrices=1`),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const pick = (symbol: string) => setPreview(current => current === symbol ? null : symbol);

  const clearSearch = () => {
    setQ("");
    setInput("");
    setPage(1);
    inputRef.current?.focus();
  };

  // Category buttons are toggle buttons, not tabs (there is one shared
  // results region, no tab panels). Every category is its own Tab stop,
  // so keyboard users can reach each one by tabbing; arrow keys also
  // move focus between them, and Enter or Space chooses, as buttons do.
  const onTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    const last = TABS.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = index === last ? 0 : index + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = index === 0 ? last : index - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next === null) return;
    e.preventDefault();
    tabRefs.current[next]?.focus();
  };

  const rangeStart = data && data.items.length > 0 ? (data.page - 1) * PAGE_SIZE + 1 : 0;
  const rangeEnd = data ? rangeStart + data.items.length - 1 : 0;
  const rows = data?.items ?? [];
  const groups = new Map([
    ["All rows", rows],
    ["Up 1m", rows.filter(r => r.available && (r.ret1mPct ?? 0) > 0)],
    ["Down 1m", rows.filter(r => r.available && (r.ret1mPct ?? 0) < 0)],
    ["Above 200d", rows.filter(r => r.available && r.above200d)],
    ["Missing price", rows.filter(r => !r.available)],
  ]);
  const visible = [...(groups.get(filter) ?? rows)];
  const metric = (r: UniverseResponse["items"][number]) =>
    sort === "price" ? r.price : sort === "month" ? r.ret1mPct :
      r.momentum_excluded ? null : r.momentumPct;
  if (sort !== "catalogue") {
    visible.sort((a, b) => (metric(b) ?? -Infinity) - (metric(a) ?? -Infinity));
  }

  return (
    <section id="universe" className="grid min-w-0 gap-3 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-5">
      <aside className="min-w-0 lg:border-r lg:pr-4">
        <h2 className="mb-2 text-sm font-semibold">Asset class</h2>
        <div className="flex gap-1 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible" role="group" aria-label="Market category">
          {TABS.map(([id, label], index) => (
            <Button
              key={id}
              ref={(el) => { tabRefs.current[index] = el; }}
              size="sm"
              className="min-h-11 justify-between rounded-sm px-3 text-[13px] transition-[background-color,color,box-shadow] motion-reduce:transition-none"
              aria-pressed={category === id}
              variant={category === id ? "default" : "ghost"}
              onClick={() => { setCategory(id); setFilter("All rows"); setPage(1); }}
              onKeyDown={(e) => onTabKeyDown(e, index)}
            >
              {label}
              {data?.counts[id] != null && (
                <span className="tnum opacity-70">{data.counts[id].toLocaleString()}</span>
              )}
            </Button>
          ))}
        </div>


        <div className="flex items-center justify-between border-t py-2 text-sm">
          <h3 className="font-medium">Watchlist</h3>
          <span className="tnum text-xs text-muted-foreground">{symbols.length}/10</span>
        </div>
        <div className="flex gap-1 overflow-x-auto lg:flex-col">
          {symbols.map(symbol => (
            <Link key={symbol} className="flex min-h-10 items-center justify-between gap-2 rounded-sm bg-muted px-3 font-mono text-xs hover:bg-secondary"
              href={"/decide/"+encodeURIComponent(symbol)}>
              {symbol}<ArrowUpRight aria-hidden="true" className="size-3 text-muted-foreground" />
            </Link>
          ))}
          {!symbols.length && <p className="text-xs text-muted-foreground">Star a symbol to save it here.</p>}
        </div>
      </aside>
      <div className="min-w-0 space-y-3">
      {data && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 border-l-2 border-emerald-500 bg-zinc-950 px-3 py-2 text-xs leading-relaxed text-zinc-300">
          <span><span className="tnum font-medium text-zinc-50">{data.universe_total.toLocaleString()}</span> symbols catalogued</span>
          <span>Delayed Yahoo closes. Checked every minute, cached for up to 5 minutes.</span>
          <span className={data.available < data.scanned ? "text-warn" : ""}>Prices available for <span className="tnum">{data.available} of {data.scanned}</span> on this page</span>
          <span>Fetched <time dateTime={data.as_of}>{new Date(data.as_of).toLocaleString()}</time></span>
          <span aria-live="polite">{isFetching && !isLoading ? "Refreshing…" : ""}</span>
        </p>
      )}
      <div className="space-y-2">
        <form
          className="flex flex-wrap items-end gap-2"
          role="search"
          onSubmit={(e) => { e.preventDefault(); setQ(input.trim()); setFilter("All rows"); setPage(1); }}
        >
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="universe-q" className="mb-1 block text-xs font-medium">
              Search symbols
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                id="universe-q" list="catalogue-matches"
                ref={inputRef}
                type="search"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Apple, EUR/USD, Bitcoin, CAC, gold…"
                autoComplete="off"
                enterKeyHint="search"
                aria-describedby="universe-q-hint"
                className="h-11 w-full min-w-0 rounded-md border border-input bg-transparent pl-9 pr-12 text-base shadow-sm transition-shadow motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm [&::-webkit-search-cancel-button]:hidden"
                onKeyDown={(e) => { if (e.key === "Tab" && !e.shiftKey && input.trim()) { const hit = searchUniverse(input, category)[0]; if (hit) { setInput(hit.symbol); setQ(hit.symbol); setPage(1); } } if (e.key === "Escape" && (input || q)) { e.preventDefault(); clearSearch(); } }}
              />
              <datalist id="catalogue-matches">{input.trim() && searchUniverse(input, category).slice(0,6).map(i => <option key={i.symbol} value={i.symbol}>{i.name}</option>)}</datalist>
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-input bg-muted/60 px-1.5 py-0.5 font-sans text-[11px] leading-none text-muted-foreground shadow-sm sm:block"
              >
                /
              </kbd>
            </div>
          </div>
          <Button type="submit" className="min-h-11">Search</Button>
          {q && (
            <Button type="button" variant="outline" className="min-h-11" onClick={clearSearch}>
              <X aria-hidden="true" /> Clear
            </Button>
          )}
          <div>
            <label htmlFor="universe-sort" className="mb-1 block text-xs font-medium">
              Sort this page
            </label>
            <select
              id="universe-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="h-11 rounded-md border border-input bg-background px-2 text-sm shadow-sm transition-shadow motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="catalogue">Catalogue order</option>
              <option value="momentum">Momentum</option>
              <option value="month">1-month return</option>
              <option value="price">Price (mixes currencies)</option>
            </select>
          </div>
        </form>
        <p id="universe-q-hint" className="sr-only">
          Press / to focus search, Enter to search and Escape to clear.
        </p>

        {category === "crypto" && (
          <p role="note" className="flex items-start gap-2.5 rounded-lg border border-warn/40 bg-warn/5 p-3.5 text-sm leading-relaxed">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
            <span>
              Crypto, especially meme coins, is extremely high risk: extreme volatility, thin
              liquidity and rug risk. Most meme coins go to zero. This list is a catalogue, not
              a recommendation.
            </span>
          </p>
        )}

        <p aria-live="polite" className="text-sm text-muted-foreground">
          {data && data.items.length > 0
            ? <>Showing <span className="tnum font-medium text-foreground">{rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()}</span> of{" "}
                <span className="tnum font-medium text-foreground">{data.total.toLocaleString()}</span> matching symbols
                {category !== "all" && <> in {categoryLabel(category)}</>}
                {q && <> for “{q}”</>}.</>
            : null}
        </p>

        {data && rows.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto border-y py-1 [&>span]:shrink-0" role="group" aria-label="Filter this page">
            <span className="mr-2 text-xs font-medium text-muted-foreground">On this page</span>
            {Array.from(groups, ([label, matches]) => (
              <Button key={label} size="sm" className="min-h-11" variant={filter === label ? "secondary" : "ghost"}
                aria-pressed={filter === label} onClick={() => setFilter(label)}>
                {label} <span className="tnum text-muted-foreground">{matches.length}</span>
              </Button>
            ))}
            <span role="status" className={visible.length ? "sr-only" : "w-full py-2 text-sm"}>
              {visible.length ? `${visible.length} rows shown` : "No rows match this filter. Choose All rows or try another page."}
            </span>
          </div>
        )}
        {isLoading && (
          <LoadingState label="Fetching prices for this page (batched, cached)…">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </LoadingState>
        )}
        {error && (
          <ErrorBanner
            message={`Universe unavailable: ${friendlyError(error, "the symbol catalogue could not be loaded. Please try again.")}${data ? ` Showing the last loaded page from ${new Date(data.as_of).toLocaleString()} — it may be stale.` : ""}`}
            onRetry={() => refetch()} />
        )}
        {data && data.items.length === 0 && (
          <EmptyState
            title={`No symbols match${q ? ` “${q}”` : ""} in this category`}
            action={(q || category !== "all") ? (
              <div className="flex flex-wrap gap-2">
                {q && <Button type="button" variant="outline" className="min-h-11" onClick={clearSearch}>Clear the search</Button>}
                {category !== "all" && (
                  <Button type="button" variant="outline" className="min-h-11" onClick={() => { setCategory("all"); setPage(1); }}>
                    Show all categories
                  </Button>
                )}
              </div>
            ) : undefined}
          >
            Try a ticker (AAPL, AI.PA, BTC-USD, EURUSD=X) or a company name.
          </EmptyState>
        )}
        {data && visible.length > 0 && (
          <div
            className="max-h-[70dvh] overflow-auto rounded-lg border shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            tabIndex={0}
            role="region"
            aria-label="Market universe table"
            aria-busy={isFetching}
          >
            <table className="data-table w-full min-w-[44rem] [&_td]:py-1 [&_td]:px-2 [&_th]:px-2">
              <caption className="sr-only">
                Market symbols, page {data.page} of {data.pages}, {data.total.toLocaleString()} matching symbols.
                Prices are delayed closes from Yahoo Finance. Activate a symbol to open its decision page.
              </caption>
              <thead className="sticky top-0 z-10 bg-card">
                <tr>
                  <th scope="col" className="sm:sticky sm:left-0 bg-card">Symbol</th>
                  <th scope="col">Name</th>
                  <th scope="col">Category</th>
                  <th scope="col" className="num">Price · date (UTC)</th>
                  <th scope="col" className="num">12m</th>
                  <th scope="col" className="num">1m</th>
                  <th scope="col" className="num">Momentum</th>
                  <th scope="col">Trend</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const selected = ticker === r.ticker;
                  const watched = symbols.includes(r.ticker);
                  const expanded = preview === r.ticker;
                  return (
                    <Fragment key={r.ticker}>
                    <tr
                      onClick={() => pick(r.ticker)}
                      className={`cursor-pointer motion-safe:transition-colors hover:bg-secondary/50 focus-within:bg-secondary/50 ${selected ? "bg-secondary/80" : ""}`}
                    >
                      <td className={`sm:sticky sm:left-0 whitespace-nowrap border-r ${selected ? "bg-secondary shadow-[inset_3px_0_0_var(--accent)]" : "bg-card"}`}>
                        <button className="inline-flex size-9 items-center justify-center rounded hover:bg-secondary disabled:opacity-40"
                          disabled={!watched && symbols.length >= 10}
                          aria-label={"Watch "+r.ticker} aria-pressed={watched}
                          onClick={e => { e.stopPropagation(); toggle(r.ticker); }}>
                          <Star aria-hidden="true" className={watched ? "size-4 fill-current text-warn" : "size-4 text-muted-foreground"} />
                        </button>
                        <button aria-label={"Preview "+r.ticker+" history"} aria-expanded={expanded}
                          className="mr-1 inline-flex size-9 items-center justify-center rounded hover:bg-secondary aria-expanded:bg-secondary">
                          <ChartLine aria-hidden="true" className="size-4" />
                        </button>
                        <Link
                          href={`/decide/${encodeURIComponent(r.ticker)}`}
                          onClick={(e) => { e.stopPropagation(); setTicker(r.ticker); }}
                          aria-current={selected || undefined}
                          aria-label={`Open ${r.ticker} decision page${selected ? " (selected)" : ""}`}
                          className="-ml-1 inline-flex min-h-11 items-center rounded px-1 font-mono font-semibold tracking-tight underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {r.ticker}
                        </Link>
                        {r.risk && <Badge variant="warn" className="block w-fit">meme · high risk</Badge>}
                      </td>
                      <td className="max-w-64">
                        <span className="block truncate leading-snug" title={r.label}>{r.label}</span>
                        {r.tags?.length ? (
                          <span className="mt-0.5 block truncate text-xs leading-snug text-muted-foreground" title={r.tags.join(" · ")}>
                            {r.tags.join(" · ")}
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap text-muted-foreground">{categoryLabel(r.category)}</td>
                      {r.available ? (<>
                        <td className="num whitespace-nowrap font-semibold tracking-tight">
                          {r.price === null || r.price === undefined
                            ? <span className="text-muted-foreground">—</span>
                            : r.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: r.price < 1 ? 8 : 4 })}
                          {" "}{r.currency ?? "—"}
                          <span className="block text-xs font-normal text-muted-foreground">
                            <span className="sr-only">Bar date UTC </span>{r.price_as_of?.slice(0, 10) ?? "—"}
                          </span>
                        </td>
                        <td className="num whitespace-nowrap"><SignedPct value={r.ret12mPct} /></td>
                        <td className="num whitespace-nowrap"><SignedPct value={r.ret1mPct} /></td>
                        <td className="num whitespace-nowrap font-semibold tracking-tight">{r.momentum_excluded ? "Excluded" : <SignedPct value={r.momentumPct} arrow />}</td>
                        <td className="whitespace-nowrap text-xs">
                          {r.above200d === null || r.above200d === undefined ? (
                            <span className="text-muted-foreground">No 200-day average yet</span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${r.above200d ? "bg-up" : "bg-down"}`} />
                              {r.above200d ? "Above 200d" : "At or below 200d"}
                            </span>
                          )}
                        </td>
                      </>) : (
                        <td colSpan={5} className="text-muted-foreground">
                          Yahoo price unavailable{r.error ? ` (${r.error})` : ""}.
                        </td>
                      )}
                    </tr>
                    {expanded && <tr><td colSpan={8} className="bg-muted/40">
                      <div className="sticky left-2 flex w-fit gap-4 py-2 text-sm font-medium underline underline-offset-4">
                        <Link href={"/practice?ticker="+encodeURIComponent(r.ticker)}>Replay {r.ticker}</Link>
                        <Link href={"/decide/"+encodeURIComponent(r.ticker)}>Open decision</Link>
                      </div>
                      <MarketPreview ticker={r.ticker} />
                    </td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {data && data.pages > 1 && (
          <nav aria-label="Catalogue pages" className="flex flex-wrap items-center gap-2.5 text-sm">
            <Button size="sm" className="min-h-11 px-3" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <span className="tnum" aria-live="polite">Page {data.page} of {data.pages}</span>
            <Button size="sm" className="min-h-11 px-3" variant="outline" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </nav>
        )}
        {data && (
          <p className="border-t pt-3 text-xs leading-relaxed text-muted-foreground">{data.source} {data.note}</p>
        )}
      </div>
      </div>
    </section>
  );
}
