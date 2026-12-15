"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Newspaper } from "lucide-react";
import { api, type NewsResponse } from "@/lib/client";
import { Card } from "./ui/card";
import { Button } from "./ui/button";
import { SectionHeader } from "./ui/section-header";
import { Skeleton } from "./ui/skeleton";
import { EmptyState, ErrorBanner } from "./ui/states";
import { friendlyError } from "./format";
import { freshnessLabel } from "@/lib/auth-journey";

/** "3h ago" beside the exact time, so age reads at a glance and the
 *  precise stamp is still there. Invalid or future dates say so. */
function ageLabel(pubDate: string, nowMs: number): string | null {
  const t = Date.parse(pubDate);
  if (!Number.isFinite(t)) return null;
  // Floor, never round up: "2h ago" must not describe a 90-minute-old
  // headline. The exact timestamp sits beside this label.
  const mins = Math.floor((nowMs - t) / 60_000);
  if (nowMs - t < 0) return "dated in the future";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Publisher host from the link itself — provenance you can check,
 *  never a guessed source name. Null when the link is unusable. */
function hostOf(link: string): string | null {
  try {
    const url = new URL(link);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Headlines with sources. Pass `symbol` on /decide/[symbol] so news is
 *  scoped to the symbol being decided; without it, general market news. */
export function NewsFeed({ symbol }: { symbol?: string } = {}) {
  const q = symbol ?? "stock market";
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["news", q],
    queryFn: () => api<NewsResponse>(`/api/news?q=${encodeURIComponent(q)}`),
    refetchInterval: 30_000,
  });
  // Tick so ages stay truthful even when a refetch fails and React Query
  // keeps the previous headlines.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const excluded = data
    ? [
        data.stale_excluded ? `${data.stale_excluded} stale` : null,
        data.duplicates_removed ? `${data.duplicates_removed} duplicates` : null,
        data.undated_excluded ? `${data.undated_excluded} undated` : null,
        data.future_dated_excluded ? `${data.future_dated_excluded} future-dated` : null,
      ].filter(Boolean)
    : [];

  return (
    <Card id="news" className="space-y-4 p-panel">
      <div className="flex items-start gap-2">
        <Newspaper className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <SectionHeader
          className="mb-0 min-w-0 flex-1"
          title={`News${symbol ? ` for ${symbol}` : ""} — with sources`}
          description={`Headlines from Google News and Yahoo Finance RSS. Every headline names where it came from and when. Sentiment is a crude keyword count, so treat it as a rough mood reading, not a fact about ${symbol ?? "the market"}.`}
        />
      </div>
      <div className="space-y-4">
        {data && (
          <div className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
            <p>
              <span className="font-mono font-medium text-foreground tnum">{data.total}</span> fresh
              headline{data.total === 1 ? "" : "s"}
              {data.max_headline_age_hours ? ` from the last ${data.max_headline_age_hours}h` : ""} ·{" "}
              <span className="tnum">{freshnessLabel(data.as_of, nowMs)}</span>
              {isFetching && !isLoading ? " · updating…" : ""}
              {excluded.length > 0 ? ` · left out: ${excluded.join(", ")}` : ""}
            </p>
            <p>
              Keyword sentiment{" "}
              <span className="tnum font-mono font-medium text-foreground">{data.sentimentScore ?? data.sentiment_score ?? "unknown"}</span>{" "}
              (<span className="tnum">{data.pos}</span> positive words, <span className="tnum">{data.neg}</span> negative). Headlines are evidence for the
              news safety check; sentiment on its own never approves a trade.
            </p>
            {data.sources.length > 0 && (
              <p>
                Sources checked:{" "}
                {data.sources
                  .map((s) => (s.error ? `${s.source} (failed)` : `${s.source} (${s.n})`))
                  .join(" · ")}
                . A failed source means thinner coverage, not “no news”.
              </p>
            )}
          </div>
        )}

        {isLoading && (
          <div aria-busy="true" className="space-y-2">
            <span className="sr-only">Loading news…</span>
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="h-5 w-5/6" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        )}
        {error && (
          <ErrorBanner
            message={`News unavailable: ${friendlyError(error, "headlines could not be loaded. They retry automatically.")}${
              data ? ` The headlines below are the last ones received (${freshnessLabel(data.as_of, nowMs).toLowerCase()}).` : ""
            }`}
            onRetry={() => refetch()}
          />
        )}
        {data && data.items.length === 0 && (
          <EmptyState
            title={`No headlines returned${symbol ? ` for ${symbol}` : ""}`}
            action={
              <Button type="button" variant="outline" className="min-h-11" onClick={() => refetch()} disabled={isFetching}>
                {isFetching ? "Checking for headlines…" : "Check for headlines again"}
              </Button>
            }
          >
            Zero headlines counts as missing evidence, not as good news. The news safety check
            fails closed, so the decision stays NO_TRADE (no trade suggested) until headlines
            are available. Headlines are also rechecked automatically every 30 seconds.
          </EmptyState>
        )}
        {data && data.items.length > 0 && (
          <ul className="divide-y divide-border/80">
            {data.items.map((it, i) => {
              const host = hostOf(it.link);
              const age = it.pubDate ? ageLabel(it.pubDate, nowMs) : null;
              return (
                <li key={`${i}-${it.link || it.title}`} className="space-y-1 py-3 first:pt-0 last:pb-0">
                  {host ? (
                    <a
                      href={it.link}
                      target="_blank"
                      rel="noreferrer"
                      className="group flex min-h-11 items-start gap-1.5 rounded-sm py-1 text-sm font-medium leading-snug underline-offset-4 transition-colors motion-reduce:transition-none hover:underline hover:decoration-muted-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span>{it.title}</span>
                      <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none motion-safe:group-hover:-translate-y-px motion-safe:group-hover:translate-x-px" aria-hidden="true" />
                      <span className="sr-only">(opens {host} in a new tab)</span>
                    </a>
                  ) : (
                    <p className="py-1 text-sm font-medium leading-snug">{it.title}</p>
                  )}
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    <span className="font-medium text-foreground/80">{host ?? "Source link unavailable"}</span>
                    {it.via ? ` · via ${it.via}` : ""}
                    {it.pubDate && Number.isFinite(Date.parse(it.pubDate)) ? (
                      <>
                        {" · "}
                        <time dateTime={it.pubDate}>{new Date(it.pubDate).toLocaleString()}</time>
                        {age ? ` (${age})` : ""}
                      </>
                    ) : (
                      " · no date given"
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        {data && <p className="border-t pt-3 text-xs leading-relaxed text-muted-foreground">{data.note}</p>}
      </div>
    </Card>
  );
}
