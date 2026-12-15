"use client";

// Evidence panel (measurement ledger). Verdict first, then the numbers
// behind it: sample size, benchmark, costs, calibration. Counts only
// until the ledger itself says there is enough evidence — this panel
// never upgrades a small sample into a claim.
// Data: GET /api/ledger/evidence (public summary, no account data).
// Export + outcome marking need a signed-in session (server enforces).

import { useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FlaskConical, RefreshCw, TriangleAlert } from "lucide-react";
import { api } from "@/lib/client";
import { BUY_SAMPLE_FLOOR, compareBuyCohorts } from "@/lib/cohort-comparison";

import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { friendlyError } from "./format";
import { ErrorBanner } from "./ui/states";

type Cohort = {
  n: number;
  hit_rate: number | null;
  mean_net_excess: number | null;
  mean_net_excess_paper_amount: number | null;
};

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
    corrupt_rows_excluded?: number;
    duplicate_rows_excluded?: number;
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
      resolved_21d: {
        n: number;
        cohorts?: {
          gates_only: Cohort;
          gates_deepseek: Cohort;
          gates_jev: Cohort;
          full: Cohort;
        };
        cohort_restriction?: string;
      };
    };
    jev: {
      n_resolved: number;
      brier: number | null;
      base_rate: number | null;
      brier_skill_vs_base_rate: number | null;
      buckets?: {
        range: string;
        n: number;
        mean_p: number | null;
        event_rate: number | null;
        too_few: boolean;
      }[];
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

/** "12 of 40 (30%)" — every count that has a denominator shows it;
 *  counts without a known denominator stay bare, never faked. */
function ofTotal(n: number, total: number): string {
  if (total <= 0) return `${n} of ${total}`;
  return `${n} of ${total} (${Math.round((n / total) * 100)}%)`;
}

function pct(v: number | null | undefined, digits = 0): string {
  return v == null ? "—" : `${(v * 100).toFixed(digits)}%`;
}

function signedPct(v: number | null | undefined): string {
  if (v == null) return "—";
  return `${v > 0 ? "+" : ""}${(v * 100).toFixed(2)}%`;
}

/** Bar fill as a scaleX fraction, clamped to [0, 1]. Transform only, so
 *  the bar animates on the compositor instead of laying out each frame.
 *  Bars are decoration next to the printed number, so they are
 *  aria-hidden and the text carries the value. */
function barScale(n: number, total: number): number {
  if (total <= 0 || !Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n / total));
}

function formatAsOf(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString();
}

function Skeleton() {
  return (
    <div className="space-y-3" role="status" aria-busy="true">
      <span className="sr-only">Loading evidence…</span>
      <div className="h-24 rounded-lg bg-muted motion-safe:animate-pulse" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-16 rounded-lg bg-muted motion-safe:animate-pulse" />
        ))}
      </div>
      <div className="h-10 rounded-lg bg-muted motion-safe:animate-pulse" />
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  // Label first in the DOM, so assistive tech reads what the number
  // means before the number itself; the visual order is the same.
  return (
    <div className="flex flex-col rounded-lg border p-4">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold leading-tight tnum">{value}</div>
      {hint ? <div className="mt-1 text-xs leading-5 text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

function CountBar({ label, n, total }: { label: string; n: number; total: number }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5">
      <span className="leading-6">{label}</span>
      <span className="tnum whitespace-nowrap text-data text-muted-foreground">{ofTotal(n, total)}</span>
      <span aria-hidden="true" className="col-span-2 h-2 overflow-hidden rounded-full bg-muted">
        <span
          className="block h-full w-full origin-left rounded-full bg-foreground/70 motion-safe:transition-transform motion-safe:duration-200"
          style={{ transform: `scaleX(${barScale(n, total)})` }}
        />
      </span>
    </li>
  );
}

export function EvidencePanel() {
  const queryClient = useQueryClient();
  const [view, setView] = useState("Overview");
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
  // Say when the panel is offline / refreshing / stale instead of
  // silently showing old numbers.
  const [online, setOnline] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const stale =
    q.data != null && q.dataUpdatedAt > 0 && (q.isError || now - q.dataUpdatedAt > 150_000);

  const verdict =
    ev == null
      ? null
      : ev.n_decisions === 0
        ? "Not proven. Nothing recorded yet."
        : ev.enough_evidence
          ? "Ledger minimum met. An edge is still unproven."
          : "Not proven yet.";

  const cohorts = ev?.ablation.resolved_21d.cohorts;
  const cohortRows: { label: string; buys: number; cohort?: Cohort }[] = ev
    ? [
        { label: "Checks only", buys: ev.ablation.counts.gates_only_buy, cohort: cohorts?.gates_only },
        { label: "Checks + DeepSeek", buys: ev.ablation.counts.gates_deepseek_buy, cohort: cohorts?.gates_deepseek },
        { label: "Checks + Jev", buys: ev.ablation.counts.gates_jev_buy, cohort: cohorts?.gates_jev },
        { label: "Full bot (both AI votes)", buys: ev.ablation.counts.full_buy, cohort: cohorts?.full },
      ]
    : [];
  const buckets = ev?.jev.buckets ?? [];
  const hasCalibration = buckets.some((b) => b.n > 0);
  const [arm, setArm] = useState(3);
  const pair = [cohortRows[0], cohortRows[arm]];
  const comparison = compareBuyCohorts(cohorts?.gates_only, pair[1]?.cohort, ev?.enough_evidence === true);

  return (
    <div id="evidence" className="space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <FlaskConical className="size-5 shrink-0" aria-hidden="true" /> Recorded decisions
          <Badge variant="secondary">Paper trading · no real orders</Badge>
          {store && (
            <Badge variant={store.mode === "durable" ? "up" : "warn"}>
              {store.mode === "durable" ? "Durable ledger" : "Ephemeral ledger"}
            </Badge>
          )}
        </h2>
        <Button className="min-h-11" variant="outline" disabled={q.isFetching} onClick={() => q.refetch()}>Refresh ledger</Button>
      </header>
      <div className="space-y-4 text-sm">
        {q.isLoading && <Skeleton />}
        {q.isError && (
          <ErrorBanner
            message={`Evidence unavailable: ${friendlyError(q.error, "the ledger summary could not be loaded.")}${q.data ? " The figures below are the last ones loaded and may be stale." : ""}`}
            onRetry={() => q.refetch()}
            retryLabel={q.isFetching ? "Trying again…" : "Try again"}
          />
        )}

        {q.data && (
          <p className="tnum leading-6 text-muted-foreground" aria-live="polite">
            {asOf ? (
              <>
                Evidence as of <time dateTime={q.data.as_of}>{asOf}</time>
                {" · refreshes every minute"}
              </>
            ) : (
              "Evidence timestamp unavailable"
            )}
            {q.isFetching && !q.isLoading ? " · Refreshing…" : ""}
            {!online
              ? " · You appear to be offline, so this is the last loaded evidence."
              : stale
                ? ` · This may be stale. Last successful refresh ${new Date(q.dataUpdatedAt).toLocaleTimeString()}.`
                : ""}
          </p>
        )}

        {/* Verdict first. The claim text comes from the ledger itself;
            the headline never says more than it does. */}
        {ev && verdict && (
          <section aria-label="Verdict" className="grid gap-3 border-y py-4 sm:grid-cols-[minmax(12rem,1fr)_2fr] sm:items-center">
            <div>
            <p className="text-xs font-medium text-muted-foreground">
              {ev.n_decisions.toLocaleString()} recorded · {ev.n_outcomes.toLocaleString()} outcome rows
            </p>
            <p className="mt-1.5 text-xl font-semibold leading-tight tracking-tight">{verdict}</p></div>
            <p className="mt-2 max-w-prose leading-6 text-muted-foreground" role="status">
              {ev.claim}
            </p>
          </section>
        )}

        {store?.mode === "ephemeral" && (
          <p
            className="flex gap-2.5 rounded-lg border border-warn/40 bg-warn/5 p-4 leading-6"
            role="status"
          >
            <TriangleAlert className="mt-1 size-4 shrink-0 text-warn" aria-hidden="true" />
            <span>
              This ledger is ephemeral.{" "}
              {ev ? <span className="tnum">{ev.n_decisions}</span> : "An unknown number of"}{" "}
              decisions are recorded on this server instance since{" "}
              {formatAsOf(store.since) ?? "an unknown time"}
              {store.dropped_decisions > 0
                ? ` (${store.dropped_decisions} oldest dropped at the cap)`
                : ""}
              . It resets on redeploy, so export it (sign-in required) or set up durable storage
              before treating it as long-term evidence.
              {store.config_error ? ` ${store.config_error}` : ""}
            </span>
          </p>
        )}

        {ev && ev.n_decisions > 0 && (
          <div className="flex flex-wrap gap-x-5 border-b" role="group" aria-label="Ledger analysis">
            {["Overview", "AI votes", "Forecasts", "Failed checks"].map((name) => (
              <button key={name} aria-pressed={view === name} onClick={() => setView(name)}
                className="min-h-11 border-b-2 border-transparent text-muted-foreground aria-pressed:border-accent aria-pressed:font-medium aria-pressed:text-foreground">
                {name}
              </button>
            ))}
          </div>
        )}
        {ev && (view === "AI votes" || ev.n_decisions === 0) && (
          <section aria-labelledby="agent-comparison" className="space-y-4 border-y py-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="agent-comparison" className="text-base font-semibold">AI votes vs. checks alone</h3>
              <div role="group" aria-label="Votes to compare" className="flex flex-wrap gap-1">
                {["DeepSeek", "Jev", "Both votes"].map((label, index) => (
                  <Button key={label} size="sm" className="min-h-11"
                    variant={arm === index + 1 ? "default" : "outline"}
                    aria-pressed={arm === index + 1} onClick={() => setArm(index + 1)}>
                    {label}
                  </Button>
                ))}
              </div>
            </div>
            <div aria-live="polite" className="space-y-3">
              {pair.map((row, i) => {
                const gap = i === 0 ? comparison.controlGap : comparison.candidateGap;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex flex-wrap justify-between gap-x-3">
                      <span className="font-medium">{row.label}</span>
                      <span className="tnum text-muted-foreground">
                        {row.cohort?.n ?? "—"} of {row.buys} BUY outcomes resolved at 21 days
                        {gap != null && gap > 0 && ` · ${gap} more needed`}
                      </span>
                    </div>
                    {row.cohort && (
                      <progress aria-label={`${row.label} sample minimum`} className="block h-2 w-full accent-info"
                        value={Math.min(row.cohort.n, BUY_SAMPLE_FLOOR)} max={BUY_SAMPLE_FLOOR} />
                    )}
                  </div>
                );
              })}
              <p className="font-medium tnum">
                {comparison.deltaPoints == null
                  ? "Insufficient evidence to compare average net excess returns."
                  : `Difference in average net excess return vs. checks alone: ${comparison.deltaPoints.toFixed(2)} percentage points.`}
              </p>
            </div>
            <p className="max-w-prose leading-6 text-muted-foreground">
              Bars track the minimum of {BUY_SAMPLE_FLOOR} resolved BUYs per group. The ledger also requires
              50 resolved decisions that passed deterministic checks and 50 resolved Jev forecasts
              ({ev.jev.n_resolved} so far). Groups can overlap. These averages cannot tell us how
              much the votes helped or give a paired confidence interval.
            </p>
          </section>
        )}

        {ev && ev.n_decisions === 0 && (
          <div className="rounded-lg border border-dashed p-4">
            <p className="font-medium">No decisions recorded yet</p>
            <p className="mt-1 max-w-prose leading-6 text-muted-foreground">
              Ask the AI about a ticker and the verdict, whichever way it goes, becomes the first
              row here. Until then, “not enough evidence” is the honest answer.
            </p>
            <Button asChild variant="outline" className="mt-4 min-h-11">
              <Link href="/markets">Pick a symbol and ask the AI</Link>
            </Button>
          </div>
        )}

        {ev && ev.n_decisions > 0 && (
          <>
            {view === "Overview" && <>
            {/* Tearsheet numbers: n first, with denominators. */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Decisions recorded" value={String(ev.n_decisions)} />
              <Stat
                label="Paper BUY suggestions"
                value={ofTotal(ev.n_buy, ev.n_decisions)}
              />
              <Stat label="Do-not-trade" value={ofTotal(ev.n_no_trade, ev.n_decisions)} />
              <Stat
                label="Passed the deterministic checks"
                value={ofTotal(ev.n_deterministic_pass, ev.n_decisions)}
              />
              {/* Outcome rows span 1/5/21/63-day horizons, so there is
                  no honest per-decision denominator. Label, don't fake. */}
              <Stat label="Outcome rows measured" value={String(ev.n_outcomes)} />
              <Stat
                label="Resolved after 21 trading days"
                value={String(ev.ablation.resolved_21d.n)}
                hint="Primary comparison horizon"
              />
            </div>

            <details className="border-y">
              <summary className="cursor-pointer py-3 font-medium">Benchmark, time horizons and costs</summary>
            <dl className="grid gap-4 pb-4 sm:grid-cols-3">
              <div>
                <dt className="font-medium">Benchmark</dt>
                <dd className="mt-1 leading-6 text-muted-foreground">
                  World-market index (ACWI) for shares and ETFs, cash for everything else. ACWI is
                  converted into euros, so currency moves do not flatter or punish the result.
                </dd>
              </div>
              <div>
                <dt className="font-medium">Horizons</dt>
                <dd className="mt-1 leading-6 text-muted-foreground">
                  Measured 1, 5, 21 and 63 trading days after the decision. The 21-day mark is
                  where cohorts and Jev forecasts are compared.
                </dd>
              </div>
              <div>
                <dt className="font-medium">Costs</dt>
                <dd className="mt-1 leading-6 text-muted-foreground">
                  Estimated fees plus an assumed spread are deducted before any excess return is
                  computed. The fee schedule is unverified, and every row says so.
                </dd>
              </div>
            </dl>
            </details>

            {(ev.corrupt_rows_excluded != null || ev.duplicate_rows_excluded != null) && (
              <p className="max-w-prose leading-6 text-muted-foreground">
                Rows excluded before counting:{" "}
                <span className="tnum">{ev.corrupt_rows_excluded ?? 0}</span> corrupt,{" "}
                <span className="tnum">{ev.duplicate_rows_excluded ?? 0}</span> duplicates. Both
                counts stay visible here.
              </p>
            )}

            </>}
            {view === "AI votes" && <section aria-labelledby="evidence-ablation" className="space-y-2">
              <h3 id="evidence-ablation" className="text-sm font-semibold">
                Would the checks alone have done as well?
              </h3>
              <p className="max-w-prose leading-6 text-muted-foreground">{ev.ablation.note}</p>
              <ul className="space-y-3">
                {cohortRows.map((row) => (
                  <CountBar
                    key={row.label}
                    label={`${row.label} would have said BUY`}
                    n={row.buys}
                    total={ev.n_decisions}
                  />
                ))}
              </ul>
              {cohorts && (
                <div
                  className="overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  tabIndex={0}
                  role="region"
                  aria-label="Cohort comparison table"
                >
                  <table className="w-full min-w-[30rem] border-collapse text-left">
                    <caption className="pb-2 pt-1 text-left leading-6 text-muted-foreground">
                      Resolved at 21 trading days, net of estimated costs, against the benchmark.
                      {" "}Figures require the ledger minimum and 50 resolved BUYs in that row.
                    </caption>
                    <thead>
                      <tr className="border-b text-xs text-muted-foreground">
                        <th scope="col" className="whitespace-nowrap py-2.5 pr-3 font-medium">Cohort</th>
                        <th scope="col" className="whitespace-nowrap py-2.5 pr-3 font-medium">Resolved n</th>
                        <th scope="col" className="whitespace-nowrap py-2.5 pr-3 font-medium">Beat benchmark</th>
                        <th scope="col" className="whitespace-nowrap py-2.5 font-medium">Mean net excess</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cohortRows.map((row) => (
                        <tr key={row.label} className="border-b align-top transition-colors duration-150 last:border-0 hover:bg-accent/10 motion-reduce:transition-none">
                          <th scope="row" className="py-2.5 pr-3 font-normal leading-6">{row.label}</th>
                          <td className="whitespace-nowrap py-2.5 pr-3 leading-6 tnum">{row.cohort?.n ?? "—"}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 leading-6 tnum">
                            {ev.enough_evidence && row.cohort && row.cohort.n >= BUY_SAMPLE_FLOOR ? pct(row.cohort.hit_rate) : "—"}
                          </td>
                          <td className="whitespace-nowrap py-2.5 leading-6 tnum">
                            {ev.enough_evidence && row.cohort && row.cohort.n >= BUY_SAMPLE_FLOOR ? signedPct(row.cohort.mean_net_excess) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {ev.ablation.resolved_21d.cohort_restriction && (
                <p className="max-w-prose text-data leading-5 text-muted-foreground">
                  {ev.ablation.resolved_21d.cohort_restriction}
                </p>
              )}
            </section>}

            {view === "Forecasts" && <section aria-labelledby="evidence-calibration" className="space-y-2">
              <h3 id="evidence-calibration" className="text-sm font-semibold">
                Jev forecast accuracy
              </h3>
              {!ev.enough_evidence || ev.jev.brier == null ? (
                <div className="rounded-lg border border-dashed p-4">
                  <p className="max-w-prose leading-6 text-muted-foreground">
                    {ev.jev.n_resolved} Jev forecasts resolved. The Brier score and calibration
                    chart require the ledger minimum and a recorded score.
                  </p>
                </div>
              ) : (
                <>
                  <p className="max-w-prose leading-6 text-muted-foreground">
                    Brier score{" "}
                    <span className="tnum text-foreground">{ev.jev.brier.toFixed(3)}</span> over{" "}
                    <span className="tnum">{ev.jev.n_resolved}</span> resolved forecasts. Base
                    rate <span className="tnum">{pct(ev.jev.base_rate)}</span>
                    {ev.jev.brier_skill_vs_base_rate != null ? (
                      <>
                        , skill against that base rate{" "}
                        <span className="tnum">
                          {pct(ev.jev.brier_skill_vs_base_rate)}
                        </span>
                      </>
                    ) : null}
                    . The base rate comes from these same forecasts. Positive skill means lower
                    squared error than that constant forecast on this sample.
                  </p>
                  {hasCalibration && (
                    <>
                      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <span aria-hidden="true" className="h-1.5 w-6 rounded-full bg-foreground/70" />
                          Mean predicted probability
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span aria-hidden="true" className="h-1.5 w-6 rounded-full bg-info" />
                          How often it actually happened
                        </span>
                      </p>
                      <ul className="space-y-3">
                        {buckets.map((b) => (
                          <li key={b.range}>
                            <div className="flex flex-wrap items-baseline gap-x-3 leading-6">
                              <span className="w-16 shrink-0 tnum">{b.range}</span>
                              <span className="text-muted-foreground tnum">
                                n = {b.n}
                                {b.too_few ? " · too few to read" : ""}
                              </span>
                              <span className="text-muted-foreground tnum">
                                predicted {pct(b.mean_p)} · happened {pct(b.event_rate)}
                              </span>
                            </div>
                            <div aria-hidden="true" className="mt-1.5 space-y-1 pl-16 sm:pl-[4.75rem]">
                              <div className="h-2 overflow-hidden rounded-full bg-muted">
                                <div
                                  className="h-full w-full origin-left rounded-full bg-foreground/70 motion-safe:transition-transform motion-safe:duration-200"
                                  style={{ transform: `scaleX(${barScale(b.mean_p ?? 0, 1)})` }}
                                />
                              </div>
                              <div className="h-2 overflow-hidden rounded-full bg-muted">
                                <div
                                  className="h-full w-full origin-left rounded-full bg-info motion-safe:transition-transform motion-safe:duration-200"
                                  style={{ transform: `scaleX(${barScale(b.event_rate ?? 0, 1)})` }}
                                />
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                      <p className="max-w-prose text-data leading-5 text-muted-foreground">
                        Well-calibrated forecasts sit close to their band: an 80% forecast should
                        come true about 80% of the time. Bands with fewer than 10 resolved
                        forecasts are labelled “too few to read”, because one result swings them.
                      </p>
                    </>
                  )}
                </>
              )}
            </section>}

            {view === "Failed checks" && !ev.top_failed_gates.length && <p>No failed checks recorded.</p>}
            {view === "Failed checks" && ev.top_failed_gates.length > 0 && (
              <section aria-labelledby="evidence-gates" className="space-y-2">
                <h3 id="evidence-gates" className="text-sm font-semibold">
                  Why most decisions end in “do not trade”
                </h3>
                <ul className="space-y-3">
                  {ev.top_failed_gates.map((g) => (
                    <CountBar
                      key={g.gate}
                      label={GATE_LABEL[g.gate] ?? g.gate}
                      n={g.n}
                      total={ev.n_decisions}
                    />
                  ))}
                </ul>
                <p className="max-w-prose text-data leading-5 text-muted-foreground">
                  One decision can fail several checks, so these counts overlap and do not add up
                  to the total.
                </p>
              </section>
            )}
          </>
        )}

        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button asChild variant="outline" className="min-h-11">
            <a href="/api/ledger/export?format=json">
              <Download aria-hidden="true" /> Export JSON
            </a>
          </Button>
          <Button asChild variant="outline" className="min-h-11">
            <a href="/api/ledger/export?format=csv">
              <Download aria-hidden="true" /> Export CSV
            </a>
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={mark.isPending}
            onClick={() => mark.mutate()}
          >
            <RefreshCw
              aria-hidden="true"
              className={mark.isPending ? "motion-safe:animate-spin" : ""}
            />
            {mark.isPending ? "Measuring…" : "Measure outcomes now"}
          </Button>
        </div>
        <p className="max-w-prose leading-6 text-muted-foreground">
          Export and measuring outcomes need you to be signed in. Cost figures are estimates from
          an unverified fee schedule plus an assumed spread, labelled as such on every row. Not
          financial advice. You can lose money.
        </p>
        {mark.isSuccess && (
          <p className="rounded-lg border border-up/40 bg-up/5 p-4 leading-6" role="status">
            Measured {mark.data.marked} new {mark.data.marked === 1 ? "outcome" : "outcomes"};{" "}
            {mark.data.skipped_not_due} not due yet.
          </p>
        )}
        {mark.isError && (
          <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 leading-6" role="alert">
            {friendlyError(mark.error, "Outcomes could not be measured. Sign in and try again.")}
          </p>
        )}
      </div>
    </div>
  );
}
