"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Search, TriangleAlert } from "lucide-react";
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

type UniverseResponse = {
  total: number; page: number; pages: number; scanned: number; scanned_of: number;
  universe_total: number; counts: Record<string, number>; items: ScanRow[];
  as_of: string; source: string; note: string;
};

export function UniverseBrowser() {
  const router = useRouter();
  const setTicker = useUi((s) => s.setTicker);
  const ticker = useUi((s) => s.ticker);
  const [q, setQ] = useState("");
  const [input, setInput] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("catalogue");
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("category");
    if (wanted && TABS.some(([id]) => id === wanted)) setCategory(wanted);
  }, []);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["universe", q, category, page, sort],
    queryFn: () => api<UniverseResponse>(
      `/api/universe?q=${encodeURIComponent(q)}&category=${category}&page=${page}&pageSize=25&withPrices=1&sort=${sort}`),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const pick = (symbol: string) => {
    setTicker(symbol);
    router.push(`/decide/${encodeURIComponent(symbol)}`);
  };

  return (
    <Card id="universe">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Search className="size-5" /> Search the catalogue</CardTitle>
        <CardDescription>
          {data
            ? `${data.universe_total.toLocaleString()} symbols catalogued (${Object.entries(data.counts).filter(([k]) => k !== "all").map(([k, v]) => `${k} ${v}`).join(" · ")}). Prices from Yahoo Finance, fetched in batches — this page scanned ${data.scanned} of ${data.scanned_of} shown, fetched ${new Date(data.as_of).toLocaleString()} — prices are delayed closes, refreshed every 60s${isFetching && !isLoading ? " (refreshing now…)" : ""}. Click a row to open its decision page (chart, safety checks, AI votes, paper ticket).`
            : "Forex, crypto, companies, ETFs, indices, commodities and bonds — search by name or ticker."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setQ(input.trim()); setPage(1); }}>
          <label htmlFor="universe-q" className="sr-only">Search symbols</label>
          <input id="universe-q" value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="Search symbols: Apple, EUR/USD, Bitcoin, CAC, gold…"
            className="h-11 min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 text-base sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <Button type="submit">Search</Button>
          {q && <Button type="button" variant="outline" onClick={() => { setQ(""); setInput(""); setPage(1); }}>Clear</Button>}
          <label className="sr-only" htmlFor="universe-sort">Sort</label>
          <select id="universe-sort" value={sort} onChange={(e) => setSort(e.target.value)}
            className="h-11 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <option value="catalogue">Catalogue order</option>
            <option value="momentum">Momentum (this page)</option>
            <option value="price">Price (this page, mixes currencies)</option>
          </select>
        </form>

        <div className="flex flex-wrap gap-1" role="group" aria-label="Market category">
          {TABS.map(([id, label]) => (
            <Button key={id} size="sm" className="min-h-11" aria-pressed={category === id}
              variant={category === id ? "default" : "outline"}
              onClick={() => { setCategory(id); setPage(1); }}>
              {label}{data?.counts[id] != null ? <> (<span className="tnum">{data.counts[id].toLocaleString()}</span>)</> : ""}
            </Button>
          ))}
        </div>

        {category === "crypto" && (
          <p className="flex items-start gap-2 rounded-lg border border-warn/40 p-3 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
            Crypto, especially meme coins, is extremely high risk: extreme volatility, thin liquidity and
            rug risk. Most meme coins go to zero. This list is a catalogue, not a recommendation.
          </p>
        )}

        {isLoading && (
          <LoadingState label="Fetching prices for this page (batched, cached)…">
            <Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-2/3" />
          </LoadingState>
        )}
        {error && (
          <ErrorBanner
            message={`Universe unavailable: ${friendlyError(error, "the symbol catalogue could not be loaded. Please try again.")}${data ? ` Showing the last loaded page from ${new Date(data.as_of).toLocaleString()} — it may be stale.` : ""}`}
            onRetry={() => refetch()} />
        )}
        {data && data.items.length === 0 && (
          <EmptyState title={`No symbols match${q ? ` “${q}”` : ""} in this category`}>
            Try a ticker (AAPL, AI.PA, BTC-USD, EURUSD=X) or a company name, or clear the search.
          </EmptyState>
        )}
        {data && data.items.length > 0 && (
          <div className="overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="region" aria-label="Market universe table">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">
                Market symbols, page {data.page} of {data.pages}, {data.total.toLocaleString()} matching symbols.
                Prices are delayed closes from Yahoo Finance. Activate a symbol to open its decision page.
              </caption>
              <thead><tr className="border-b text-xs font-medium text-muted-foreground">
                <th scope="col" className="py-2 pr-2">Symbol</th><th scope="col" className="pr-2">Name</th><th scope="col" className="pr-2">Category</th>
                <th scope="col" className="pr-2 text-right">Price</th><th scope="col" className="pr-2 text-right">12m</th><th scope="col" className="pr-2 text-right">1m</th>
                <th scope="col" className="pr-2 text-right">Momentum</th><th scope="col">Trend</th>
              </tr></thead>
              <tbody>
                {data.items.map((r) => {
                  const up = r.momentumPct != null && r.momentumPct >= 0;
                  return (
                    <tr key={r.ticker} onClick={() => pick(r.ticker)} className={`cursor-pointer border-b last:border-0 hover:bg-secondary/60 ${ticker === r.ticker ? "bg-secondary" : ""}`}
                      title="Open decision page">
                      <td className="tnum py-2 pr-2 font-medium">
                        <button type="button" onClick={(e) => { e.stopPropagation(); pick(r.ticker); }}
                          aria-label={`Open ${r.ticker} decision page${ticker === r.ticker ? " (selected)" : ""}`}
                          className="tnum inline-flex min-h-11 items-center rounded px-1 py-0.5 text-left font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          {r.ticker}
                        </button>
                        {ticker === r.ticker && <span className="sr-only">(selected)</span>}
                        {r.risk && <Badge variant="warn" className="ml-2">meme · high risk</Badge>}</td>
                      <td className="pr-2">{r.label}{r.tags?.length ? <span className="block text-xs text-muted-foreground">{r.tags.join(" · ")}</span> : null}</td>
                      <td className="pr-2 capitalize">{r.category ?? "—"}</td>
                      {r.available ? (<>
                        <td className="tnum pr-2 text-right">{r.price === null || r.price === undefined ? "—" : formatPrice(r.ticker, r.price, r.price < 1 ? 4 : 2)}</td>
                        <td className="tnum pr-2 text-right">{r.ret12mPct === null || r.ret12mPct === undefined ? "—" : fmtPct(r.ret12mPct)}</td>
                        <td className="tnum pr-2 text-right">{r.ret1mPct === null || r.ret1mPct === undefined ? "—" : fmtPct(r.ret1mPct)}</td>
                        <td className={`tnum pr-2 text-right ${r.momentumPct === null || r.momentumPct === undefined ? "" : up ? "text-up" : "text-down"}`}>
                          {r.momentumPct === null || r.momentumPct === undefined ? "—" : <>{up ? <ArrowUpRight className="inline size-4" aria-label="up" /> : <ArrowDownRight className="inline size-4" aria-label="down" />} {fmtPct(r.momentumPct)}</>}
                        </td>
                        <td>{r.above200d === null || r.above200d === undefined ? "No 200-day average yet" : r.above200d ? "Above 200d" : "Below 200d"}</td>
                      </>) : (
                        <td colSpan={5} className="text-muted-foreground">Unavailable from Yahoo right now{r.error ? ` (${r.error})` : ""} — no price invented.</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {data && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button size="sm" className="min-h-11" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <span className="tnum">Page {data.page} of {data.pages} · {data.total.toLocaleString()} matching symbols</span>
            <Button size="sm" className="min-h-11" variant="outline" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</Button>
            <span className="text-xs text-muted-foreground">{data.source} {data.note}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
