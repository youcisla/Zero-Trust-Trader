"use client";

// Portfolio: the eToro landing page (OAuth callback target). Read-only.
// Paper trades are a separate ledger and are labelled as such — conflating
// paper with an eToro account (Real or Demo) is the easiest trust bug here.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client";
import type { PaperTrade } from "@/lib/types";
import { useUi } from "@/lib/store";
import { PortfolioPanel } from "@/components/PortfolioPanel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorBanner } from "@/components/ui/states";
import { friendlyError } from "@/components/format";
import { AfterAuthChecklist, BeforeAuthPanel } from "@/components/AuthJourney";
import { api as apiClient, type StatusResponse } from "@/lib/client";

export function PortfolioClient() {
  const ticker = useUi((s) => s.ticker);
  const account = useUi((s) => s.account);
  const { data: status, error: statusError, refetch: refetchStatus } = useQuery({
    queryKey: ["status"],
    queryFn: () => apiClient<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["paper-trades"],
    queryFn: () => api<{ trades: PaperTrade[] }>("/api/paper-trades"),
    refetchInterval: 30_000,
  });

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl">Your portfolio</h1>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          Your Real eToro balance, positions and trades, read-only by default. Demo is optional.
          Trading in this app is paper only, so no real orders are placed.
        </p>
      </div>
      {status?.connected ? (
        <AfterAuthChecklist account={account} />
      ) : status ? (
        <BeforeAuthPanel />
      ) : statusError ? (
        <ErrorBanner
          message={`Connection status could not be checked: ${friendlyError(statusError, "the status check failed.")} Nothing is guessed here; your eToro account is unchanged.`}
          onRetry={() => refetchStatus()}
        />
      ) : (
        <div role="status" aria-busy="true" className="space-y-2 rounded-lg border p-5">
          <span className="sr-only">Checking whether eToro is connected…</span>
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-4 w-full max-w-prose" />
          <Skeleton className="h-4 w-2/3 max-w-prose" />
        </div>
      )}
      <PortfolioPanel />
      <Card>
        <CardHeader>
          <CardTitle>Paper trades (separate from eToro)</CardTitle>
          <CardDescription>
            Practice records kept by this app only. They are not eToro trades, no broker ever
            saw them, and they reset when the server restarts — they are not proof of anything yet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {isLoading ? (
            <div role="status" aria-busy="true" className="space-y-2">
              <span className="sr-only">Loading paper trades…</span>
              <Skeleton className="h-4 w-56" />
              <Skeleton className="h-4 w-40" />
            </div>
          ) : error ? (
            <ErrorBanner
              message={`Paper trades unavailable: ${friendlyError(error, "the paper trade list could not be loaded. It retries automatically.")}`}
              onRetry={() => refetch()}
            />
          ) : data && data.trades.length > 0 ? (
            <>
              <p>
                <strong className="tnum">{data.trades.length}</strong>{" "}
                {data.trades.length === 1 ? "paper trade" : "paper trades"} recorded.
                Latest: {data.trades[data.trades.length - 1]?.side?.toUpperCase()}{" "}
                {data.trades[data.trades.length - 1]?.ticker} for €
                {data.trades[data.trades.length - 1]?.amountEur?.toFixed(2)} (practice money).
              </p>
              <p>
                <Link href={`/decide/${encodeURIComponent(ticker)}`} className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Record another on the {ticker} decision page
                </Link><span aria-hidden="true" className="text-muted-foreground"> · </span>
                <Link href="/risk" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  See the activity log
                </Link><span aria-hidden="true" className="text-muted-foreground"> · </span>
                <Link href="/evidence" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Is any of this measured yet?
                </Link>
              </p>
            </>
          ) : (
            <EmptyState title="No paper trades yet">
              Record one from a symbol&apos;s decision page and it will appear here and in the
              activity log.{" "}
              <Link href={`/decide/${encodeURIComponent(ticker)}`} className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Open the {ticker} decision page
              </Link>
              .
            </EmptyState>
          )}
        </CardContent>
      </Card>
    </>
  );
}
