"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OctagonX } from "lucide-react";
import { api } from "@/lib/client";
import type { ActivityEntry } from "@/lib/types";
import { Card, CardContent } from "./ui/card";
import { Button } from "./ui/button";
import { friendlyError } from "./format";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";
import { Skeleton } from "./ui/skeleton";
import { SectionHeader } from "./ui/section-header";
import { Stat } from "./ui/stat";
import { StatusPill } from "./ui/status-pill";

type RiskState = {
  killSwitch: boolean;
  killSwitchReason: string;
  dailyLossLimitPct: number;
  maxPositionEur: number;
};

export function RiskPanel() {
  const qc = useQueryClient();
  const { data, error: riskError, refetch, isFetching } = useQuery({
    queryKey: ["risk"],
    queryFn: () => api<{ risk: RiskState }>("/api/risk"),
    refetchInterval: 30_000,
  });
  // Turning the kill-switch ON is the safe direction, so it happens at
  // once. Turning it OFF lets paper trading run again, so that asks first.
  const [confirmingOff, setConfirmingOff] = useState(false);
  // The confirm panel replaces the trigger button, so closing it must
  // hand focus back to that button instead of dropping it on <body>.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef(false);
  const closeConfirm = () => {
    returnFocusRef.current = true;
    setConfirmingOff(false);
  };
  useEffect(() => {
    if (!confirmingOff && returnFocusRef.current) {
      returnFocusRef.current = false;
      triggerRef.current?.focus();
    }
  }, [confirmingOff]);
  const toggle = useMutation({
    mutationFn: (on: boolean) =>
      api("/api/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kill_switch: on, reason: on ? "Manual stop from the dashboard" : "" }),
      }),
    onSuccess: () => {
      // Confirmed from the panel: focus returns to the trigger button
      // (whose label now reads the new state) once the panel closes.
      if (confirmingOff) returnFocusRef.current = true;
      setConfirmingOff(false);
      qc.invalidateQueries({ queryKey: ["risk"] });
      qc.invalidateQueries({ queryKey: ["status"] });
      qc.invalidateQueries({ queryKey: ["activity"] });
    },
  });
  const risk = data?.risk;
  // If the switch is turned off elsewhere, a stale confirmation panel
  // must not reappear the next time it is turned on.
  if (risk && !risk.killSwitch && confirmingOff) setConfirmingOff(false);
  return (
    <Card id="risk">
      <CardContent className="space-y-5 p-panel">
        <section aria-labelledby="kill-switch-heading" className="space-y-4">
          <SectionHeader
            id="kill-switch-heading"
            title="Risk — kill-switch"
            description={"Paper trading · no real orders. The kill-switch disables paper trading too. Risk has the final veto — no agent can override it. With the kill-switch on, or a position over the max below, the answer is NO_TRADE."}
          />
          {/* The pill sits in the same place in every state. Unknown is
              labelled unknown, never dressed up as OFF or as checking. */}
          <div className="flex flex-wrap items-center gap-3">
            <StatusPill tone={!risk ? "neutral" : risk.killSwitch ? "warn" : "neutral"}>
              Kill-switch:{" "}
              {!risk
                ? riskError
                  ? "Unknown"
                  : "Checking…"
                : risk.killSwitch
                  ? "ON — trading disabled"
                  : "OFF"}
            </StatusPill>
            {risk && (
              <p className="min-w-0 flex-1 text-sm leading-6 text-muted-foreground" aria-live="polite">
                {risk.killSwitch
                  ? `Paper trading is stopped${risk.killSwitchReason ? ` (${risk.killSwitchReason})` : ""}. Decisions still run, but every BUY is vetoed.`
                  : "Paper trading can run, inside the limits below. Real money is never touched from here."}
              </p>
            )}
          </div>
          {!risk && !riskError && (
            <LoadingState label="Checking risk limits…">
              <Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" />
            </LoadingState>
          )}
          {riskError && (
            <ErrorBanner
              message={`Risk limits could not be loaded: ${friendlyError(riskError, "the risk check failed.")} ${risk ? "The limits below are the last ones loaded and may be stale." : "Their state is unknown, so nothing here guesses it, and the kill-switch cannot be changed until the check succeeds."}`}
              onRetry={() => refetch()}
              retryLabel={isFetching ? "Trying again…" : "Try again"}
            />
          )}
          {risk && (
            <>
              {confirmingOff && risk.killSwitch ? (
              <div
                className="rounded-lg border border-warn/50 bg-warn/5 p-4 text-sm leading-6"
                role="group"
                aria-label="Confirm turning the kill-switch off"
                onKeyDown={(e) => {
                  if (e.key === "Escape" && !toggle.isPending) closeConfirm();
                }}
              >
                <p>
                  Turn the kill-switch off? Paper trading can run again, inside the limits above.
                  Still no real orders.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    className="min-h-11"
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(false)}
                  >
                    {toggle.isPending ? "Turning off…" : "Yes, turn it off"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    autoFocus
                    disabled={toggle.isPending}
                    onClick={closeConfirm}
                  >
                    Keep it on
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                ref={triggerRef}
                variant={risk.killSwitch ? "outline" : "destructive"}
                size="sm"
                className="min-h-11"
                disabled={toggle.isPending || !risk}
                aria-describedby="kill-switch-note"
                onClick={() => (risk.killSwitch ? setConfirmingOff(true) : toggle.mutate(true))}
              >
                <OctagonX aria-hidden="true" />{" "}
                {toggle.isPending
                  ? "Turning on…"
                  : risk.killSwitch
                    ? "Turn kill-switch OFF"
                    : "Turn kill-switch ON"}
              </Button>
            )}
            <p id="kill-switch-note" className="text-data leading-5 text-muted-foreground">
              {risk.killSwitch
                ? "Turning it off asks for confirmation first."
                : "Turning it on stops paper trading straight away. You can turn it back off here."}
            </p>
          </>
        )}
        {toggle.isError && (
          <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm leading-6" role="alert">
            {friendlyError(toggle.error, "The kill-switch could not be changed. You may need to sign in with eToro first.")}
          </p>
        )}
        </section>
        {risk && (
          <section aria-labelledby="risk-limits-heading" className="space-y-4 border-t border-border pt-5">
            <SectionHeader
              id="risk-limits-heading"
              title="Limits"
              description="Hard limits on paper trading. Both are checked before a suggestion becomes a paper trade."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Stat
                label="Daily loss limit"
                value={`−${risk.dailyLossLimitPct}%`}
                hint="Stated, not yet enforced: there is no server-side paper P&L to measure it against, so this limit alone does not stop buys today."
              />
              <Stat
                label="Max paper position"
                value={risk.maxPositionEur.toLocaleString(undefined, { style: "currency", currency: "EUR", maximumFractionDigits: 0 })}
                hint="Enforced: a paper position larger than this is vetoed, whatever the AI votes say."
              />
            </div>
          </section>
        )}
      </CardContent>
    </Card>
  );
}

export function ActivityFeed() {
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["activity"],
    queryFn: () => api<{ activity: ActivityEntry[]; count: number; note?: string }>("/api/activity"),
    refetchInterval: 30_000,
  });
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(12);
  const term = search.trim().toLowerCase();
  const matches = data?.activity.filter(a => !term || (a.kind + " " + a.message).toLowerCase().includes(term)) ?? [];
  const shown = matches.slice(0, limit);
  const total = data?.count ?? data?.activity.length ?? 0;
  return (
    <Card id="activity">
      <CardContent className="space-y-3 p-panel text-sm">
        <SectionHeader
          className="mb-0"
          title="Activity — audit log"
          description={
            <>
              Recent events on this server instance, newest first. Details require the configured operator account.{isFetching && !isLoading ? " Refreshing…" : ""}
            </>
          }
        />
        {isLoading && <LoadingState label="Loading activity…" />}
        {error && (
          <ErrorBanner
            message={`Activity unavailable: ${friendlyError(error, "the activity log could not be loaded. It retries automatically.")}${data ? " Entries below are the last loaded log and may be stale." : ""}`}
            onRetry={() => refetch()} />
        )}
        {data?.note && <p className="text-muted-foreground">{data.note}</p>}
        {!data?.note && data?.activity.length === 0 && (
          <EmptyState title="No activity yet">
            Ask the AI about a ticker or record a paper trade and it will appear here, with the
            reason behind it.
          </EmptyState>
        )}
        {!data?.note && total > 0 && (
          <label className="block space-y-1">
            <span>Search activity</span>
            <input type="search" className="block min-h-11 w-full rounded-md border bg-background px-3"
              value={search} onChange={event => { setSearch(event.target.value); setLimit(12); }} />
            <span role="status" className="text-xs text-muted-foreground">{matches.length} of {total} entries match</span>
          </label>
        )}
        {shown.length > 0 && (
          <>
            <ol className="divide-y">
              {shown.map((a, i) => (
                <li key={`${a.ts}-${i}`} className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-3">
                  <time dateTime={a.ts} className="tnum shrink-0 text-data leading-6 text-muted-foreground sm:w-40">
                    {new Date(a.ts).toLocaleString()}
                  </time>
                  <span className="min-w-0 break-words leading-6">
                    <strong className="font-medium capitalize">{a.kind}:</strong> {a.message}
                  </span>
                </li>
              ))}
            </ol>
            {matches.length > shown.length && (
              <p className="tnum text-data leading-5 text-muted-foreground">
                Showing the newest {shown.length} of {matches.length} entries.{" "}
                <button className="min-h-11 underline" onClick={() => setLimit(limit + 12)}>Show more</button>
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
