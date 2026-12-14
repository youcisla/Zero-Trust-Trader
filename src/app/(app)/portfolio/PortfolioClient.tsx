"use client";

// Portfolio: the eToro landing page (OAuth callback target). Read-only.
// Paper trades are a separate ledger and are labelled as such — conflating
// paper with an eToro account (Real or Demo) is the easiest trust bug here.
import Link from "next/link";
import { useEffect, useState } from "react";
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
// No circular import: JourneyBar imports only lib/* and ui/button,
// never PortfolioClient, LoginPortal or AuthJourney.
import { validatedConnectionAccount } from "@/components/JourneyBar";

export function PortfolioClient() {
  const ticker = useUi((s) => s.ticker);
  const account = useUi((s) => s.account);
  const [now, setNow] = useState(() => Date.now());
  // Tick so the status can go stale honestly between polls.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);
  const {
    data: status,
    error: statusError,
    refetch: refetchStatus,
    dataUpdatedAt: statusAt,
  } = useQuery({
    queryKey: ["status"],
    queryFn: () => apiClient<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });
  const { mismatch: statusMismatch } = validatedConnectionAccount(status);
  // Fresh means a recent successful read. A failed refetch makes the
  // retained status last-known/stale at once, not at the 90s mark.
  const statusFresh =
    Boolean(status) && !statusError && statusAt > 0 && now - statusAt < 90_000;
  const statusStale = Boolean(status) && !statusFresh;
  const stalePrefix = statusStale ? "Last known (stale): " : "";
  const paperConfirmed =
    typeof status?.live_trading_enabled === "boolean" &&
    status.live_trading_enabled === false &&
    status.trading_mode === "paper-only";
  // Branch on the validated state only: a mismatch is unknown, never
  // connected/guest under a guessed Real/Demo label.
  const connected = status && !statusMismatch ? status.connected : undefined;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["paper-trades"],
    queryFn: () => api<{ trades: PaperTrade[] }>("/api/paper-trades"),
    refetchInterval: 30_000,
  });

  return (
    <>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Your portfolio</p>
        <h1 className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl">
          {statusMismatch
            ? `${stalePrefix}Your account could not be verified`
            : connected
              ? `${stalePrefix}You are connected. What do you actually hold?`
              : status
                ? `${stalePrefix}Want to see what you actually hold?`
                : "What do you actually hold?"}
        </h1>
        {statusMismatch ? (
          <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
            {stalePrefix}Account mismatch in status, so the connection state is
            unknown, no Real or Demo label is guessed, and no balance is shown
            under either label.
          </p>
        ) : (
          <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
            {stalePrefix}Your Real eToro balance, positions and trades, read-only by default. Demo is optional.{" "}
            {paperConfirmed
              ? "Trading in this app is paper only, so no real orders are placed."
              : status
                ? "Trading mode is unknown: status did not confirm paper-only, so paper trading is not claimed as confirmed."
                : "Trading mode is unknown until the status check confirms paper-only."}
          </p>
        )}
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          <strong className="font-medium text-foreground">Next:</strong>{" "}
          {statusMismatch
            ? "check the status again below, then sign in again if the mismatch persists. Nothing is guessed."
            : connected
              ? `${stalePrefix}start with your balance below, then decide if anything needs a closer look.`
              : status
                ? `${stalePrefix}connect eToro below to bring your account into view.`
                : statusError
                  ? "retry the connection check below. Nothing is guessed while it is unavailable."
                  : "wait for the connection check below. Nothing is guessed while it runs."}
        </p>
        {statusStale && !statusMismatch && (
          <p role="status" className="mt-1.5 max-w-prose text-sm leading-6 text-warn">
            Last known (stale): the connection state on this page
            {statusError
              ? " is from the last successful check — the latest status check failed"
              : " is from a status check that is not fresh"}
            . It is not a current check.
          </p>
        )}
      </div>
      {/* Connected: balance first, checklist after. Guest: one hero only,
          so the empty balance panel does not repeat the connect pitch.
          Mismatch: neither — an error with recovery, no guessed label. */}
      {statusMismatch ? (
        <div className="space-y-2">
          <ErrorBanner
            message={`${stalePrefix}Account mismatch: the status check did not return one consistent Real or Demo account, so the connection state is unknown, no account label is guessed, and no balance is shown.`}
            onRetry={() => refetchStatus()}
            retryLabel="Check status again"
          />
          <p>
            <Link
              href="/login?returnTo=%2Fportfolio"
              className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Sign in again — account unknown
            </Link>
          </p>
        </div>
      ) : connected ? (
        <>
          <PortfolioPanel />
          <AfterAuthChecklist account={account} />
        </>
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
          <Skeleton className="h-5 w-64 max-w-full" />
          <Skeleton className="h-4 w-full max-w-prose" />
          <Skeleton className="h-4 w-2/3 max-w-full" />
        </div>
      )}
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
              <Skeleton className="h-4 w-56 max-w-full" />
              <Skeleton className="h-4 w-40 max-w-full" />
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
              Start with one practice trade. Record it from a symbol&apos;s decision page and it
              will appear here and in the activity log, ready to be measured.{" "}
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
