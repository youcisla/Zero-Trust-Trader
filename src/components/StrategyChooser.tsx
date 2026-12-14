"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Check, ChevronDown, ShieldAlert } from "lucide-react";
import { api, type StrategiesResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { fmtPct } from "@/lib/utils";
import { friendlyError } from "./format";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";
import { Skeleton } from "./ui/skeleton";

export function StrategyChooser() {
  const qc = useQueryClient();
  const strategyId = useUi((s) => s.strategyId);
  const setStrategyId = useUi((s) => s.setStrategyId);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["strategies"],
    queryFn: () => api<StrategiesResponse>("/api/strategies"),
    refetchInterval: 300_000,
  });
  const select = useMutation({
    mutationFn: (id: string) =>
      api("/api/strategy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }),
    onSuccess: (_d, id) => {
      setStrategyId(id);
      qc.invalidateQueries({ queryKey: ["strategy"] });
    },
  });

  if (isLoading) return (
    <Card><CardContent className="p-5">
      <LoadingState label="Loading strategies…">
        <Skeleton className="h-5 w-56" /><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" />
      </LoadingState>
    </CardContent></Card>
  );
  if (!data) return (
    <Card><CardContent className="p-5">
      <ErrorBanner message={`Strategies unavailable: ${friendlyError(error, "the strategy list could not be loaded. It retries automatically.")}`} onRetry={() => refetch()} />
    </CardContent></Card>
  );
  if (data.strategies.length === 0) return (
    <Card><CardContent className="p-5">
      <EmptyState title="No strategies returned">The strategy list came back empty, so there is nothing to choose. No default is invented.</EmptyState>
    </CardContent></Card>
  );

  // A persisted id that no longer exists must not label the first row
  // "in use" while no row is marked selected: fall back to the server
  // default, then to the first row, and mark that same row selected.
  const selected =
    data.strategies.find((s) => s.id === strategyId) ??
    data.strategies.find((s) => s.id === data.default_id) ??
    data.strategies[0];
  const selectedId = selected.id;
  const pendingId = select.isPending ? select.variables : undefined;

  return (
    <Card id="strategies">
      <CardHeader className="pb-2">
        <CardTitle>Strategies</CardTitle>
        <CardDescription>
          In use: <strong className="text-foreground">{selected.name}</strong>{" "}
          (<span className="tnum">{selected.total}/100</span>). Automatic runs are paper trades
          only — no real orders. A high score means the evidence base is stronger. It never
          means “this will win”.
          <span aria-live="polite">{isFetching ? " Refreshing…" : ""}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <ErrorBanner
            message={`Strategies could not be refreshed: ${friendlyError(error, "the strategy list could not be reloaded.")} The list below is the last one loaded and may be stale.`}
            onRetry={() => refetch()}
          />
        )}
        {select.isError && (
          <ErrorBanner
            message={`That strategy was not saved: ${friendlyError(select.error, "the change could not be saved. The previous strategy is still in use.")}`}
            onRetry={pendingId ? undefined : () => select.reset()}
            retryLabel="Dismiss"
          />
        )}
        <p aria-live="polite" className="sr-only">
          {select.isPending
            ? "Saving your strategy choice…"
            : select.isSuccess
              ? `${selected.name} is now the selected strategy. Automatic runs stay paper only.`
              : ""}
        </p>
        <ul className="space-y-2">
          {data.strategies.map((s) => {
            const isSel = s.id === selectedId;
            const open = openId === s.id;
            const detailId = `strategy-${s.id}-detail`;
            return (
              <li
                key={s.id}
                className={`rounded-lg border px-3 py-2.5 motion-safe:transition-colors ${isSel ? "border-accent bg-accent/5 shadow-[inset_3px_0_0_var(--accent)]" : ""}`}
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-40">
                    <div className="truncate font-medium" title={s.name}>{s.name}</div>
                    <div className="truncate text-xs text-muted-foreground" title={`${s.family} · ${s.universe}`}>
                      {s.family} · {s.universe}
                    </div>
                  </div>
                  <div className="text-right" role="img" aria-label={`Evidence score ${s.total} out of 100`}>
                    <div className="tnum text-xl font-bold leading-none" aria-hidden="true">
                      {s.total}<span className="text-xs font-medium text-muted-foreground">/100</span>
                    </div>
                    <div className="mt-0.5 text-[11px] leading-none text-muted-foreground" aria-hidden="true">evidence score</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isSel ? (
                      <Badge variant="up" className="min-h-8 px-2.5">
                        <Check className="mr-1 size-3.5" aria-hidden="true" />Selected
                      </Badge>
                    ) : (
                      <Button
                        size="sm"
                        className="min-h-11 px-3"
                        variant="outline"
                        disabled={select.isPending}
                        aria-label={`Choose ${s.name} as the strategy`}
                        onClick={() => select.mutate(s.id)}
                      >
                        {pendingId === s.id ? "Choosing…" : "Choose"}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      className="min-h-11 min-w-11"
                      variant="ghost"
                      aria-expanded={open}
                      aria-controls={detailId}
                      aria-label={open ? `Hide ${s.name} score breakdown` : `Show ${s.name} score breakdown`}
                      onClick={() => setOpenId(open ? null : s.id)}
                    >
                      <ChevronDown
                        aria-hidden="true"
                        className={`size-4 motion-safe:transition-transform motion-safe:duration-200 ${open ? "rotate-180" : ""}`}
                      />
                    </Button>
                  </div>
                </div>
                {open && (
                  <div id={detailId} className="mt-3 space-y-3 border-t pt-3 text-sm">
                    <p className="text-muted-foreground">{s.description}</p>
                    <dl className="grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
                      {s.breakdown.map((b) => (
                        <div key={b.key} className="flex items-center gap-2">
                          <dt className="min-w-0 flex-1 truncate text-muted-foreground" title={b.label}>{b.label}</dt>
                          <dd className="flex items-center gap-2">
                            <span aria-hidden="true" className="h-1.5 w-14 overflow-hidden rounded-full bg-secondary">
                              <span
                                className="block h-full rounded-full bg-accent"
                                style={{ width: `${Math.max(0, Math.min(10, b.score)) * 10}%` }}
                              />
                            </span>
                            <span className="tnum w-9 text-right font-medium">{b.score}/10</span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <p><strong>Evidence:</strong> {s.evidence}</p>
                    <p className="flex gap-1.5">
                      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
                      <span><strong>Why this can fail:</strong> {s.failureModes}</span>
                    </p>
                    <p className="text-muted-foreground"><strong className="text-foreground">Costs:</strong> {s.costNote}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">{data.research}</p>
      </CardContent>
    </Card>
  );
}

export function MomentumBars({ rows }: { rows: import("@/lib/types").ScanRow[] }) {
  const top = rows.slice(0, 5);
  // Weakest comes from beyond the strongest five, so a short scan never
  // lists the same symbol as both strongest and weakest.
  const bottom = rows.slice(Math.max(top.length, rows.length - 5)).reverse();
  // Normalise to the largest shown magnitude so bar lengths compare honestly
  // instead of saturating at 100% for every strong mover.
  // Missing momentum is unknown, never 0%: it gets no bar, no arrow, no
  // up/down colour, and does not set the scale for the rows that have data.
  const known = [...top, ...bottom].flatMap((r) => (r.momentumPct == null ? [] : [Math.abs(r.momentumPct)]));
  const maxAbs = Math.max(1, ...known);
  const bar = (r: import("@/lib/types").ScanRow) => {
    const pct = r.momentumPct;
    const up = pct != null && pct > 0;
    return (
      <li key={r.ticker} className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-2 text-sm">
        <span className="truncate font-medium" title={r.ticker}>{r.ticker}</span>
        <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
          {pct != null && (
            <span
              className={`block h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300 ${pct === 0 ? "bg-muted-foreground" : up ? "bg-up" : "bg-down"}`}
              style={{ width: `${(Math.abs(pct) / maxAbs) * 100}%` }}
            />
          )}
        </span>
        <span className={`tnum text-right font-medium ${pct == null || pct === 0 ? "text-muted-foreground" : up ? "text-up" : "text-down"}`}>
          {pct == null ? (
            <><span className="sr-only">momentum unknown, </span>—</>
          ) : (<>
            {pct !== 0 && (up
              ? <ArrowUpRight className="mr-0.5 inline size-3.5 align-[-2px]" aria-hidden="true" />
              : <ArrowDownRight className="mr-0.5 inline size-3.5 align-[-2px]" aria-hidden="true" />)}
            <span className="sr-only">{pct === 0 ? "unchanged " : up ? "up " : "down "}</span>
            {fmtPct(pct)}
          </>)}
        </span>
      </li>
    );
  };
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle>Momentum, strongest and weakest</CardTitle>
        <CardDescription>
          12m return minus 1m return. Momentum describes the trend that already happened. It
          does not predict what happens next.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length === 0 ? (
          <EmptyState title="No momentum rows yet">The latest scan returned no priced symbols, so there is nothing to rank. Missing momentum is shown as “—”. It is never shown as 0%.</EmptyState>
        ) : (<>
          <section aria-label="Strongest momentum">
            <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Strongest</h3>
            <ul className="space-y-1">{top.map(bar)}</ul>
          </section>
          {bottom.length > 0 && (
            <section aria-label="Weakest momentum">
              <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Weakest</h3>
              <ul className="space-y-1">{bottom.map(bar)}</ul>
            </section>
          )}
          {known.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Bars scale to <span className="tnum">{fmtPct(maxAbs).replace("+", "±")}</span> (the
              largest move shown, or ±1.00% if every move is smaller), so lengths compare
              across both lists.
            </p>
          )}
        </>)}
      </CardContent>
    </Card>
  );
}
