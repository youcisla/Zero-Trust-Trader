"use client";

import { Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ScanResponse } from "@/lib/client";
import { UniverseBrowser } from "@/components/UniverseBrowser";
import { MomentumBars, StrategyChooser } from "@/components/StrategyChooser";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorBanner } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { friendlyError } from "@/components/format";

export function MarketsClient() {
  const [expanded, setExpanded] = useState(false);
  const { data: scan, isLoading, error, refetch } = useQuery({
    enabled: expanded,
    queryKey: ["scan"],
    queryFn: () => api<ScanResponse>("/api/scan"),
    refetchInterval: 60_000,
  });

  return (
    <>
      <PageHeader
        title="Markets"
        description="Select a row for price history and practice replay. Open the ticker for a decision." className="pb-3"
      />
      <Suspense fallback={<p role="status">Preparing market filters…</p>}>
        <UniverseBrowser />
      </Suspense>
      <details className="border-t" onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary className="cursor-pointer py-3 font-medium">Momentum scan and strategy comparison</summary>
        {expanded && <section className="space-y-4">
        <SectionHeader
          title="Momentum and strategies"
          description="See the strongest and weakest momentum in the latest scan, or pick a strategy and check what it favours. Open a symbol to verify it before acting."
        />
        <div className="grid gap-4 lg:grid-cols-2">
          {scan?.rows ? (
            <div className="space-y-4">
              {error && (
                <ErrorBanner
                  message={`Trend list could not be refreshed: ${friendlyError(error, "the market scan could not be reloaded.")} The list below is the last one loaded and may be stale.`}
                  onRetry={() => refetch()}
                />
              )}
              <MomentumBars rows={scan.rows} />
            </div>
          ) : (
            <Card>
              <CardContent className="space-y-3 p-5 text-sm">
                {error ? (
                  <ErrorBanner
                    message={`Rising/weakening trend list unavailable: ${friendlyError(error, "the market scan could not be loaded. It retries automatically.")}`}
                    onRetry={() => refetch()}
                  />
                ) : (
                  <div role="status" aria-busy="true" className="space-y-2">
                    <span className="sr-only">{isLoading ? "Loading trend list…" : "Trend list unavailable."}</span>
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-5/6" />
                    <Skeleton className="h-4 w-2/3" />
                  </div>
                )}
              </CardContent>
            </Card>
          )}
          <StrategyChooser />
        </div>
      </section>}
      </details>
    </>
  );
}
