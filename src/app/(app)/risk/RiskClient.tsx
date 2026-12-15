"use client";

// Risk & audit: everything that can say "no", plus the audit trail.
// Reads the shell's ["status"] cache entry for the setup checklist —
// no second poller. Status-derived state is qualified with its
// freshness: a retained read after a failed refetch (or an old read)
// is last known/stale, a failed first read is unknown, and an account
// mismatch is an error with no Real/Demo label guessed.
import { useEffect, useState } from "react";
import { ProviderCheck } from "@/components/ProviderCheck";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, type StatusResponse } from "@/lib/client";
import { ActivityFeed, RiskPanel } from "@/components/RiskActivity";
import { SetupChecklist } from "@/components/SetupChecklist";
import { validatedConnectionAccount } from "@/lib/connection-account";
import { ErrorBanner } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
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
    <div className="space-y-4">
      <PageHeader
        title="Risk & audit"
        description="The emergency stop (kill-switch) disables paper trading too, and the risk check can block every suggestion on its own."
        actions={<button className="min-h-11 border px-4 text-sm" onClick={() => refetchStatus()}>Refresh status</button>}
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
      <nav className="flex flex-wrap gap-x-6 border-b text-sm" aria-label="Risk workspace">
        <a href="#risk" className="py-3">Emergency stop</a>
        <a href="#activity" className="py-3">Audit log</a>
        <a href="#setup-checks" className="py-3">Setup</a>
        <Link href="/evidence" className="py-3 text-accent">Track record</Link>
        {statusAt > 0 && <span className="py-3 text-muted-foreground sm:ml-auto">Status read {new Date(statusAt).toLocaleString()}</span>}
      </nav>
      <RiskPanel />
      <ProviderCheck />
      <div className="grid items-start gap-5 border-t pt-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]">
        <ActivityFeed />
        <section id="setup-checks" className="min-w-0 scroll-mt-24 xl:border-l xl:pl-5" aria-label="Setup and AI readiness">
          <SetupChecklist
            status={statusMismatch ? undefined : status}
            statusError={statusMismatch ? new Error("account mismatch") : statusError}
          />
        </section>
      </div>
    </div>
  );
}
