"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { api, type PortfolioResponse, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { AccountToggle } from "./AccountToggle";
import { friendlyError } from "./format";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";
import { Skeleton } from "./ui/skeleton";

export function usePortfolio() {
  const account = useUi((s) => s.account);
  const { data: status, error: statusError, refetch: refetchStatus } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });
  // Tri-state: undefined = still checking (or status failed) — never render
  // a false "not connected" before the first status response lands.
  const connected: boolean | undefined = status ? status.connected : undefined;
  const portfolio = useQuery({
    queryKey: ["portfolio", account],
    queryFn: () => api<PortfolioResponse>(`/api/connect?action=portfolio&account=${account}`),
    enabled: connected === true,
    refetchInterval: 30_000,
  });
  return { ...portfolio, status, statusError, refetchStatus, connected, account };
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
  const { connected, account, data, isLoading, error, refetch, isFetching, statusError, refetchStatus } = usePortfolio();
  const setAccount = useUi((s) => s.setAccount);
  const s = data?.summary;
  const viewed = data?.account ?? account;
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
    <Card id="portfolio">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Your eToro {viewed === "real" ? "Real account · read-only" : "Demo account · optional"}</CardTitle>
          {connected && <AccountToggle />}
        </div>
        <CardDescription>
          {viewed === "real"
            ? "Balance, positions and trades from eToro, read-only. Demo is optional in the toggle. "
            : "Virtual money. Your Real account is the default view. "}
          {s?.currencyNote ? `${s.currencyNote} ` : ""}Total value is an estimate: available cash
          + invested + unrealized P&amp;L.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {connected === undefined && !statusError && (
          <LoadingState label="Checking whether eToro is connected…">
            <Skeleton className="h-10 w-40" /><Skeleton className="h-4 w-3/4" />
          </LoadingState>
        )}
        {connected === undefined && statusError && (
          <ErrorBanner
            message={`Whether eToro is connected could not be checked: ${friendlyError(statusError, "the status check failed.")} No balance is shown until it succeeds.`}
            onRetry={() => refetchStatus()}
          />
        )}
        {connected === false && (
          <EmptyState title="Not connected, so there is no balance to show">
            <a href="/login?returnTo=%2Fportfolio" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Sign in with eToro</a> and you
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
          <div className="rounded-lg border border-destructive/40 p-3 text-sm">
            <p role="alert">
              Your {account === "real" ? "Real" : "Demo"} account could not be read:{" "}
              {friendlyError(error, "eToro did not return your portfolio.")} Nothing was
              substituted with other data.{" "}
              <a href="/login?returnTo=%2Fportfolio" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Sign in again</a>
              {data?.fetched_at ? ` The figures below are your last snapshot from ${new Date(data.fetched_at).toLocaleTimeString()}. They may be out of date.` : ""}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="min-h-11" disabled={isFetching} onClick={() => refetch()}>
                {isFetching ? "Trying again…" : "Try again"}
              </Button>
              {canFallback && (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  onClick={() => setAccount(account === "real" ? "demo" : "real")}
                >
                  View {account === "real" ? "Demo · optional" : "Real account"} instead
                </Button>
              )}
            </div>
          </div>
        )}
        {connected && s && (
          <>
            {/* One number leads. Cash, invested and P&L explain it, so
                they sit a step down instead of competing with it. */}
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2 lg:col-span-1">
                <dt className="text-xs font-medium text-muted-foreground">Total value (estimate)</dt>
                <dd className="tnum mt-0.5 text-4xl font-bold tracking-tight">{money(s.equityEstimate, s.currency)}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Available cash</dt>
                <dd className="tnum mt-0.5 text-xl font-semibold">{money(s.cash, s.currency)}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Invested</dt>
                <dd className="tnum mt-0.5 text-xl font-semibold">{money(s.invested, s.currency)}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Unrealized P&amp;L</dt>
                <dd className="mt-0.5 text-xl font-semibold"><Pnl v={s.unrealizedPnl} currency={s.currency} /></dd>
                <p className="tnum text-xs text-muted-foreground">{s.pendingOrders} pending {s.pendingOrders === 1 ? "order" : "orders"}</p>
              </div>
            </dl>

            {s.allocation.length > 0 && (
              <section aria-labelledby="allocation-heading">
                <h3 id="allocation-heading" className="mb-2 text-sm font-medium">Allocation</h3>
                {/* One bar, one encoding: width is share. A second chart
                    of the same shares only competed with it. */}
                <div className="flex h-4 w-full overflow-hidden rounded" role="img"
                  aria-label={s.allocation.map((a) => `${a.label} ${a.pct.toFixed(1)}%`).join(", ")}>
                  {s.allocation.map((a, i) => (
                    <div key={a.label} style={{ width: `${a.pct}%` }}
                      className={ALLOC_COLORS[i % ALLOC_COLORS.length]} />
                  ))}
                </div>
                <ul className="mt-2 divide-y text-sm">
                  {s.allocation.map((a, i) => (
                    <li key={a.label} className="flex items-baseline gap-2 py-1.5">
                      <span aria-hidden="true" className={`size-2.5 shrink-0 translate-y-px rounded-sm ${ALLOC_COLORS[i % ALLOC_COLORS.length]}`} />
                      <span className="min-w-0 flex-1 truncate">{a.label}</span>
                      <span className="tnum text-muted-foreground">{money(a.value, s.currency)}</span>
                      <span className="tnum w-16 text-right font-medium">{a.pct.toFixed(1)}%</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-muted-foreground">
                  {s.allocationDenominator} Pending orders
                  {s.pendingAmount === null ? " (amount not returned)" : `: ${money(s.pendingAmount, s.currency)} reserved, excluded above`}.
                  Colour marks the category only. Profit and loss are signed numbers in the table below.
                </p>
              </section>
            )}

            {s.positions.length === 0 ? (
              <EmptyState title={`No open positions in this ${account === "real" ? "Real" : "Demo"} account`}>
                The cash balance above is what eToro returned. Positions you open on eToro will
                show up here, read-only.
              </EmptyState>
            ) : (
              <section aria-labelledby="positions-heading">
              <h3 id="positions-heading" className="mb-1 text-sm font-medium">
                Open positions <span className="tnum font-normal text-muted-foreground">({s.positions.length})</span>
              </h3>
              <div className="overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="region" aria-label="Open positions table">
                <table className="w-full min-w-[36rem] text-left text-sm">
                  <caption className="sr-only">
                    Open positions in your {viewed === "real" ? "Real account, read-only" : "Demo account, optional"}.
                    {data.fetched_at ? ` Fetched from eToro at ${new Date(data.fetched_at).toLocaleString()}.` : ""}
                  </caption>
                  <thead>
                    <tr className="border-b text-xs font-medium text-muted-foreground">
                      <th scope="col" className="py-2 pr-2">Instrument</th><th scope="col" className="pr-2">Direction</th>
                      <th scope="col" className="pr-2 text-right">Units</th><th scope="col" className="pr-2 text-right">Open</th>
                      <th scope="col" className="pr-2 text-right">Current</th><th scope="col" className="pr-2 text-right">Invested</th><th scope="col" className="text-right">P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.positions.map((p) => (
                      <tr key={p.id} className="border-b last:border-0 hover:bg-accent/10">
                        <td className="py-2 pr-2 font-medium">
                          {p.symbol ?? p.name ?? (p.instrumentId ? `#${p.instrumentId}` : "—")}
                          {p.name && p.symbol ? <span className="block text-xs font-normal text-muted-foreground">{p.name}</span> : null}
                          {p.mirror && <span className="block text-xs text-muted-foreground">copy / mirror</span>}
                        </td>
                        <td className="pr-2 capitalize">{p.direction ?? "—"}</td>
                        <td className="tnum pr-2 text-right">{num(p.units)}</td>
                        <td className="tnum pr-2 text-right">{num(p.openPrice)}</td>
                        <td className="tnum pr-2 text-right">{num(p.currentPrice)}</td>
                        <td className="tnum pr-2 text-right">{money(p.invested, s.currency)}</td>
                        <td className="text-right"><Pnl v={p.pnl} pct={p.pnlPct} currency={s.currency} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </section>
            )}
            {(data.warnings?.length ?? 0) > 0 && (
              <p className="text-xs text-warn">{data.warnings!.join(" ")}</p>
            )}
            {data.fetched_at && (
              <p className="tnum text-xs text-muted-foreground">
                Fetched from eToro at {new Date(data.fetched_at).toLocaleString()}
                {data.source ? ` · ${data.source}` : ""}
                {isFetching && !isLoading ? " · Refreshing…" : ""}
                {/* Announce the refresh, not the timestamp: the stamp
                    changes every 30s and would chatter. */}
                <span aria-live="polite" className="sr-only">{isFetching && !isLoading ? "Refreshing portfolio" : ""}</span>
              </p>
            )}
            {s.closedTrades.length > 0 && (
              <div>
                <h3 className="mb-1 text-sm font-medium">
                  Closed trades <span className="tnum font-normal text-muted-foreground">({s.closedTrades.length})</span>
                  {s.realizedPnl !== null ? <> · realized P&amp;L <Pnl v={s.realizedPnl} currency={s.currency} /></> : null}
                </h3>
                <ul className="divide-y text-sm">
                  {s.closedTrades.slice(0, 20).map((t) => (
                    <li key={t.id} className="flex items-baseline gap-3 py-1.5">
                      <span className="min-w-0 flex-1 truncate font-medium">{t.symbol ?? (t.instrumentId ? `#${t.instrumentId}` : "—")}</span>
                      {t.closeDate && <span className="tnum text-xs text-muted-foreground">{t.closeDate.slice(0, 10)}</span>}
                      <span className="text-right"><Pnl v={t.pnl} currency={s.currency} /></span>
                    </li>
                  ))}
                </ul>
                {s.closedTrades.length > 20 && (
                  <p className="tnum mt-1 text-xs text-muted-foreground">Showing the first 20 of {s.closedTrades.length} closed trades eToro returned.</p>
                )}
              </div>
            )}
            {s.pendingOrderRows.length > 0 && (
              <p className="tnum text-xs text-muted-foreground">
                Pending: {s.pendingOrderRows.map((o) => `${o.direction ?? "order"} ${num(o.amount)} @ ${num(o.rate)}`).join(" · ")}
              </p>
            )}
            {s.incomplete.length > 0 && (
              <p className="text-xs text-warn" role="note">
                Some totals cover only part of the account, because eToro left values out:{" "}
                {s.incomplete.join(", ")}. Treat those totals as partial.
              </p>
            )}
            {s.duplicatesRemoved > 0 && (
              <p className="tnum text-xs text-muted-foreground">
                {s.duplicatesRemoved} duplicate {s.duplicatesRemoved === 1 ? "row was" : "rows were"} counted once, not twice.
              </p>
            )}
            {s.missing.length > 0 && (
              <p className="text-xs text-muted-foreground">
                eToro did not return: {s.missing.join(", ")} — shown as “—” above, not guessed.
              </p>
            )}
            {sanitised?.truncated === true && (
              <p className="text-xs text-warn" role="note">
                Sanitised eToro response below is truncated
                {truncationParts.length > 0 ? `: ${truncationParts.join("; ")}` : ""}. The
                summary above is computed server-side from the full eToro response.
              </p>
            )}
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center rounded text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">eToro response (sanitised{sanitised?.truncated === true ? ", truncated" : ""}, for checking)</summary>
              <pre
                className="mt-2 max-h-64 overflow-auto rounded-lg bg-secondary p-3 text-xs tnum focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                tabIndex={0}
                role="region"
                aria-label="Sanitised eToro response"
              >
                {JSON.stringify(data.portfolio, null, 2)}
              </pre>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}
