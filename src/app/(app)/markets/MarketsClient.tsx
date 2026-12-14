"use client";

// Markets: prove coverage (the full catalogue) and pick a symbol.
// Row click navigates to /decide/[symbol] (see UniverseBrowser).
import { useQuery } from "@tanstack/react-query";
import { api, type ScanResponse } from "@/lib/client";
import { UniverseBrowser } from "@/components/UniverseBrowser";
import { MomentumBars, StrategyChooser } from "@/components/StrategyChooser";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorBanner } from "@/components/ui/states";
import { friendlyError } from "@/components/format";

export function MarketsClient() {
  const { data: scan, isLoading, error, refetch } = useQuery({
    queryKey: ["scan"],
    queryFn: () => api<ScanResponse>("/api/scan"),
    refetchInterval: 60_000,
  });

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl">Markets</h1>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          The catalogue covers forex, crypto, companies, ETFs, indices, commodities and
          bonds. Pick one to open its decision page. A listing here is a catalogue entry, not a
          recommendation.
        </p>
      </div>
      <UniverseBrowser />
      <div className="grid gap-4 lg:grid-cols-2">
        {scan?.rows ? (
          <MomentumBars rows={scan.rows} />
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
    </>
  );
}
