"use client";

// Risk & audit: everything that can say "no", plus the audit trail.
// Reads the shell's ["status"] cache entry for the setup checklist —
// no second poller.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, type StatusResponse } from "@/lib/client";
import { ActivityFeed, RiskPanel } from "@/components/RiskActivity";
import { SetupChecklist } from "@/components/SetupChecklist";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function RiskClient() {
  const { data: status, error: statusError } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
  });

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Risk &amp; audit</h1>
        <p className="text-sm text-muted-foreground">
          What stops you losing money, and what the bot has actually done. The emergency stop
          (kill-switch) disables paper trading too, and the risk check can block every suggestion
          on its own.
        </p>
      </div>
      <RiskPanel />
      <div className="grid gap-4 lg:grid-cols-2">
        <ActivityFeed />
        <SetupChecklist status={status} statusError={status ? undefined : statusError} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Evidence</CardTitle>
          <CardDescription>
            Decisions are only useful if they are measured honestly, including every NO_TRADE.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          <Link href="/evidence" className="underline underline-offset-4">
            Open the Evidence page. Sample size comes first, and no claim is made without recorded decisions →
          </Link>
        </CardContent>
      </Card>
    </>
  );
}
