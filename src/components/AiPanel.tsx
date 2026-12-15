"use client";

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Check, CircleHelp, ListChecks, Loader2, Minus, X } from "lucide-react";
import { SymbolSearch } from "@/components/SymbolSearch";
import { jobs, readDecision, streamType, type Progress } from "@/lib/decision-stream";
import type { Decision, Gate } from "@/lib/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { StatusPill } from "./ui/status-pill";
import { useUi } from "@/lib/store";
import { friendlyError } from "./format";
import { ErrorBanner } from "./ui/states";

/** One reading of a gate, used for the icon, the word and the count alike,
 *  so colour is never the only signal. `status` wins over `passed`:
 *  not-applicable gates carry passed=true in the payload. */
function gateState(g: Gate): "pass" | "blocked" | "not_applicable" | "not_run" {
  if (g.status === "not_applicable") return "not_applicable";
  if (g.status === "not_run" || g.status === "unknown") return "not_run";
  if (g.status === "pass") return "pass";
  if (g.status === "fail") return "blocked";
  return g.passed ? "pass" : "blocked";
}

const GATE_LABEL = {
  pass: "Passed",
  blocked: "Blocked",
  not_applicable: "Not applicable",
  not_run: "Not run",
} as const;

function VoteCard({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="border-t py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium">{name}</span>
        <span className="text-xs font-medium text-muted-foreground">Vote only</span>
      </div>
      <div className="mt-1.5 leading-6 text-muted-foreground">{children}</div>
    </div>
  );
}

export function AiPanel({ symbol, onSelectSymbol, onDecisionChange }: { symbol?: string; onSelectSymbol?: (symbol: string) => void; onDecisionChange?: (decision: Decision | null) => void } = {}) {
  const storeTicker = useUi((s) => s.ticker);
  const ticker = symbol ?? storeTicker;
  const setTicker = useUi((s) => s.setTicker);
  const [events, setEvents] = useState<Progress[]>([]);
  const [decisionState, setDecision] = useState<Decision | null>(null);
  // A verdict is only valid for its ticker: clear it when the ticker changes
  // so a stale BUY/NO_TRADE is never read as belonging to the new symbol.
  const [prevTicker, setPrevTicker] = useState(ticker);
  if (prevTicker !== ticker) {
    setPrevTicker(ticker);
    setDecision((d) => (d && d.ticker !== ticker ? null : d));
  }
  const ask = useMutation({
    onMutate: () => { setDecision(null); setEvents([]); },
    mutationFn: async (t: string) => {
      const response = await fetch(`/api/decision?ticker=${encodeURIComponent(t)}`, {
        headers: { Accept: streamType }, cache: "no-store",
      });
      return readDecision(response, t, event => {
        setEvents(prev => [...prev.filter(p => p.job !== event.job), event]);
      });
    },
    retry: false,
    // Only the verdict for the ticker that was actually asked about is
    // stored; a mismatched payload is dropped, never relabelled.
    onSuccess: (d, t) => {
      if (d.ticker === t) setDecision(d);
    },
  });
  // A request can still be pending when the ticker changes underneath
  // it, and its verdict then resolves after the clear above. Guard at
  // render too: a verdict whose ticker is not the current ticker is
  // never shown under this heading.
  const decision = decisionState?.ticker === ticker ? decisionState : null;
  const askErrorForTicker = ask.isError && ask.variables === ticker;
  useEffect(() => {
    onDecisionChange?.(decision);
  }, [decision, onDecisionChange]);

  const counts = decision
    ? {
        pass: decision.gates.filter((g) => gateState(g) === "pass").length,
        blocked: decision.gates.filter((g) => gateState(g) === "blocked").length,
        not_applicable: decision.gates.filter((g) => gateState(g) === "not_applicable").length,
        not_run: decision.gates.filter((g) => gateState(g) === "not_run").length,
      }
    : null;
  const blockers = decision?.gates.filter((g) => gateState(g) === "blocked" || gateState(g) === "not_run") ?? [];
  const plain = decision?.decisionPlain ?? decision?.decision_plain;
  const deepseekVerdict = String(decision?.deepseek.verdict ?? "not_run");
  const jevP =
    typeof decision?.jev.p === "number" && Number.isFinite(decision.jev.p) && decision.jev.p >= 0 && decision.jev.p <= 1
      ? decision.jev.p
      : null;

  return (
    <Card id="ai" className="rounded-none border-0 bg-transparent shadow-none">
      <CardHeader className="px-0 pt-0">
        <CardTitle className="flex flex-wrap items-center gap-2 break-words">
          <ListChecks className="size-5 shrink-0" aria-hidden="true" /> Decision for {ticker}
        </CardTitle>
        <CardDescription>
          <p>A risk veto blocks a BUY. Run checks to request a paper decision.</p>
          <details>
          <summary className="cursor-pointer py-3 text-foreground">How votes work</summary>
          Safety checks decide. DeepSeek and Jev each cast one vote, and neither can approve,
          size, or place a trade on its own. If a checker is not set up, the answer is
          NO_TRADE. That is the safe default, not an error.
          </details>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 px-0">
        <div className="flex flex-wrap items-center gap-3">
          <div className="h-11 w-40 max-w-full flex-auto">
            <SymbolSearch value={ticker} onSelect={t => {
              setTicker(t);
              if (t !== ticker) onSelectSymbol?.(t);
            }} />
          </div>
          <Button type="button" className="min-h-11 bg-accent text-accent-foreground hover:bg-accent/90" disabled={ask.isPending} onClick={() => ask.mutate(ticker)}>
            {ask.isPending ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <ArrowRight aria-hidden="true" />
            )}
            {ask.isPending ? "Checking…" : "Run checks"}
          </Button>
        </div>

        {askErrorForTicker && (
          <ErrorBanner
            message={`Decision unavailable: ${friendlyError(ask.error, "the AI decision could not be loaded. No verdict is shown rather than a guessed one.")}`}
            onRetry={() => {
              // Retry the ticker that failed, not whatever is typed now.
              if (ask.variables) ask.mutate(ask.variables);
            }}
          />
        )}

        <div aria-live="polite" className="divide-y border-y text-sm">
          {decision && <p className="py-2 text-xs text-muted-foreground">Finished means the check ran. See the verdict below for any vetoes.</p>}
          {ask.isPending && <p className="py-2 text-muted-foreground" role="status">Checking {ask.variables ?? ticker}...</p>}
          {Object.entries(jobs).map(([id, [name, task]]) => {
            const event = ask.variables === ticker ? events.find(p => p.job === id) : undefined;
            const reused = ask.variables === ticker && events.some(p => p.job === "reuse");
            if (id === "reuse" && !event) return null;
            const state = event?.state === "running" && askErrorForTicker ? "interrupted" : event?.state;
            return <div key={id} className="flex items-center justify-between gap-3 py-2">
              <div>
                <span className="font-medium">{name}</span>
                <p className="text-xs leading-5 text-muted-foreground">{task}</p>
              </div>
              <div className="shrink-0 text-right text-xs tabular-nums">
                <span className={state === "running" ? "text-accent" : state === "unavailable" || state === "interrupted" ? "text-warn" : "text-muted-foreground"}>
                  {state ? state[0].toUpperCase() + state.slice(1) : reused ? "Not repeated" : "Not run"}
                </span>
                {event?.ms != null && <span className="block font-mono text-muted-foreground">{event.ms} ms</span>}
              </div>
            </div>;
          })}
        </div>

        {decision && counts && (
          <div className="space-y-4" aria-live="polite">
            {/* Verdict first: the answer, what it means, and its limits,
                before any supporting detail. */}
            <div
              className={`rounded-lg border p-4 sm:p-5 ${decision.decision === "BUY" ? "border-up/40 bg-up/5" : "border-border"}`}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className={`text-2xl font-bold leading-none tracking-tight ${decision.decision === "BUY" ? "text-up" : ""}`}>
                  {decision.decision === "BUY" ? "BUY" : "NO_TRADE"}
                </span>
                <span className="font-mono text-lg font-medium text-muted-foreground">{decision.ticker}</span>
                <StatusPill tone="neutral">Paper trading · no real orders</StatusPill>
              </div>
              <p className="mt-2.5 max-w-prose text-sm leading-6">
                {decision.decision === "BUY"
                  ? "Every safety check passed, so a paper buy is suggested. No order is placed, and this is not a promise that the price will rise."
                  : "No trade is suggested. The evidence did not clear every safety check, so the safe answer stands."}
                {plain ? ` ${plain}` : ""}
              </p>
              {blockers.length > 0 && (
                <p className="mt-2 max-w-prose text-sm leading-6">
                  <span className="font-medium">What blocked it:</span>{" "}
                  {blockers.map((g) => g.name).join(", ")}.
                </p>
              )}
              <p className="tnum mt-2.5 text-data leading-5 text-muted-foreground">
                Verdict at {new Date(decision.ts).toLocaleString()}
                {(decision as { duplicate?: boolean }).duplicate
                  ? " · duplicate request, so the recorded verdict is shown and the AI was not asked again"
                  : ""}
                . Ask again later for a fresh one; prices and news move.
              </p>
            </div>

            {/* Gates as one picture, then the detail behind it. */}
            <section aria-labelledby="ai-gates-heading" className="space-y-2">
              <h3 id="ai-gates-heading" className="text-sm font-semibold">
                Safety checks: {counts.pass} passed
                {counts.blocked ? `, ${counts.blocked} blocked` : ""}
                {counts.not_run ? `, ${counts.not_run} not run` : ""}
                {counts.not_applicable ? `, ${counts.not_applicable} not applicable` : ""} of{" "}
                {decision.gates.length}
              </h3>
              <div
                className="flex h-2.5 overflow-hidden rounded-full bg-secondary"
                role="img"
                aria-label={`${counts.pass} of ${decision.gates.length} safety checks passed, ${counts.blocked} blocked, ${counts.not_run} not run, ${counts.not_applicable} not applicable. Every applicable check must pass for a BUY.`}
              >
                {counts.pass > 0 && (
                  <span className="bg-up" style={{ width: `${(counts.pass / decision.gates.length) * 100}%` }} />
                )}
                {counts.blocked > 0 && (
                  <span className="bg-warn" style={{ width: `${(counts.blocked / decision.gates.length) * 100}%` }} />
                )}
                {counts.not_run > 0 && (
                  <span className="bg-down" style={{ width: `${(counts.not_run / decision.gates.length) * 100}%` }} />
                )}
              </div>
              <p className="max-w-prose text-data leading-5 text-muted-foreground">
                Every applicable check must pass for a BUY. The risk check can block the whole
                thing on its own. A check that did not run counts against a BUY, never for it.
              </p>
              {decision.plain_reasons && decision.plain_reasons.length > 0 && (
                <ul className="list-disc space-y-1.5 pl-5 text-sm leading-6">
                  {decision.plain_reasons.map((r, i) => (
                    <li key={`${i}-${r}`}>{r}</li>
                  ))}
                </ul>
              )}
              <ul className="divide-y rounded-lg border">
                {decision.gates.map((g) => {
                  const state = gateState(g);
                  return (
                    <li key={g.id ?? g.name} className="flex items-start gap-3 p-3 text-sm leading-6 sm:p-3.5">
                      {state === "pass" ? (
                        <Check className="mt-0.5 size-4 shrink-0 text-up" aria-hidden="true" />
                      ) : state === "blocked" ? (
                        <X className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
                      ) : state === "not_applicable" ? (
                        <Minus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <CircleHelp className="mt-0.5 size-4 shrink-0 text-down" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{g.name}</span>
                        <span className="text-muted-foreground"> — {g.plain ?? g.detail}</span>
                        {g.plain && g.plain !== g.detail && (
                          <span className="mt-0.5 block text-data leading-5 text-muted-foreground">{g.detail}</span>
                        )}
                        {typeof g.value === "number" && typeof g.threshold === "number" && (
                          <span className="mt-0.5 block text-data leading-5 text-muted-foreground tnum">
                            Measured {g.value} · needed {g.threshold}
                          </span>
                        )}
                      </span>
                      <StatusPill
                        tone={state === "pass" ? "up" : state === "blocked" ? "warn" : state === "not_run" ? "down" : "neutral"}
                        className="mt-0.5 shrink-0"
                      >
                        {GATE_LABEL[state]}
                      </StatusPill>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section aria-labelledby="ai-votes-heading" className="space-y-2">
              <h3 id="ai-votes-heading" className="text-sm font-semibold">
                The two AI votes
              </h3>
              <div className="grid gap-3 text-sm">
                <VoteCard name="DeepSeek">
                  {deepseekVerdict === "not_run" ? (
                    <>Did not run. A missing vote fails closed, so it can only push the answer to NO_TRADE.</>
                  ) : (
                    <>
                      Voted <span className="font-medium text-foreground">{deepseekVerdict}</span>
                      {typeof decision.deepseek.reason === "string" ? ` — ${decision.deepseek.reason}` : ""}
                    </>
                  )}
                </VoteCard>
                <VoteCard name="Jev">
                  {jevP !== null ? (
                    <>
                      <span className="block text-xs text-muted-foreground">Jev Router / {String(decision.jev.model)}</span>
                      Puts the chance of a rise over 5% in the next 30 calendar days at{" "}
                      <span className="font-medium text-foreground tnum">{jevP === 0 ? 0 : jevP === 1 ? 100 : Math.min(99, Math.max(1, Math.round(jevP * 100)))}%</span>{" "}
                      (p = {jevP.toFixed(2)}). A forecast, not a fact.
                    </>
                  ) : String(decision.jev.verdict ?? "not_run") === "not_run" ? (
                    <>Did not run. A missing vote fails closed, so it can only push the answer to NO_TRADE.</>
                  ) : (
                    <>
                      Voted{" "}
                      <span className="font-medium text-foreground">{String(decision.jev.verdict)}</span>
                      {typeof decision.jev.reason === "string" ? ` — ${decision.jev.reason}` : ""}
                    </>
                  )}
                </VoteCard>
              </div>
            </section>

            {decision.trace.length > 0 && (
              <details className="text-sm">
                <summary className="-mx-1 min-h-11 cursor-pointer rounded px-1 py-3 font-medium leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  How the checks ran, step by step
                </summary>
                <ol className="mt-1 space-y-1.5 leading-6">
                  {decision.trace.map((t, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="shrink-0 font-medium capitalize">{t.agent}:</span>
                      <span className="text-muted-foreground">{t.verdict} — {t.detail}</span>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            <div className="max-w-prose space-y-1.5 text-data leading-5 text-muted-foreground">
              <p>{decision.researchNote}</p>
              <p>{decision.note}</p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
