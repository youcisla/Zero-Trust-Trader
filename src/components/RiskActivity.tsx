"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, OctagonX, ShieldCheck } from "lucide-react";
import { api } from "@/lib/client";
import type { ActivityEntry } from "@/lib/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { friendlyError } from "./format";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";

export function RiskPanel() {
  const qc = useQueryClient();
  const { data, error: riskError } = useQuery({
    queryKey: ["risk"],
    queryFn: () => api<{ risk: { killSwitch: boolean; killSwitchReason: string; dailyLossLimitPct: number; maxPositionEur: number } }>("/api/risk"),
    refetchInterval: 30_000,
  });
  const toggle = useMutation({
    mutationFn: (on: boolean) =>
      api("/api/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kill_switch: on, reason: on ? "Manual stop from the dashboard" : "" }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["risk"] });
      qc.invalidateQueries({ queryKey: ["status"] });
      qc.invalidateQueries({ queryKey: ["activity"] });
    },
  });
  const risk = data?.risk;
  return (
    <Card id="risk">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-5" /> Risk — kill-switch
        </CardTitle>
        <CardDescription>
          {risk
            ? `Daily loss limit −${risk.dailyLossLimitPct}% · max paper position €${risk.maxPositionEur}. `
            : riskError
              ? "Risk limits could not be loaded. Their state is unknown, so the app does not guess it. "
              : "Checking risk limits… "}
          The kill-switch disables paper trading too. Risk has the final veto — no agent can override it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        <Badge variant={!risk ? "secondary" : risk.killSwitch ? "down" : "up"}>
          Kill-switch: {!risk ? "Checking…" : risk.killSwitch ? "ON — trading disabled" : "OFF"}
        </Badge>
        {risk?.killSwitch && <span className="text-sm text-muted-foreground">{risk.killSwitchReason}</span>}
        <Button
          variant={risk?.killSwitch ? "default" : "destructive"}
          size="sm"
          className="min-h-11"
          disabled={toggle.isPending || !risk}
          onClick={() => toggle.mutate(!risk?.killSwitch)}
        >
          <OctagonX /> {!risk ? "Checking…" : risk.killSwitch ? "Turn kill-switch OFF" : "Turn kill-switch ON"}
        </Button>
        {toggle.isError && (
          <p className="w-full text-sm text-destructive" role="alert">
            {friendlyError(toggle.error, "The kill-switch could not be changed. You may need to sign in with eToro first.")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function ActivityFeed() {
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["activity"],
    queryFn: () => api<{ activity: ActivityEntry[]; count: number }>("/api/activity"),
    refetchInterval: 30_000,
  });
  return (
    <Card id="activity">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Activity className="size-5" /> Activity — audit log
        </CardTitle>
        <CardDescription>
          Every scan, decision, trade and risk change, newest first. A decision can be replayed from this log alone.{isFetching && !isLoading ? " Refreshing…" : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {isLoading && <LoadingState label="Loading activity…" />}
        {error && (
          <ErrorBanner
            message={`Activity unavailable: ${friendlyError(error, "the activity log could not be loaded. It retries automatically.")}${data ? " Entries below are the last loaded log and may be stale." : ""}`}
            onRetry={() => refetch()} />
        )}
        {data?.activity.length === 0 && (
          <EmptyState title="No activity yet">Ask the AI about a ticker or record a paper trade and it will appear here.</EmptyState>
        )}
        {data?.activity.slice(0, 12).map((a, i) => (
          <div key={`${a.ts}-${i}`} className="flex gap-2">
            <time dateTime={a.ts} className="shrink-0 text-muted-foreground tnum">{new Date(a.ts).toLocaleString()}</time>
            <span><strong className="capitalize">{a.kind}:</strong> {a.message}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
