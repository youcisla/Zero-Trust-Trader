"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, OctagonX, ShieldCheck } from "lucide-react";
import { api } from "@/lib/client";
import type { ActivityEntry } from "@/lib/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export function RiskPanel() {
  const qc = useQueryClient();
  const { data } = useQuery({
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
          Daily loss limit −{risk?.dailyLossLimitPct ?? 3}% · max paper position €{risk?.maxPositionEur ?? 50}.
          The kill-switch disables paper trading too. Risk has the final veto — no agent can override it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        <Badge variant={risk?.killSwitch ? "down" : "up"}>
          Kill-switch: {risk?.killSwitch ? "ON — trading disabled" : "OFF"}
        </Badge>
        {risk?.killSwitch && <span className="text-sm text-muted-foreground">{risk.killSwitchReason}</span>}
        <Button
          variant={risk?.killSwitch ? "default" : "destructive"}
          size="sm"
          disabled={toggle.isPending || !risk}
          onClick={() => toggle.mutate(!risk?.killSwitch)}
        >
          <OctagonX /> {risk?.killSwitch ? "Turn kill-switch OFF" : "Turn kill-switch ON"}
        </Button>
      </CardContent>
    </Card>
  );
}

export function ActivityFeed() {
  const { data, isLoading, error } = useQuery({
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
          Every scan, decision, trade and risk change, newest first. A decision can be replayed from this log alone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {isLoading && <p className="text-muted-foreground">Loading…</p>}
        {error && <p className="text-destructive">Activity unavailable: {String(error)}</p>}
        {data?.activity.length === 0 && (
          <p className="text-muted-foreground">Nothing yet. Ask the AI about a ticker or record a paper trade and it will appear here.</p>
        )}
        {data?.activity.slice(0, 12).map((a, i) => (
          <div key={`${a.ts}-${i}`} className="flex gap-2">
            <span className="shrink-0 text-muted-foreground tnum">{new Date(a.ts).toLocaleTimeString()}</span>
            <span><strong className="capitalize">{a.kind}:</strong> {a.message}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
