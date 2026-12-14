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
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Markets</p>
        <h1 className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl">Find an idea worth checking</h1>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          Forex, crypto, companies, ETFs, indices, commodities and bonds sit in one
          catalogue, so you can follow a hunch wherever it leads. A listing here is only a
          catalogue entry. It is not a recommendation.
        </p>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          <strong className="font-medium text-foreground">Next:</strong> search by name or
          ticker, or browse a category. Pick one symbol to open its decision page.
        </p>
      </div>
      <UniverseBrowser />
      <div>
        <h2 className="text-lg font-semibold leading-tight tracking-tight">More ways to find an idea</h2>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          Browse the strongest and weakest momentum in the latest scan, or pick a strategy and
          see what it favours.
          Either way, open a symbol and check it before you act on it.
        </p>
      </div>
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
    </>
  );
}
