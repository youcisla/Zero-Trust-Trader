"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { api, type PortfolioResponse, type StatusResponse } from "@/lib/client";
import { isAccount, type Account } from "@/lib/account";
import { useUi } from "@/lib/store";
import Link from "next/link";
import { validTicker } from "@/lib/utils";
import { Button } from "./ui/button";
import { AccountToggle } from "./AccountToggle";
import { friendlyError } from "./format";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";
import { validatedConnectionAccount } from "@/lib/connection-account";
import { Skeleton } from "./ui/skeleton";
import { SectionHeader } from "./ui/section-header";
import { Stat } from "./ui/stat";

export function usePortfolio() {
  const account = useUi((s) => s.account);
  const [now, setNow] = useState(() => Date.now());
  // Tick so a status read can go stale honestly between polls.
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
    queryFn: () => api<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });
  const { mismatch: statusMismatch } = validatedConnectionAccount(status);
  // Fresh means a recent successful read. A failed refetch makes the
  // retained status last-known/stale at once, not at the 90s mark.
  const statusFresh = Boolean(status) && !statusError && statusAt > 0 && now - statusAt < 90_000;
  const statusStale = Boolean(status) && !statusFresh;
  // Tri-state: undefined = still checking (or status failed, or the
  // account fields mismatch) — never render a false "not connected",
  // and never fetch figures under a connection we cannot label.
  const connected: boolean | undefined =
    status && !statusMismatch ? status.connected : undefined;
  const portfolio = useQuery({
    queryKey: ["portfolio", account],
    queryFn: () => api<PortfolioResponse>(`/api/connect?action=portfolio&account=${account}`),
    enabled: connected === true,
    refetchInterval: 30_000,
  });
  // One source for the figures' label: the portfolio response itself,
  // validated as "real"/"demo" AND equal to the account that was
  // requested. An invalid or different account is a mismatch error —
  // the figures are hidden and no label is guessed from the toggle.
  const responseAccount: unknown = portfolio.data?.account;
  const portfolioAccountError: string | null =
    portfolio.data && !statusMismatch
      ? !isAccount(responseAccount)
        ? "The portfolio response did not name a valid Real or Demo account, so its figures are not shown and no account label is guessed."
        : responseAccount !== account
          ? `The portfolio response named a different account than the one requested, so its figures are not shown under either label. Nothing was substituted.`
          : null
      : null;
  const viewedAccount: Account | null =
    portfolio.data && !portfolioAccountError && !statusMismatch && isAccount(responseAccount)
      ? responseAccount
      : null;
  return {
    ...portfolio,
    status,
    statusError,
    refetchStatus,
    statusAt,
    statusFresh,
    statusStale,
    statusMismatch,
    connected,
    account,
    viewedAccount,
    portfolioAccountError,
  };
}

const ALLOC_COLORS = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5", "bg-chart-6"];

// Currency comes from the API summary; unknown stays unlabelled
// rather than defaulting to USD (UX-03/FIN-08).
const money = (v: number | null | undefined, currency?: string | null) =>
  v === null || v === undefined
    ? "—"
    : currency
      ? v.toLocaleString(undefined, { style: "currency", currency })
      : v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Plain quantities (units, prices): grouped digits, no invented
 *  precision beyond what eToro returned. */
const num = (v: number | null | undefined) =>
  v === null || v === undefined
    ? "—"
    : v.toLocaleString(undefined, { maximumFractionDigits: 8 });

/** Signed P&L. The sign carries the meaning, colour and the arrow only
 *  repeat it, so it still reads in greyscale or to a screen reader.
 *  Exactly zero is neutral, not a gain. */
function Pnl({ v, pct, currency }: { v: number | null; pct?: number | null; currency?: string | null }) {
  if (v === null) return <span className="tnum">—</span>;
  if (v === 0) {
    return (
      <span className="tnum">
        {money(0, currency)}
        {pct !== null && pct !== undefined ? ` (${pct.toFixed(1)}%)` : ""}
      </span>
    );
  }
  const up = v > 0;
  return (
    <span className={`tnum whitespace-nowrap ${up ? "text-up" : "text-down"}`}>
      {up ? (
        <ArrowUpRight className="inline size-4 align-[-0.15em]" aria-hidden="true" />
      ) : (
        <ArrowDownRight className="inline size-4 align-[-0.15em]" aria-hidden="true" />
      )}{" "}
      <span className="sr-only">{up ? "gain" : "loss"} </span>
      {up ? "+" : ""}
      {money(v, currency)}
      {pct !== null && pct !== undefined ? ` (${pct > 0 ? "+" : ""}${pct.toFixed(1)}%)` : ""}
    </span>
  );
}

export function PortfolioPanel() {
  const {
    connected, account, data, isLoading, error, refetch, isFetching,
    statusError, refetchStatus, statusStale, statusMismatch,
    viewedAccount, portfolioAccountError,
  } = usePortfolio();
  const setAccount = useUi((s) => s.setAccount);
  // Figures render only from the one validated source (viewedAccount);
  // a mismatch hides them instead of relabelling them.
  const s = viewedAccount ? data?.summary : undefined;
  const viewed = viewedAccount;
  const errCode = (error as { code?: string; status?: number } | null)?.code;
  const errStatus = (error as { status?: number } | null)?.status;
  const canFallback = errStatus !== 401 && errCode !== "not_connected" && errCode !== "etoro_token_expired";
  // The sanitised checking copy is row-capped server-side; when a cap
  // dropped rows it says so (truncated/counts) instead of looking
  // complete. `portfolio` is typed unknown in the client, so narrow
  // defensively here. The summary above is computed from the full
  // eToro response and is not truncated.
  const sanitised = data?.portfolio as
    | { truncated?: unknown; counts?: Record<string, { total?: unknown; returned?: unknown; omitted?: unknown }> }
    | undefined;
  const bucketLabels: Record<string, string> = {
    positions: "positions", mirrors: "mirrors", mirrorPositions: "mirror positions",
    orders: "orders", ordersForOpen: "orders for open", history: "history",
    closedPositions: "closed positions", trades: "trades",
  };
  const truncationParts = sanitised?.truncated === true
    ? Object.entries(sanitised.counts ?? {}).flatMap(([bucket, c]) => {
        const { total, returned, omitted } = c ?? {};
        return Number.isInteger(total) && Number.isInteger(returned) && Number.isInteger(omitted) &&
          (total as number) >= 0 && (returned as number) >= 0 && (omitted as number) > 0
          ? [`${bucketLabels[bucket] ?? bucket} ${returned} of ${total} shown (${omitted} omitted)`]
          : [];
      })
    : [];

  return (
    <section id="portfolio" className="min-w-0 space-y-4 border-b pb-4">
        <SectionHeader
          className="mb-0"
          title={
            viewed === "real"
              ? "Your eToro Real account · read-only"
              : viewed === "demo"
                ? "Your eToro Demo account · optional"
                : statusMismatch || portfolioAccountError
                  ? "Your eToro account — account unknown"
                  : connected
                    ? `Your eToro ${account === "real" ? "Real account · read-only" : "Demo account · optional"}`
                    : "Your eToro account"
          }
          description={
            <>
              {viewed === "real"
                ? "Balance, positions and trades from eToro, read-only. Demo is optional in the toggle. "
                : viewed === "demo"
                  ? "Virtual money. Your Real account is the default view. "
                  : statusMismatch || portfolioAccountError
                    ? "The account could not be verified, so no Real or Demo label is shown and no figures are displayed under a guessed label. "
                    : "Real is the default view on connection, read-only; Demo is optional in the toggle. "}
              {s?.currencyNote ? `${s.currencyNote} ` : ""}Total value is an estimate: available cash
              + invested + unrealized P&amp;L.
            </>
          }
          action={connected ? <AccountToggle /> : undefined}
        />
        {connected === undefined && !statusError && !statusMismatch && (
          <LoadingState label="Checking whether eToro is connected…">
            <Skeleton className="h-10 w-40" /><Skeleton className="h-4 w-3/4" />
          </LoadingState>
        )}
        {statusMismatch && (
          <ErrorBanner
            message="Account mismatch: the status check did not return one consistent Real or Demo account, so the connection state is unknown, no account label is guessed, and no balance is shown. Sign in again if this persists."
            onRetry={() => refetchStatus()}
          />
        )}
        {connected === undefined && statusError && !statusMismatch && (
          <ErrorBanner
            message={`Whether eToro is connected could not be checked: ${friendlyError(statusError, "the status check failed.")} No balance is shown until it succeeds.`}
            onRetry={() => refetchStatus()}
          />
        )}
        {statusStale && !statusMismatch && (
          <p className="rounded-lg border border-warn/40 bg-warn/5 p-4 text-sm leading-6" role="status">
            Connection state below is last known and may be stale
            {statusError ? " — the latest status check failed" : " — the last status check is not fresh"}.
            It is not a current check.
          </p>
        )}
        {portfolioAccountError && (
          <ErrorBanner
            message={`Account mismatch: ${portfolioAccountError}`}
            onRetry={() => refetch()}
          />
        )}
        {connected === false && (
          <EmptyState title="Not connected, so there is no balance to show">
            <a href="/login?returnTo=%2Fportfolio" className="rounded font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Sign in with eToro</a> and you
            will land back here with your balance and open trades, read-only — Real by default, Demo
            optional. Nothing is invented while you are not connected.
          </EmptyState>
        )}
        {connected && isLoading && (
          <LoadingState label="Loading your eToro portfolio…">
            <Skeleton className="h-10 w-40" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-2/3" />
          </LoadingState>
        )}
        {connected && error && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm leading-6">
            <p role="alert">
              Your {account === "real" ? "Real" : "Demo"} account could not be read:{" "}
              {friendlyError(error, "eToro did not return your portfolio.")} Nothing was
              substituted with other data.{" "}
              <a href="/login?returnTo=%2Fportfolio" className="rounded font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Sign in again</a>
              {viewed && data?.fetched_at ? ` The figures below are your last snapshot from ${new Date(data.fetched_at).toLocaleTimeString()}. They may be out of date.` : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="min-h-11" disabled={isFetching} onClick={() => refetch()}>
                {isFetching ? "Trying again…" : "Try again"}
              </Button>
              {canFallback && (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  aria-label={account === "real" ? "View Demo account · optional instead" : "View Real account · read-only instead"}
                  onClick={() => setAccount(account === "real" ? "demo" : "real")}
                >
                  View {account === "real" ? "Demo · optional" : "Real account"} instead
                </Button>
              )}
            </div>
          </div>
        )}
        {connected && s && data && (
          <>
            {/* One number leads. Cash, invested and P&L explain it, so
                they sit a step down instead of competing with it. */}
            <div className="grid gap-4 border-y border-l-2 border-l-emerald-500 bg-muted/50 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                label="Total value (estimate)"
                value={money(s.equityEstimate, s.currency)}
                className="sm:col-span-2 lg:col-span-1"
              />
              <Stat label="Available cash" value={money(s.cash, s.currency)} />
              <Stat label="Invested" value={money(s.invested, s.currency)} />
              <Stat
                label="Unrealized P&amp;L"
                value={<Pnl v={s.unrealizedPnl} currency={s.currency} />}
                hint={
                  <span className="tnum text-xs text-muted-foreground">{s.pendingOrders} pending {s.pendingOrders === 1 ? "order" : "orders"}</span>
                }
              />
            </div>

            <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
            {s.allocation.length > 0 && (
              <section className="xl:col-start-2 xl:row-start-1 xl:border-l xl:pl-4" aria-labelledby="allocation-heading">
                <SectionHeader id="allocation-heading" title="Allocation" />
                {/* One bar, one encoding: width is share. A second chart
                    of the same shares only competed with it. */}
                <div className="flex h-4 w-full gap-px overflow-hidden rounded-md bg-card" role="img"
                  aria-label={s.allocation.map((a) => `${a.label} ${a.pct.toFixed(1)}%`).join(", ")}>
                  {s.allocation.map((a, i) => (
                    <div key={a.label} style={{ width: `${a.pct}%` }}
                      className={ALLOC_COLORS[i % ALLOC_COLORS.length]} />
                  ))}
                </div>
                <ul className="mt-2 divide-y text-sm">
                  {s.allocation.map((a, i) => (
                    <li key={a.label} className="flex items-baseline gap-2.5 py-2 leading-6">
                      <span aria-hidden="true" className={`size-2.5 shrink-0 translate-y-px rounded-sm ${ALLOC_COLORS[i % ALLOC_COLORS.length]}`} />
                      <span className="min-w-0 flex-1 truncate" title={a.label}>{a.label}</span>
                      <span className="tnum whitespace-nowrap text-muted-foreground">{money(a.value, s.currency)}</span>
                      <span className="tnum w-14 shrink-0 text-right font-medium">{a.pct.toFixed(1)}%</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 max-w-prose text-data leading-5 text-muted-foreground">
                  {s.allocationDenominator} Pending orders
                  {s.pendingAmount === null ? " (amount not returned)" : `: ${money(s.pendingAmount, s.currency)} reserved, excluded above`}.
                  Colour marks the category only. Profit and loss are signed numbers in the table below.
                </p>
              </section>
            )}

            <div className="min-w-0 xl:col-start-1 xl:row-start-1">
            {s.positions.length === 0 ? (
              <EmptyState title={`No open positions in this ${viewed === "demo" ? "Demo" : "Real"} account`}>
                The cash balance above is what eToro returned. Positions you open on eToro will
                show up here, read-only. In the meantime you can{" "}
                <a href="/markets" className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  browse markets and record a paper trade
                </a>
                ; no real order is placed here.
              </EmptyState>
            ) : (
              <section aria-labelledby="positions-heading">
              <SectionHeader
                id="positions-heading"
                title="Open positions"
                meta={<span className="tnum">({s.positions.length})</span>}
              />
              <div className="overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="region" aria-label="Open positions table">
                <table className="data-table min-w-[36rem]">
                  <caption className="sr-only">
                    Open positions in your {viewed === "demo" ? "Demo account, optional" : "Real account, read-only"}.
                    {data.fetched_at ? ` Fetched from eToro at ${new Date(data.fetched_at).toLocaleString()}.` : ""}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Instrument</th><th scope="col">Direction</th>
                      <th scope="col" className="num">Units</th><th scope="col" className="num">Open</th>
                      <th scope="col" className="num">Current</th><th scope="col" className="num">Invested</th><th scope="col" className="num">P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.positions.map((p) => (
                      <tr key={p.id} className="align-top transition-colors duration-150 hover:bg-accent/10 motion-reduce:transition-none">
                        <td className="font-medium leading-6">
                          {p.symbol ?? p.name ?? (p.instrumentId ? `#${p.instrumentId}` : "—")}
                          {p.name && p.symbol ? <span className="block text-xs font-normal text-muted-foreground">{p.name}</span> : null}
                          {viewed === "demo" && p.symbol && validTicker(p.symbol) && (
                            <Link className="block w-fit py-1 text-xs underline underline-offset-4"
                              href={"/practice?ticker=" + encodeURIComponent(p.symbol)}>Replay {p.symbol} locally</Link>
                          )}
                          {p.mirror && <span className="block text-xs text-muted-foreground">copy / mirror</span>}
                        </td>
                        <td className="capitalize leading-6">{p.direction ?? "—"}</td>
                        <td className="num whitespace-nowrap leading-6">{num(p.units)}</td>
                        <td className="num whitespace-nowrap leading-6">{num(p.openPrice)}</td>
                        <td className="num whitespace-nowrap leading-6">{num(p.currentPrice)}</td>
                        <td className="num whitespace-nowrap leading-6">{money(p.invested, s.currency)}</td>
                        <td className="num whitespace-nowrap leading-6"><Pnl v={p.pnl} pct={p.pnlPct} currency={s.currency} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </section>
            )}
            </div>
            </div>
            {(data.warnings?.length ?? 0) > 0 && (
              <p className="max-w-prose text-data font-medium leading-5 text-warn">{data.warnings!.join(" ")}</p>
            )}
            {data.fetched_at && (
              <p className="tnum text-data leading-5 text-muted-foreground">
                Fetched from eToro at {new Date(data.fetched_at).toLocaleString()}
                {data.source ? ` · ${data.source}` : ""}
                {isFetching && !isLoading ? " · Refreshing…" : ""}
                {/* Announce the refresh, not the timestamp: the stamp
                    changes every 30s and would chatter. */}
                <span aria-live="polite" className="sr-only">{isFetching && !isLoading ? "Refreshing portfolio" : ""}</span>
              </p>
            )}
            {s.closedTrades.length > 0 && (
              <section aria-labelledby="closed-trades-heading">
                <SectionHeader
                  id="closed-trades-heading"
                  title="Closed trades"
                  meta={
                    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className="tnum">({s.closedTrades.length})</span>
                      {s.realizedPnl !== null ? <> · realized P&amp;L <Pnl v={s.realizedPnl} currency={s.currency} /></> : null}
                    </span>
                  }
                />
                <div className="overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="region" aria-label="Closed trades table">
                  <table className="data-table">
                    <caption className="sr-only">
                      Closed trades in your {viewed === "demo" ? "Demo account, optional" : "Real account, read-only"}.
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Instrument</th>
                        <th scope="col">Closed</th>
                        <th scope="col" className="num">P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.closedTrades.slice(0, 20).map((t) => (
                        <tr key={t.id}>
                          <td className="font-medium" title={t.symbol ?? undefined}>{t.symbol ?? (t.instrumentId ? `#${t.instrumentId}` : "—")}</td>
                          <td className="num whitespace-nowrap text-muted-foreground">{t.closeDate ? t.closeDate.slice(0, 10) : "—"}</td>
                          <td className="num whitespace-nowrap"><Pnl v={t.pnl} currency={s.currency} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {s.closedTrades.length > 20 && (
                  <p className="tnum mt-1.5 text-data leading-5 text-muted-foreground">Showing the first 20 of {s.closedTrades.length} closed trades eToro returned.</p>
                )}
              </section>
            )}
            {s.pendingOrderRows.length > 0 && (
              <p className="tnum text-data leading-5 text-muted-foreground">
                Pending: {s.pendingOrderRows.map((o) => `${o.direction ?? "order"} ${num(o.amount)} @ ${num(o.rate)}`).join(" · ")}
              </p>
            )}
            {s.incomplete.length > 0 && (
              <p className="max-w-prose text-data leading-5 text-warn" role="note">
                Some totals cover only part of the account, because eToro left values out:{" "}
                {s.incomplete.join(", ")}. Treat those totals as partial.
              </p>
            )}
            {s.duplicatesRemoved > 0 && (
              <p className="tnum text-data leading-5 text-muted-foreground">
                {s.duplicatesRemoved} duplicate {s.duplicatesRemoved === 1 ? "row was" : "rows were"} counted once, not twice.
              </p>
            )}
            {s.missing.length > 0 && (
              <p className="max-w-prose text-data leading-5 text-muted-foreground">
                eToro did not return: {s.missing.join(", ")} — shown as “—” above, not guessed.
              </p>
            )}
            {sanitised?.truncated === true && (
              <p className="max-w-prose text-data leading-5 text-warn" role="note">
                Sanitised eToro response below is truncated
                {truncationParts.length > 0 ? `: ${truncationParts.join("; ")}` : ""}. The
                summary above is computed server-side from the full eToro response.
              </p>
            )}
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center rounded text-data font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none">eToro response (sanitised{sanitised?.truncated === true ? ", truncated" : ""}, for checking)</summary>
              <pre
                className="mt-2 max-h-64 overflow-auto rounded-lg bg-secondary p-3 text-xs leading-5 tnum focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                tabIndex={0}
                role="region"
                aria-label="Sanitised eToro response"
              >
                {JSON.stringify(data.portfolio, null, 2)}
              </pre>
            </details>
          </>
        )}
    </section>
  );
}
