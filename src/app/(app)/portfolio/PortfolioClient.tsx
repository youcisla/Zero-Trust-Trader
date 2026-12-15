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
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorBanner } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { StatusPill } from "@/components/ui/status-pill";
import { AuthReceiptPanel, CONSENT_SCOPE } from "@/components/AuthJourney";
import { authReceipt, CONNECT_CAN, CONNECT_CANNOT } from "@/lib/auth-journey";
import { friendlyError } from "@/components/format";
import { api as apiClient, type StatusResponse } from "@/lib/client";
import { validatedConnectionAccount } from "@/lib/connection-account";

export function PortfolioClient() {
  const ticker = useUi((s) => s.ticker);
  const account = useUi((s) => s.account);
  const setAccount = useUi((s) => s.setAccount);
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
  const { account: connectionAccount, mismatch: statusMismatch } =
    validatedConnectionAccount(status);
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
  const receipt = authReceipt({
    connected: statusMismatch ? undefined : status ? status.connected : undefined,
    connectionAccount,
    selectedAccount: account,
    sessionExpiresAt: statusMismatch ? null : (status?.session_expires_at ?? null),
    needsSetup: status
      ? !status.configured?.etoro_client || !status.configured?.app_secret
      : undefined,
    returnTo: "/portfolio",
  });
  const statusLabel = statusMismatch
    ? "Account mismatch — connection unknown"
    : !status
      ? statusError
        ? "Connection status unavailable"
        : "Checking connection…"
      : connected
        ? connectionAccount === "demo"
          ? "Demo account · optional"
          : "Real account · read-only"
        : "Not connected";
  const statusTone = statusMismatch || (!status && statusError)
    ? "warn"
    : connected && connectionAccount !== "demo"
      ? "accent"
      : "neutral";
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["paper-trades"],
    queryFn: () => api<{ trades: PaperTrade[]; canWrite: boolean; writeBlock?: string | null; anonymous: boolean; storage: "postgres" | "memory" }>("/api/paper-trades"),
    refetchInterval: 30_000,
  });

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Portfolio"
        className="pb-3"
        actions={
          <nav aria-label="Portfolio sections" className="flex flex-wrap gap-3 text-sm font-medium underline underline-offset-4">
            <a href="#practice-journal">Paper journal</a>
            <Link href={"/practice?ticker=" + encodeURIComponent(ticker)}>Replay {ticker}</Link>
          </nav>
        }
        description={
          statusMismatch ? (
            <>
              {stalePrefix}Account mismatch in status, so the connection state is
              unknown, no Real or Demo label is guessed, and no balance is shown
              under either label.
            </>
          ) : (
            <>
              {stalePrefix}Your Real eToro balance, positions and trades, read-only by default. Demo is optional.{" "}
              {paperConfirmed
                ? "Trading in this app is paper only, so no real orders are placed."
                : status
                  ? "Trading mode is unknown: status did not confirm paper-only, so paper trading is not claimed as confirmed."
                  : "Trading mode is unknown until the status check confirms paper-only."}
            </>
          )
        }
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <StatusPill tone={statusTone}>{statusLabel}</StatusPill>
            {statusStale && !statusMismatch && (
              <span role="status" className="text-warn">
                Last known — not a current check
              </span>
            )}
          </span>
        }
      />
      {statusStale && !statusMismatch && (
        <p role="status" className="max-w-prose text-sm leading-6 text-warn">
          Last known (stale): the connection state on this page
          {statusError
            ? " is from the last successful check — the latest status check failed"
            : " is from a status check that is not fresh"}
          . It is not a current check.
        </p>
      )}
      {/* Connected: balance first, then connection status. Guest: the
          connection panel carries the one connect action. Mismatch:
          neither — an error with recovery, no guessed label. */}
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
        <PortfolioPanel />
      ) : status ? null : statusError ? (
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

      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="min-w-0 border-t pt-4 lg:border-r lg:pr-5">
      {status && !statusMismatch && (
        <section className="space-y-2" aria-labelledby="portfolio-connection">
          <SectionHeader
            id="portfolio-connection"
            title="Connection status"
            description="What this app knows about your eToro session right now."
          />
          <AuthReceiptPanel
            receipt={receipt}
            onAlignAccount={setAccount}
            statusStale={statusStale}
            paperConfirmed={paperConfirmed}
          />
        </section>
      )}

      <details className="mt-4 border-t">
        <summary className="cursor-pointer py-3 text-sm font-medium">Permissions and account access</summary>
      <section aria-labelledby="portfolio-scope">
        <SectionHeader
          id="portfolio-scope"
          title="What this connection can do"
          description="Read-only access to your eToro account. Nothing here can place, change or close an order."
        />
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">{CONSENT_SCOPE}</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="text-sm">
            <h3 className="font-medium">It can</h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-4 leading-5 text-muted-foreground marker:text-muted-foreground">
              {CONNECT_CAN.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
          <div className="text-sm">
            <h3 className="font-medium">It cannot</h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-4 leading-5 text-muted-foreground marker:text-muted-foreground">
              {CONNECT_CANNOT.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      </details>
      </div>
      <section id="practice-journal" className="min-w-0 scroll-mt-24 space-y-3 border-t pt-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-950 px-4 py-3 text-zinc-100">
            <div>
              <h2 className="font-medium">Historical replay</h2>
              <p className="text-xs text-zinc-300">Practice locally without linking an account.</p>
            </div>
            <Link className="inline-flex min-h-11 items-center rounded-sm bg-emerald-300 px-3 font-medium text-zinc-950"
              href={"/practice?ticker=" + encodeURIComponent(ticker)}>Practice with {ticker}</Link>
          </div>
          <SectionHeader
            title="Paper trades (separate from eToro)"
            description={data?.storage === "postgres"
              ? data.anonymous ? "The persistent practice journal requires the configured operator account." : data.writeBlock ?? "PostgreSQL journal verified. These practice records never reach eToro."
              : data?.storage === "memory"
                ? "Practice records stay on this server instance and reset when it restarts. No broker receives them."
                : "Practice records only. Storage status unavailable."}
          />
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
              <details className="rounded-md border px-3">
                <summary className="cursor-pointer py-3 font-medium">Review practice records and estimated costs</summary>
                <div className="overflow-x-auto" role="region" tabIndex={0} aria-label="Paper trade history">
                  <table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
                    <caption className="pb-2 text-left text-xs text-muted-foreground">Paper trading only. Estimated round-trip costs may be unavailable.</caption>
                    <thead><tr>{["Recorded", "Symbol", "Side", "Amount (EUR)", "Est. cost (EUR)"].map(label =>
                      <th key={label} scope="col" className="py-2 pr-4">{label}</th>)}</tr></thead>
                    <tbody>{[...data.trades].reverse().map(trade => (
                      <tr key={trade.id} className="border-t">
                        <td className="pr-4"><time dateTime={trade.ts}>{new Date(trade.ts).toLocaleString()}</time></td>
                        <td className="pr-4"><Link className="inline-flex min-h-11 items-center underline" href={"/decide/" + encodeURIComponent(trade.ticker)}>{trade.ticker}</Link></td>
                        <td className="pr-4">{trade.side}</td>
                        <td className="pr-4">{trade.amountEur.toFixed(2)}</td>
                        <td>{trade.estimatedRoundTripCostEur?.toFixed(2) ?? "\u2014"}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </details>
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
            <EmptyState title={data?.anonymous ? "Sign in to view session history" : "No paper trades yet"}>
              {data?.storage === "postgres" ? "Only the configured operator can access stored practice records." : "Only practice records made during this signed-in session appear here. Guest records stay hidden."}{" "}
              <Link href={`/decide/${encodeURIComponent(ticker)}`} className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Open the {ticker} decision page
              </Link>
              .
            </EmptyState>
          )}
      </section>
      </div>
    </div>
  );
}
