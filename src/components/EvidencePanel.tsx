"use client";

// Evidence panel (measurement ledger). Plain language, honest empty /
// n-too-small states, no profit theatre: counts and calibration only
// until n>=50 resolved rows. A (pages/shell) routes /evidence to this.
// Data: GET /api/ledger/evidence (public summary, no account data).
// Export + outcome marking need a signed-in session (server enforces).

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FlaskConical, RefreshCw } from "lucide-react";
import { api } from "@/lib/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { friendlyError } from "./format";

type EvidenceResponse = {
  store: {
    mode: "durable" | "ephemeral";
    configured: boolean;
    env_source?: "upstash" | "kv" | null;
    config_error: string | null;
    instance_id: string;
    since: string;
    dropped_decisions: number;
    note: string;
  };
  evidence: {
    n_decisions: number;
    n_buy: number;
    n_no_trade: number;
    n_deterministic_pass: number;
    n_outcomes: number;
    top_failed_gates: { gate: string; n: number }[];
    ablation: {
      note: string;
      counts: {
        gates_only_buy: number;
        gates_deepseek_buy: number;
        gates_jev_buy: number;
        full_buy: number;
      };
      resolved_21d: { n: number };
    };
    jev: {
      n_resolved: number;
      brier: number | null;
      base_rate: number | null;
      brier_skill_vs_base_rate: number | null;
    };
    enough_evidence: boolean;
    claim: string;
  };
  note: string;
  as_of: string;
};

const GATE_LABEL: Record<string, string> = {
  scan: "Price trend",
  fundamentals: "Company financial health",
  news: "News",
  risk: "Risk limits",
  investability: "Measured-only instrument",
  cost: "Estimated costs too high / unknown",
  deepseek: "DeepSeek vote",
  jev: "Jev probability",
  ledger_write_failed: "Ledger write failed",
  risk_concentration: "Concentration / correlation risk",
  risk_state_durability: "Risk state durability",
  risk_recheck: "Risk recheck",
};

/** "12 of 40 (30%)" — every count that has a denominator shows it
 *  (UX-09); counts without a known denominator stay bare, never faked. */
function ofTotal(n: number, total: number): string {
  if (total <= 0) return `${n} of ${total}`;
  return `${n} of ${total} (${Math.round((n / total) * 100)}%)`;
}

function formatAsOf(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString();
}

function Skeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading evidence">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-10 rounded-lg bg-muted motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

export function EvidencePanel() {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["ledger-evidence"],
    queryFn: () => api<EvidenceResponse>("/api/ledger/evidence"),
    refetchInterval: 60_000,
  });
  const mark = useMutation({
    mutationFn: () =>
      api<{ marked: number; skipped_not_due: number }>("/api/ledger/mark-outcomes", {
        method: "POST",
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ledger-evidence"] }),
  });

  const ev = q.data?.evidence;
  const store = q.data?.store;
  const asOf = formatAsOf(q.data?.as_of);
  // UX-16: say when the panel is offline / refreshing / stale instead
  // of silently showing old numbers.
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const stale =
    q.data != null && q.dataUpdatedAt > 0 && Date.now() - q.dataUpdatedAt > 150_000;

  return (
    <Card id="evidence">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <FlaskConical className="size-5" /> Recorded decisions
          <Badge variant="secondary">Paper trading</Badge>
          {store && (
            <Badge variant={store.mode === "durable" ? "up" : "secondary"}>
              {store.mode === "durable" ? "Durable ledger" : "Ephemeral ledger"}
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          Every decision — including every “do not trade” — is recorded with its checks, AI votes
          and estimated costs, then measured 1/5/21/63 trading days later against a world-market
          benchmark. Until enough results exist, this page shows counts only and makes no claim.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {q.isLoading && <Skeleton />}
        {q.isError && (
          <div className="space-y-2" role="alert">
            <p className="text-destructive">
              Evidence unavailable: {friendlyError(q.error, "the ledger summary could not be loaded.")}
            </p>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => q.refetch()}>
              <RefreshCw /> Retry
            </Button>
          </div>
        )}

        {q.data && (
          <p className="text-muted-foreground" aria-live="polite">
            {asOf ? (
              <>
                Evidence as of{" "}
                <time dateTime={q.data.as_of}>{asOf}</time>
                {" · refreshes every minute"}
              </>
            ) : (
              "Evidence timestamp unavailable"
            )}
            {q.isFetching && !q.isLoading ? " · Refreshing…" : ""}
            {!online
              ? " · You appear to be offline — showing the last loaded evidence."
              : stale
                ? ` · This may be stale — last successful refresh ${new Date(q.dataUpdatedAt).toLocaleTimeString()}.`
                : ""}
          </p>
        )}

        {store?.mode === "ephemeral" && (
          <p className="rounded-lg border border-warn/40 p-3 text-warn" role="status">
            This ledger is ephemeral: {ev ? <span className="tnum">{ev.n_decisions}</span> : "an unknown number of"} decisions recorded on this server
            instance since {new Date(store.since).toLocaleString()}
            {store.dropped_decisions > 0
              ? ` (${store.dropped_decisions} oldest dropped at the cap)`
              : ""}
            . It resets on redeploy — export it (sign-in required) or provision durable storage
            before treating it as long-term evidence.
            {store.config_error ? ` ${store.config_error}` : ""}
          </p>
        )}

        {ev && ev.n_decisions === 0 && (
          <p className="text-muted-foreground">
            No decisions recorded yet. Ask the AI about a ticker on the Decide page — the verdict,
            whichever way it goes, becomes the first row here. “Not enough evidence yet” is the
            honest answer until then.
          </p>
        )}

        {ev && ev.n_decisions > 0 && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ["Decisions recorded", String(ev.n_decisions)],
                ["Paper BUY suggestions", ofTotal(ev.n_buy, ev.n_decisions)],
                ["Do-not-trade", ofTotal(ev.n_no_trade, ev.n_decisions)],
                // Outcome rows span 1/5/21/63-day horizons, so there is
                // no honest per-decision denominator — label, don't fake.
                ["Outcome rows measured", String(ev.n_outcomes)],
              ].map(([label, n]) => (
                <div key={label} className="rounded-lg border p-3">
                  <div className="text-lg font-semibold tnum">{n}</div>
                  <div className="text-muted-foreground">{label}</div>
                </div>
              ))}
            </div>

            <p className="rounded-lg border p-3" role="status">
              {ev.enough_evidence
                ? ev.claim
                : `Not enough evidence yet, so no claim is made. ${ev.claim}`}
            </p>

            <div className="space-y-1.5">
              <h3 className="font-medium">Would the checks alone have done as well?</h3>
              <p className="text-muted-foreground">{ev.ablation.note}</p>
              <ul className="list-inside list-disc text-muted-foreground">
                <li>Checks only would have said BUY {ofTotal(ev.ablation.counts.gates_only_buy, ev.n_decisions)} times</li>
                <li>Checks + DeepSeek: {ofTotal(ev.ablation.counts.gates_deepseek_buy, ev.n_decisions)}</li>
                <li>Checks + Jev: {ofTotal(ev.ablation.counts.gates_jev_buy, ev.n_decisions)}</li>
                <li>Full bot (both AI votes): {ofTotal(ev.ablation.counts.full_buy, ev.n_decisions)}</li>
                <li>
                  Resolved after 21 trading days: {ev.ablation.resolved_21d.n} — results are
                  compared only once at least 50 have resolved.
                </li>
              </ul>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-medium">Jev forecast accuracy</h3>
              {ev.jev.brier == null ? (
                <p className="text-muted-foreground">
                  No resolved Jev forecasts yet ({ev.jev.n_resolved} resolved). When forecasts
                  resolve we show a Brier score (lower is better) against the base rate — never a
                  naked number.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Brier score {ev.jev.brier.toFixed(3)} over {ev.jev.n_resolved} resolved forecasts;
                  base rate {ev.jev.base_rate != null ? `${(ev.jev.base_rate * 100).toFixed(0)}%` : "—"}
                  {ev.jev.brier_skill_vs_base_rate != null
                    ? `; skill vs base rate ${(ev.jev.brier_skill_vs_base_rate * 100).toFixed(0)}%`
                    : ""}
                  . {ev.enough_evidence ? "" : "Too few to claim calibration yet."}
                </p>
              )}
            </div>

            {ev.top_failed_gates.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="font-medium">Why most decisions end in “do not trade”</h3>
                <ul className="list-inside list-disc text-muted-foreground">
                  {ev.top_failed_gates.map((g) => (
                    <li key={g.gate}>
                      {GATE_LABEL[g.gate] ?? g.gate}: {ofTotal(g.n, ev.n_decisions)} decisions
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className="min-h-11">
            <a href="/api/ledger/export?format=json">
              <Download /> Export JSON
            </a>
          </Button>
          <Button asChild variant="outline" className="min-h-11">
            <a href="/api/ledger/export?format=csv">
              <Download /> Export CSV
            </a>
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={mark.isPending}
            onClick={() => mark.mutate()}
          >
            <RefreshCw className={mark.isPending ? "motion-safe:animate-spin" : ""} />
            Measure outcomes now
          </Button>
        </div>
        <p className="text-muted-foreground">
          Export and measuring outcomes need you to be signed in. Cost figures are estimates from an
          unverified fee schedule plus assumed spread — labelled as such on every row. Not
          financial advice.
        </p>
        {mark.isSuccess && (
          <p role="status">
            Measured {mark.data.marked} new outcome(s); {mark.data.skipped_not_due} not due yet.
          </p>
        )}
        {mark.isError && (
          <p className="text-destructive" role="alert">
            {friendlyError(mark.error, "Outcomes could not be measured. Sign in and try again.")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
