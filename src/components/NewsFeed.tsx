"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Newspaper } from "lucide-react";
import { api, type NewsResponse } from "@/lib/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { friendlyError } from "./format";

export function NewsFeed() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["news", "stock market"],
    queryFn: () => api<NewsResponse>("/api/news?q=stock%20market"),
    refetchInterval: 60_000,
  });
  return (
    <Card id="news">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Newspaper className="size-5" /> News — with sources
        </CardTitle>
        <CardDescription>
          Real-time RSS (Google News + Yahoo Finance). Sentiment is a crude keyword count — noisy, not a fact.
          {data ? ` ${data.total} headlines · sentiment ${data.sentimentScore ?? data.sentiment_score ?? "unknown"} (+${data.pos}/−${data.neg}).` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <p className="text-sm text-muted-foreground">Loading news…</p>}
        {error && <p className="text-sm text-destructive" role="alert">News unavailable: {friendlyError(error, "headlines could not be loaded. They retry automatically.")}</p>}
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
