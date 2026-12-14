"use client";

// Risk & audit: everything that can say "no", plus the audit trail.
// Reads the shell's ["status"] cache entry for the setup checklist —
// no second poller. Status-derived state is qualified with its
// freshness: a retained read after a failed refetch (or an old read)
// is last known/stale, a failed first read is unknown, and an account
// mismatch is an error with no Real/Demo label guessed.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, type StatusResponse } from "@/lib/client";
import { ActivityFeed, RiskPanel } from "@/components/RiskActivity";
import { SetupChecklist } from "@/components/SetupChecklist";
import { validatedConnectionAccount } from "@/components/JourneyBar";
import { ErrorBanner } from "@/components/ui/states";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function RiskClient() {
  const {
    data: status,
    error: statusError,
    refetch: refetchStatus,
    dataUpdatedAt: statusAt,
  } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
  });
  const [now, setNow] = useState(() => Date.now());
  // Tick so the status qualification can go stale honestly between polls.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  const { mismatch: statusMismatch } = validatedConnectionAccount(status);
  // Fresh means a recent successful read. A failed refetch makes the
  // retained status last-known/stale at once, not at the 90s mark.
  const statusFresh = Boolean(status) && !statusError && statusAt > 0 && now - statusAt < 90_000;
  const statusStale = Boolean(status) && !statusFresh;
  const liveTrading =
    typeof status?.live_trading_enabled === "boolean" ? status.live_trading_enabled : null;
  const killSwitch =
    typeof status?.risk?.killSwitch === "boolean" ? status.risk.killSwitch : null;

  return (
    <>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Risk &amp; audit</p>
        <h1 className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl">Safety first: what can say no here?</h1>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          The controls that can say no, and a record of the activity the app has logged. The
          emergency stop (kill-switch) disables paper trading too, and the risk check can block
          every suggestion on its own.
        </p>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          <strong className="font-medium text-foreground">Next:</strong> check the emergency
          stop and setup below. If either looks wrong, do not trade until it is sorted.
        </p>
      </div>
      {statusMismatch ? (
        <ErrorBanner
          message="Account mismatch: the status check did not return one consistent Real or Demo account, so connection and setup state below are unknown and no Real/Demo label is guessed. Sign in again if this persists."
          onRetry={() => refetchStatus()}
        />
      ) : !status && statusError ? (
        <ErrorBanner
          message="Status could not be loaded, so connection, emergency-stop, AI and live-trading state are unknown right now — none of them is assumed OFF or ready."
          onRetry={() => refetchStatus()}
        />
      ) : statusStale ? (
        <p className="rounded-lg border border-warn/40 bg-warn/5 p-4 text-sm leading-6" role="status">
          Status below is last known and may be stale
          {statusAt > 0 ? ` (last successful check ${new Date(statusAt).toLocaleTimeString()})` : ""}
          {statusError ? " — the latest status check failed" : " — the last status check is not fresh"}.
          That includes the emergency stop
          {killSwitch === null ? " (unknown)" : killSwitch ? " (last known ON)" : " (last known OFF)"},
          AI readiness and live trading
          {liveTrading === null
            ? " (unknown)"
            : liveTrading
              ? " (last known reported ON — do not trade)"
              : " (last known OFF)"}
          . None of it is a current check.
        </p>
      ) : status && liveTrading === true ? (
        <ErrorBanner
          message="Live trading is reported ON by the status check, which this app must never do. Do not trade; review the risk controls below."
          onRetry={() => refetchStatus()}
        />
      ) : null}
      <RiskPanel />
      <div className="grid gap-4 lg:grid-cols-2">
        <ActivityFeed />
        {/* A mismatched status is not dressed up as ready: the checklist
            reads unknown. A stale status stays visible under the
            last-known banner above, and its error is no longer hidden. */}
        <SetupChecklist
          status={statusMismatch ? undefined : status}
          statusError={statusMismatch ? new Error("account mismatch") : statusError}
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Evidence</CardTitle>
          <CardDescription>
            Decisions are only useful if they are measured honestly, including NO_TRADE decisions.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          <p className="max-w-prose leading-6 text-muted-foreground">
            Sample size comes first, and no claim should be made without recorded decisions.
          </p>
          <Link href="/evidence" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Open the Evidence page →
          </Link>
        </CardContent>
      </Card>
    </>
  );
}
