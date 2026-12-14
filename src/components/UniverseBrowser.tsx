"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Search, TriangleAlert, X } from "lucide-react";
import { api } from "@/lib/client";
import type { ScanRow } from "@/lib/types";
import { useUi } from "@/lib/store";
import { fmtPct } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { friendlyError, formatPrice } from "./format";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";
import { Skeleton } from "./ui/skeleton";

const TABS = [
  ["all", "All"], ["forex", "Forex"], ["crypto", "Crypto"],
  ["companies", "Companies / shares"], ["etfs", "ETFs"], ["indices", "Indices"],
  ["commodities", "Commodities"], ["bonds", "Bonds / rates"],
] as const;

const PAGE_SIZE = 25;

type UniverseResponse = {
  total: number; page: number; pages: number; scanned: number; scanned_of: number;
  universe_total: number; counts: Record<string, number>; items: ScanRow[];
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

export function UniverseBrowser() {
  const router = useRouter();
  const setTicker = useUi((s) => s.setTicker);
  const ticker = useUi((s) => s.ticker);
  const [q, setQ] = useState("");
  const [input, setInput] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("catalogue");
  const inputRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("category");
    if (wanted && TABS.some(([id]) => id === wanted)) setCategory(wanted);
  }, []);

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
    queryKey: ["universe", q, category, page, sort],
    queryFn: () => api<UniverseResponse>(
      `/api/universe?q=${encodeURIComponent(q)}&category=${category}&page=${page}&pageSize=${PAGE_SIZE}&withPrices=1&sort=${sort}`),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const pick = (symbol: string) => {
    setTicker(symbol);
    router.push(`/decide/${encodeURIComponent(symbol)}`);
  };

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
    if (e.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (e.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next === null) return;
    e.preventDefault();
    tabRefs.current[next]?.focus();
  };

  const rangeStart = data && data.items.length > 0 ? (data.page - 1) * PAGE_SIZE + 1 : 0;
  const rangeEnd = data ? rangeStart + data.items.length - 1 : 0;

  return (
    <Card id="universe">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 tracking-tight">
          <Search className="size-5 text-muted-foreground" aria-hidden="true" /> Search the catalogue
        </CardTitle>
        <CardDescription className="max-w-3xl leading-relaxed">
          Forex, crypto, companies, ETFs, indices, commodities and bonds, by name or ticker.
          Open a symbol for its chart, safety checks, AI votes and paper ticket. A listing is
          not a recommendation.
        </CardDescription>
        {data && (
          <p className="flex flex-wrap gap-x-3 gap-y-1 pt-1.5 text-xs leading-relaxed text-muted-foreground">
            <span><span className="tnum font-medium text-foreground">{data.universe_total.toLocaleString()}</span> symbols catalogued</span>
            <span>Prices: Yahoo Finance delayed closes, refreshed every 60s</span>
            <span>This page priced <span className="tnum">{data.scanned} of {data.scanned_of}</span> shown</span>
            <span>Fetched <time dateTime={data.as_of}>{new Date(data.as_of).toLocaleString()}</time></span>
            <span aria-live="polite">{isFetching && !isLoading ? "Refreshing…" : ""}</span>
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="flex flex-wrap items-end gap-2"
          role="search"
          onSubmit={(e) => { e.preventDefault(); setQ(input.trim()); setPage(1); }}
        >
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="universe-q" className="mb-1 block text-xs font-medium">
              Search symbols
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                id="universe-q"
                ref={inputRef}
                type="search"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Escape" && (input || q)) { e.preventDefault(); clearSearch(); } }}
                placeholder="Apple, EUR/USD, Bitcoin, CAC, gold…"
                autoComplete="off"
                enterKeyHint="search"
                aria-describedby="universe-q-hint"
                className="h-11 w-full min-w-0 rounded-md border border-input bg-transparent pl-9 pr-12 text-base shadow-sm transition-shadow motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm [&::-webkit-search-cancel-button]:hidden"
              />
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-input bg-muted/60 px-1.5 py-0.5 font-sans text-[11px] leading-none text-muted-foreground shadow-sm sm:block"
              >
                /
              </kbd>
            </div>
            <p id="universe-q-hint" className="mt-1 text-xs text-muted-foreground">
              Press <span className="sr-only">slash</span><span aria-hidden="true">/</span> to jump here.
              Enter runs the search, Escape clears it.
            </p>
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
              <option value="price">Price (mixes currencies)</option>
            </select>
          </div>
        </form>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Market category">
          {TABS.map(([id, label], index) => (
            <Button
              key={id}
              ref={(el) => { tabRefs.current[index] = el; }}
              size="sm"
              className="min-h-11 px-3 text-[13px] transition-[background-color,color,box-shadow] motion-reduce:transition-none"
              aria-pressed={category === id}
              variant={category === id ? "default" : "outline"}
              onClick={() => { setCategory(id); setPage(1); }}
              onKeyDown={(e) => onTabKeyDown(e, index)}
            >
              {label}
              {data?.counts[id] != null && (
                <span className="tnum opacity-70">{data.counts[id].toLocaleString()}</span>
              )}
            </Button>
          ))}
        </div>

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
        {data && data.items.length > 0 && (
          <div
            className="max-h-[70dvh] overflow-auto rounded-lg border shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            tabIndex={0}
            role="region"
            aria-label="Market universe table"
            aria-busy={isFetching}
          >
            <table className="w-full min-w-[44rem] text-left text-sm">
              <caption className="sr-only">
                Market symbols, page {data.page} of {data.pages}, {data.total.toLocaleString()} matching symbols.
                Prices are delayed closes from Yahoo Finance. Activate a symbol to open its decision page.
              </caption>
              <thead className="sticky top-0 z-10 bg-card">
                <tr className="border-b text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  <th scope="col" className="py-2.5 pl-3 pr-2">Symbol</th>
                  <th scope="col" className="px-2 py-2">Name</th>
                  <th scope="col" className="px-2 py-2">Category</th>
                  <th scope="col" className="px-2 py-2 text-right">Price</th>
                  <th scope="col" className="px-2 py-2 text-right">12m</th>
                  <th scope="col" className="px-2 py-2 text-right">1m</th>
                  <th scope="col" className="px-2 py-2 text-right">Momentum</th>
                  <th scope="col" className="py-2 pl-2 pr-3">Trend</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => {
                  const selected = ticker === r.ticker;
                  return (
                    <tr
                      key={r.ticker}
                      onClick={() => pick(r.ticker)}
                      className={`cursor-pointer border-b last:border-0 motion-safe:transition-colors hover:bg-secondary/50 focus-within:bg-secondary/50 ${selected ? "bg-secondary/80" : ""}`}
                    >
                      <td className={`py-0 pl-3 pr-2 ${selected ? "shadow-[inset_3px_0_0_var(--accent)]" : ""}`}>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); pick(r.ticker); }}
                          aria-current={selected || undefined}
                          aria-label={`Open ${r.ticker} decision page${selected ? " (selected)" : ""}`}
                          className="-ml-1 inline-flex min-h-11 items-center rounded px-1 font-semibold tracking-tight underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {r.ticker}
                        </button>
                        {r.risk && <Badge variant="warn" className="ml-1.5 align-middle">meme · high risk</Badge>}
                      </td>
                      <td className="max-w-64 px-2 py-1.5">
                        <span className="block truncate leading-snug" title={r.label}>{r.label}</span>
                        {r.tags?.length ? (
                          <span className="mt-0.5 block truncate text-xs leading-snug text-muted-foreground" title={r.tags.join(" · ")}>
                            {r.tags.join(" · ")}
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">{categoryLabel(r.category)}</td>
                      {r.available ? (<>
                        <td className="tnum whitespace-nowrap px-2 py-1.5 text-right font-semibold tracking-tight">
                          {r.price === null || r.price === undefined
                            ? <span className="text-muted-foreground">—</span>
                            : formatPrice(r.ticker, r.price, r.price < 1 ? 4 : 2)}
                        </td>
                        <td className="tnum whitespace-nowrap px-2 py-1.5 text-right"><SignedPct value={r.ret12mPct} /></td>
                        <td className="tnum whitespace-nowrap px-2 py-1.5 text-right"><SignedPct value={r.ret1mPct} /></td>
                        <td className="tnum whitespace-nowrap px-2 py-1.5 text-right font-semibold tracking-tight"><SignedPct value={r.momentumPct} arrow /></td>
                        <td className="whitespace-nowrap py-1.5 pl-2 pr-3 text-xs">
                          {r.above200d === null || r.above200d === undefined ? (
                            <span className="text-muted-foreground">No 200-day average yet</span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${r.above200d ? "bg-up" : "bg-down"}`} />
                              {r.above200d ? "Above 200d" : "Below 200d"}
                            </span>
                          )}
                        </td>
                      </>) : (
                        <td colSpan={5} className="px-2 py-1.5 text-muted-foreground">
                          Unavailable from Yahoo right now{r.error ? ` (${r.error})` : ""} — no price invented.
                        </td>
                      )}
                    </tr>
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
      </CardContent>
    </Card>
  );
}
