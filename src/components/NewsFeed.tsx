"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Newspaper } from "lucide-react";
import { api, type NewsResponse } from "@/lib/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Skeleton } from "./ui/skeleton";
import { EmptyState, ErrorBanner } from "./ui/states";
import { friendlyError } from "./format";
import { freshnessLabel } from "@/lib/auth-journey";

/** Headlines with sources. Pass `symbol` on /decide/[symbol] so news is
 *  scoped to the symbol being decided; without it, general market news. */
export function NewsFeed({ symbol }: { symbol?: string } = {}) {
  const q = symbol ?? "stock market";
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["news", q],
    queryFn: () => api<NewsResponse>(`/api/news?q=${encodeURIComponent(q)}`),
    refetchInterval: 30_000,
  });
  // Tick so the freshness age stays truthful even when a refetch fails
  // and React Query keeps the previous headlines.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 15_000);
    return () => clearInterval(id);
  }, []);
  return (
    <Card id="news">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Newspaper className="size-5" /> News{symbol ? ` for ${symbol}` : ""} — with sources
        </CardTitle>
        <CardDescription>
          News with sources (Google News + Yahoo Finance RSS). Sentiment is a crude keyword count — noisy, not a fact.
          {data ? ` ${data.total} fresh headlines${data.stale_excluded ? ` (${data.stale_excluded} stale excluded)` : ""}${data.duplicates_removed ? ` (${data.duplicates_removed} duplicates removed)` : ""} · sentiment ${data.sentimentScore ?? data.sentiment_score ?? "unknown"} (+${data.pos}/−${data.neg}) · ${freshnessLabel(data.as_of)}.` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && (
          <div aria-busy="true" className="space-y-2">
            <span className="sr-only">Loading news…</span>
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}
        {error && (
          <ErrorBanner
            message={`News unavailable: ${friendlyError(error, "headlines could not be loaded. They retry automatically.")}`}
            onRetry={() => refetch()}
          />
        )}
        {data && data.items.length === 0 && (
          <EmptyState title={`No headlines returned${symbol ? ` for ${symbol}` : ""}`}>
            Zero headlines is treated as missing evidence, not as good news: the news safety check
            will fail closed, so the AI decision will say NO_TRADE (no trade suggested) until
            headlines are available.
          </EmptyState>
        )}
        {data?.items.map((it) => (
          <div key={it.title} className="space-y-0.5">
            <a
              href={it.link || "#"}
              target="_blank"
              rel="noreferrer"
              className="flex items-start gap-1.5 text-sm font-medium hover:underline"
            >
              {it.title}
              <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            </a>
            <div className="text-xs text-muted-foreground">
              via {it.via}
              {it.pubDate ? ` · ${new Date(it.pubDate).toLocaleString()}` : ""}
            </div>
          </div>
        ))}
        {data && <p className="text-xs text-muted-foreground">{data.note}</p>}
      </CardContent>
    </Card>
  );
}
