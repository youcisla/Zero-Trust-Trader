"use client";

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Check, ListChecks, Loader2, ShieldAlert } from "lucide-react";
import { api } from "@/lib/client";
import type { Decision } from "@/lib/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { useUi } from "@/lib/store";
import { friendlyError } from "./format";
import { EmptyState, ErrorBanner } from "./ui/states";

export function AiPanel({ symbol, onSelectSymbol }: { symbol?: string; onSelectSymbol?: (symbol: string) => void } = {}) {
  const storeTicker = useUi((s) => s.ticker);
  const ticker = symbol ?? storeTicker;
  const setTicker = useUi((s) => s.setTicker);
  const [input, setInput] = useState(ticker);
  const [decision, setDecision] = useState<Decision | null>(null);
  useEffect(() => { setInput(ticker); }, [ticker]);
  // A verdict is only valid for its ticker: clear it when the ticker changes
  // so a stale BUY/NO_TRADE is never read as belonging to the new symbol.
  useEffect(() => {
    setDecision((d) => (d && d.ticker !== ticker ? null : d));
  }, [ticker]);
  const ask = useMutation({
    mutationFn: (t: string) => api<Decision>(`/api/decision?ticker=${encodeURIComponent(t)}`),
    onSuccess: (d) => setDecision(d),
  });

  return (
    <Card id="ai">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ListChecks className="size-5" /> AI decision — DeepSeek vote + Jev vote
        </CardTitle>
        <CardDescription>
          {decision
            ? `${decision.gates.length} safety checks (gates) were run for ${decision.ticker} — every one must pass for a BUY suggestion, and the risk check can block everything on its own. `
            : "A set of safety checks (gates) must all pass for a BUY suggestion — the exact number run is shown with the verdict, so this copy can never drift from the logic. "}
          Both AI checkers are votes only — no AI alone approves, sizes, or places a trade.
          Missing AI setup = NO_TRADE (no trade suggested).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const t = input.trim().toUpperCase();
            if (t) {
              setTicker(t);
              ask.mutate(t);
              // Keep the URL the source of truth on /decide/[symbol].
              if (onSelectSymbol && t !== ticker) onSelectSymbol(t);
            }
          }}
        >
          <label htmlFor="ai-ticker" className="sr-only">Ticker</label>
          <input
            id="ai-ticker"
            value={input}
            onChange={(e) => setInput(e.target.value.toUpperCase())}
            placeholder="USO, AI.PA, PSX…"
            className="h-11 w-40 rounded-md border border-input bg-transparent px-3 text-sm tnum focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button type="submit" className="min-h-11" disabled={ask.isPending}>
            {ask.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <ArrowRight />}
            Ask the AI
          </Button>
        </form>

        {ask.isError && (
          <ErrorBanner
            message={`Decision unavailable: ${friendlyError(ask.error, "the AI decision could not be loaded. No verdict is shown rather than a guessed one.")}`}
            onRetry={() => {
              const t = input.trim().toUpperCase();
              if (t) ask.mutate(t);
            }}
          />
        )}

        {!decision && !ask.isPending && !ask.isError && (
          <EmptyState title={`No verdict for ${ticker} yet`}>
            Press <strong>Ask the AI</strong> to run every safety check and collect both AI votes
            for {ticker}. Asking is always your click — it never runs by itself. If an AI checker
            is not set up, the answer fails closed to NO_TRADE (no trade suggested).
          </EmptyState>
        )}
        {ask.isPending && (
          <p className="text-sm text-muted-foreground" role="status">
            Running the safety checks and collecting both AI votes for {input.trim().toUpperCase() || ticker}…
          </p>
        )}

        {decision && input.trim().toUpperCase() !== decision.ticker && (
          <p className="rounded-lg border border-warn/40 p-3 text-sm text-warn" role="status">
            The verdict below is for {decision.ticker}, not {input.trim().toUpperCase() || "the ticker you typed"} — press Ask the AI for a fresh decision.
          </p>
        )}
        {decision && (
          <div className="space-y-3" aria-live="polite">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-lg font-bold">{decision.ticker}</span>
              <Badge variant={decision.decision === "BUY" ? "up" : "secondary"}>{decision.decision}</Badge>
              <span className="text-sm text-muted-foreground">
                {decision.decision === "BUY"
                  ? "Every safety check passed. This is a paper suggestion only — not a promise, and no order is placed."
                  : "No trade suggested — not enough evidence passed the safety checks."}{" "}
                {decision.decisionPlain ?? decision.decision_plain ?? ""}
              </span>
            </div>
            <div className="text-sm font-medium">
              Safety checks:{" "}
              {decision.gates.filter((g) => (g.status ? g.status === "pass" : g.passed)).length} passed
              {decision.gates.some((g) => g.status === "not_applicable")
                ? `, ${decision.gates.filter((g) => g.status === "not_applicable").length} not applicable`
                : ""}{" "}
              of {decision.gates.length}
            </div>
            {decision.plain_reasons && decision.plain_reasons.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {decision.plain_reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
            <div className="space-y-1.5">
              {decision.gates.map((g) => (
                <div key={g.name} className="flex items-start gap-2 text-sm">
                  {g.status === "not_applicable" ? (
                    <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  ) : g.passed ? (
                    <Check className="mt-0.5 size-4 shrink-0 text-up" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
                  )}
                  <span className="sr-only">
                    {g.status === "not_applicable"
                      ? "Not applicable: "
                      : g.passed
                        ? "Passed: "
                        : "Did not pass: "}
                  </span>
                  <span>
                    <strong>{g.name}</strong> — {g.detail}
                  </span>
                </div>
              ))}
            </div>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="rounded-lg border p-3">
                <div className="font-medium">DeepSeek — vote 1</div>
                <div className="text-muted-foreground">
                  Verdict: {String(decision.deepseek.verdict ?? "not_run")}
                  {typeof decision.deepseek.reason === "string" ? ` — ${decision.deepseek.reason}` : ""}
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="font-medium">Jev — vote 2</div>
                <div className="text-muted-foreground">
                  {typeof decision.jev.p === "number" && Number.isFinite(decision.jev.p) && decision.jev.p >= 0 && decision.jev.p <= 1
                    ? `p = ${(decision.jev.p as number).toFixed(2)} — Jev's forecast probability that the price rises more than 5% in the next 30 calendar days. A forecast, not a fact.`
                    : `Verdict: ${String(decision.jev.verdict ?? "not_run")}${typeof decision.jev.reason === "string" ? ` — ${decision.jev.reason}` : ""}`}
                </div>
              </div>
            </div>
            {decision.trace.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">Agent trace — every step, in order</summary>
                <ol className="mt-2 space-y-1">
                  {decision.trace.map((t, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="font-medium capitalize">{t.agent}:</span>
                      <span className="text-muted-foreground">{t.verdict} — {t.detail}</span>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            <p className="text-xs text-muted-foreground">
              Verdict at {new Date(decision.ts).toLocaleString()}
              {(decision as { duplicate?: boolean }).duplicate ? " (duplicate request — recorded verdict, AI not re-spent)" : ""}.
            </p>
            <p className="text-xs text-muted-foreground">{decision.researchNote}</p>
            <p className="text-xs text-muted-foreground">{decision.note}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
