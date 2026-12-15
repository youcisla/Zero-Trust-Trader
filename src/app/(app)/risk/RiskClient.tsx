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
import { validatedConnectionAccount } from "@/lib/connection-account";
import { ErrorBanner } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { StatusPill } from "@/components/ui/status-pill";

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
    <div className="space-y-8">
      <PageHeader
        title="Safety"
        description="The controls that can say no, and a record of the activity the app has logged. The emergency stop (kill-switch) disables paper trading too, and the risk check can block every suggestion on its own."
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <StatusPill tone={killSwitch === true ? "warn" : "neutral"}>
              Kill-switch:{" "}
              {killSwitch === null
                ? status || statusError
                  ? "unknown"
                  : "checking…"
                : `${killSwitch ? "ON" : "OFF"}${statusStale ? " (last known)" : ""}`}
            </StatusPill>
            <StatusPill tone={liveTrading === true ? "warn" : "neutral"}>
              Live trading:{" "}
              {liveTrading === null
                ? status || statusError
                  ? "unknown"
                  : "checking…"
                : `${liveTrading ? "reported ON" : "OFF"}${statusStale ? " (last known)" : ""}`}
            </StatusPill>
            <span>Paper trading · no real orders. Not financial advice. You can lose money.</span>
          </span>
        }
      />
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
      <section aria-labelledby="safety-controls">
        <SectionHeader
          id="safety-controls"
          title="Controls"
          description="The emergency stop and the limits that can block a suggestion."
        />
        <RiskPanel />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="safety-activity">
          <SectionHeader
            id="safety-activity"
            title="Activity"
            description="What the app has logged, newest first."
          />
          <ActivityFeed />
        </section>
        {/* A mismatched status is not dressed up as ready: the checklist
            reads unknown. A stale status stays visible under the
            last-known banner above, and its error is no longer hidden. */}
        <section aria-labelledby="safety-gates">
          <SectionHeader
            id="safety-gates"
            title="Gates"
            description="Setup checks and AI readiness behind every decision."
          />
          <SetupChecklist
            status={statusMismatch ? undefined : status}
            statusError={statusMismatch ? new Error("account mismatch") : statusError}
          />
        </section>
      </div>
      <section aria-labelledby="safety-evidence">
        <SectionHeader
          id="safety-evidence"
          title="Track record"
          description="Decisions are only useful if they are measured honestly, including NO_TRADE decisions."
        />
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          Sample size comes first, and no claim should be made without recorded decisions.
        </p>
        <Link href="/evidence" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Open the Track record page →
        </Link>
      </section>
    </div>
  );
}
