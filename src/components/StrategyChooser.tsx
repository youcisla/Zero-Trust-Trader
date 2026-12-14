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
  if (error || !data) return (
    <Card><CardContent className="p-5">
      <ErrorBanner message={`Strategies unavailable: ${friendlyError(error, "the strategy list could not be loaded. It retries automatically.")}`} onRetry={() => refetch()} />
    </CardContent></Card>
  );
  if (data.strategies.length === 0) return (
    <Card><CardContent className="p-5">
      <EmptyState title="No strategies returned">The strategy list came back empty, so there is nothing to choose. No default is invented.</EmptyState>
    </CardContent></Card>
  );

  const selectedId = strategyId ?? data.default_id;
  const selected = data.strategies.find((s) => s.id === selectedId) ?? data.strategies[0];

  return (
    <Card id="strategies">
      <CardHeader>
        <CardTitle>Strategy — choose one, see the full score</CardTitle>
        <CardDescription>
          Default: <strong>{selected.name}</strong> ({selected.total}/100). Automatic runs are paper trades only — no real orders.
          A high score means the evidence base is stronger — never “this will win”.{isFetching ? " Refreshing…" : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {data.strategies.map((s) => {
          const isSel = s.id === selectedId;
          const open = openId === s.id;
          return (
            <div key={s.id} className={`rounded-lg border p-3 ${isSel ? "border-accent bg-accent/5" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium">{s.name}</div>
                  <div className="text-xs text-muted-foreground">{s.family} · {s.universe}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="tnum text-lg font-bold">{s.total}<span className="text-xs text-muted-foreground">/100</span></span>
                  {isSel ? <Badge variant="up"><Check className="mr-1 size-3" />Selected</Badge> : (
                    <Button size="sm" className="min-h-11" variant="outline" disabled={select.isPending} onClick={() => select.mutate(s.id)}>
                      Choose
                    </Button>
                  )}
                  <Button size="sm" className="min-h-11 min-w-11" variant="ghost" aria-expanded={open} aria-label={open ? `Hide ${s.name} score breakdown` : `Show ${s.name} score breakdown`} onClick={() => setOpenId(open ? null : s.id)}>
                    <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
                  </Button>
                </div>
              </div>
              {open && (
                <div className="mt-3 space-y-2 text-sm">
                  <p className="text-muted-foreground">{s.description}</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {s.breakdown.map((b) => (
                      <div key={b.key} className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{b.label}</span>
                        <span className="tnum font-medium">{b.score}/10</span>
                      </div>
                    ))}
                  </div>
                  <p><strong>Evidence:</strong> {s.evidence}</p>
                  <p className="flex gap-1.5"><ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" /><span><strong>Why this can fail:</strong> {s.failureModes}</span></p>
                  <p className="text-muted-foreground"><strong>Costs:</strong> {s.costNote}</p>
                </div>
              )}
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">{data.research}</p>
      </CardContent>
    </Card>
  );
}

export function MomentumBars({ rows }: { rows: import("@/lib/types").ScanRow[] }) {
  const top = rows.slice(0, 5);
  const bottom = rows.slice(-5).reverse();
  // Normalise to the largest shown magnitude so bar lengths compare honestly
  // instead of saturating at 100% for every strong mover.
  // Missing momentum is unknown, never 0%: it gets no bar, no arrow, no
  // up/down colour, and does not set the scale for the rows that have data.
  const known = [...top, ...bottom].flatMap((r) => (r.momentumPct == null ? [] : [Math.abs(r.momentumPct)]));
  const maxAbs = Math.max(1, ...known);
  const bar = (r: import("@/lib/types").ScanRow) => {
    const pct = r.momentumPct;
    const up = pct != null && pct >= 0;
    return (
      <div key={r.ticker} className="flex items-center gap-2 text-sm">
        <span className="w-20 font-medium">{r.ticker}</span>
        <div className="h-2.5 flex-1 rounded bg-secondary">
          {pct != null && (
            <div
              aria-hidden="true"
              className={`h-2.5 rounded ${up ? "bg-up" : "bg-down"}`}
              style={{ width: `${(Math.abs(pct) / maxAbs) * 100}%` }}
            />
          )}
        </div>
        <span className={`tnum w-20 text-right font-medium ${pct == null ? "text-muted-foreground" : up ? "text-up" : "text-down"}`}>
          {pct == null ? "—" : (<>
            {up ? <ArrowUpRight className="mr-0.5 inline size-3" aria-label="up" /> : <ArrowDownRight className="mr-0.5 inline size-3" aria-label="down" />}
            {fmtPct(pct)}
          </>)}
        </span>
      </div>
    );
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Momentum, strongest and weakest</CardTitle>
        <CardDescription>12m return minus 1m return. Momentum describes the trend that already happened. It does not predict what happens next.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.length === 0 ? (
          <EmptyState title="No momentum rows yet">The latest scan returned no priced symbols, so there is nothing to rank. Missing momentum is shown as “—”. It is never shown as 0%.</EmptyState>
        ) : (<>
        {top.map(bar)}
        <div className="pt-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Weakest</div>
        {bottom.map(bar)}
        </>)}
      </CardContent>
    </Card>
  );
}
