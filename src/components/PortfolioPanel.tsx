"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { api, type PortfolioResponse, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { AccountToggle } from "./AccountToggle";
import { friendlyError } from "./format";
import { EmptyState, LoadingState } from "./ui/states";
import { Skeleton } from "./ui/skeleton";

export function usePortfolio() {
  const account = useUi((s) => s.account);
  const { data: status, error: statusError } = useQuery({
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
  return { ...portfolio, status, statusError, connected, account };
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

function Pnl({ v, pct, currency }: { v: number | null; pct?: number | null; currency?: string | null }) {
  if (v === null) return <span>—</span>;
  const up = v >= 0;
  return (
    <span className={`tnum ${up ? "text-up" : "text-down"}`}>
      {up ? <ArrowUpRight className="inline size-4" aria-label="gain" /> : <ArrowDownRight className="inline size-4" aria-label="loss" />}{" "}
      {up ? "↑" : "↓"} {money(v, currency)}
      {pct !== null && pct !== undefined ? ` (${up ? "+" : ""}${pct.toFixed(1)}%)` : ""}
    </span>
  );
}

export function PortfolioPanel() {
  const { connected, account, data, isLoading, error, refetch, isFetching } = usePortfolio();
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
            ? "Your Real balance, positions and trades, read-only. Demo is optional in the toggle. "
            : "Optional Demo account, virtual money. Your Real account is the default view. "}
          Straight from eToro. {s?.currencyNote ?? ""} Equity is an estimate: available cash +
          invested + unrealized P&amp;L.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {connected === undefined && (
          <LoadingState label="Checking whether eToro is connected…">
            <Skeleton className="h-10 w-40" /><Skeleton className="h-4 w-3/4" />
          </LoadingState>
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
          <div className="text-sm">
            <p className="text-destructive" role="alert">
              Your {account === "real" ? "Real" : "Demo"} account could not be read:{" "}
              {friendlyError(error, "eToro did not return your portfolio.")} Nothing was
              substituted with other data. <a href="/login?returnTo=%2Fportfolio" className="underline">Sign in again</a>
              {data?.fetched_at ? ` The figures below are your last snapshot from ${new Date(data.fetched_at).toLocaleTimeString()} — they may be out of date, not current.` : ""}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="min-h-11" onClick={() => refetch()}>Try again</Button>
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
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="text-xs font-medium text-muted-foreground">Total value (equity est.)</div>
                <div className="tnum text-3xl font-bold">{money(s.equityEstimate, s.currency)}</div>
              </div>
              <div>
                <div className="text-xs font-medium text-muted-foreground">Available cash</div>
                <div className="tnum text-2xl font-bold">{money(s.cash, s.currency)}</div>
              </div>
              <div>
                <div className="text-xs font-medium text-muted-foreground">Invested</div>
                <div className="tnum text-2xl font-bold">{money(s.invested, s.currency)}</div>
              </div>
              <div>
                <div className="text-xs font-medium text-muted-foreground">Unrealized P&amp;L</div>
                <div className="text-2xl font-semibold tracking-tight"><Pnl v={s.unrealizedPnl} currency={s.currency} /></div>
                <p className="tnum text-xs text-muted-foreground">{s.pendingOrders} pending order(s)</p>
              </div>
            </div>

            {s.allocation.length > 0 && (
              <div aria-label="Allocation">
                <div className="mb-1 flex h-4 w-full overflow-hidden rounded" role="img"
                  aria-label={s.allocation.map((a) => `${a.label} ${a.pct.toFixed(1)}%`).join(", ")}>
                  {s.allocation.map((a, i) => (
                    <div key={a.label} style={{ width: `${a.pct}%` }}
                      className={ALLOC_COLORS[i % ALLOC_COLORS.length]} />
                  ))}
                </div>
                <div
                  className="mt-3 flex h-28 items-end gap-2 overflow-x-auto pb-1"
                  style={{ perspective: "600px" }}
                  role="img"
                  aria-label={`Allocation bars: ${s.allocation.map((a) => `${a.label} ${a.pct.toFixed(1)} percent`).join(", ")}. Height is allocation share; colour is category only, not profit or loss.`}
                >
                  {s.allocation.map((a, i) => (
                    <div key={`bar-${a.label}`} className="flex min-w-14 flex-1 flex-col items-center justify-end gap-1">
                      <span className="tnum text-xs">{a.pct.toFixed(1)}%</span>
                      <div
                        aria-hidden="true"
                        className={`w-full rounded-t ${ALLOC_COLORS[i % ALLOC_COLORS.length]}`}
                        style={{
                          height: `${Math.max(6, Math.min(88, a.pct))}px`,
                          transform: "rotateX(18deg)",
                          transformOrigin: "bottom",
                        }}
                      />
                      <span className="max-w-full truncate text-xs text-muted-foreground">{a.label}</span>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {s.allocationDenominator} Pending orders
                  {s.pendingAmount === null ? " (amount not returned)" : `: ${money(s.pendingAmount, s.currency)} reserved, excluded above`}.
                  Colour is category only — profit/loss is signed text in the table.
                </p>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {s.allocation.map((a, i) => (
                    <li key={a.label} className="tnum flex items-center gap-1.5">
                      <span aria-hidden="true" className={`inline-block size-2.5 shrink-0 rounded-sm ${ALLOC_COLORS[i % ALLOC_COLORS.length]}`} />
                      {a.label}: {money(a.value, s.currency)} ({a.pct.toFixed(1)}%)
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {s.positions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No open positions in this {account} account right now. Your cash balance above is
                what eToro returned.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="region" aria-label="Open positions table">
                <table className="w-full text-left text-sm">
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
                      <tr key={p.id} className="border-b last:border-0">
                        <td className="py-2 pr-2 font-medium">
                          {p.symbol ?? p.name ?? (p.instrumentId ? `#${p.instrumentId}` : "—")}
                          {p.name && p.symbol ? <span className="block text-xs font-normal text-muted-foreground">{p.name}</span> : null}
                          {p.mirror && <span className="block text-xs text-muted-foreground">copy / mirror</span>}
                        </td>
                        <td className="pr-2">{p.direction ?? "—"}</td>
                        <td className="tnum pr-2 text-right">{p.units ?? "—"}</td>
                        <td className="tnum pr-2 text-right">{p.openPrice ?? "—"}</td>
                        <td className="tnum pr-2 text-right">{p.currentPrice ?? "—"}</td>
                        <td className="tnum pr-2 text-right">{money(p.invested, s.currency)}</td>
                        <td className="text-right"><Pnl v={p.pnl} pct={p.pnlPct} currency={s.currency} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(data.warnings?.length ?? 0) > 0 && (
              <p className="text-xs text-warn">{data.warnings!.join(" ")}</p>
            )}
            {data.fetched_at && <p className="tnum text-xs text-muted-foreground" aria-live="polite">Fetched from eToro at {new Date(data.fetched_at).toLocaleString()} · {data.source ?? ""}{isFetching && !isLoading ? " · Refreshing…" : ""}</p>}
            {s.closedTrades.length > 0 && (
              <div>
                <h3 className="mb-1 text-sm font-medium">Closed trades returned by eToro{s.realizedPnl !== null ? <> · realized P&amp;L <Pnl v={s.realizedPnl} currency={s.currency} /></> : null}</h3>
                <ul className="space-y-1 text-sm">
                  {s.closedTrades.slice(0, 20).map((t) => (
                    <li key={t.id} className="flex flex-wrap gap-2">
                      <span className="font-medium">{t.symbol ?? (t.instrumentId ? `#${t.instrumentId}` : "—")}</span>
                      <Pnl v={t.pnl} currency={s.currency} />
                      {t.closeDate && <span className="text-muted-foreground">{t.closeDate.slice(0, 10)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {s.pendingOrderRows.length > 0 && (
              <p className="tnum text-xs text-muted-foreground">
                Pending: {s.pendingOrderRows.map((o) => `${o.direction ?? "order"} ${o.amount ?? "—"} @ ${o.rate ?? "—"}`).join(" · ")}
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
              <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-secondary p-3 text-xs tnum">
                {JSON.stringify(data.portfolio, null, 2)}
              </pre>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}
