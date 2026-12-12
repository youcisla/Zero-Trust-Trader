"use client";

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Brain, Check, Loader2, ShieldAlert, Sparkles } from "lucide-react";
import { api } from "@/lib/client";
import type { Decision } from "@/lib/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { useUi } from "@/lib/store";
import { friendlyError } from "./format";

export function AiPanel() {
  const ticker = useUi((s) => s.ticker);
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
          <Brain className="size-5" /> AI decision — DeepSeek (Free) + Jev (Premium)
        </CardTitle>
        <CardDescription>
          Five gates, all must pass for a BUY suggestion. Both AIs are votes only — no AI alone
          approves, sizes, or places a trade. Missing keys = NO_TRADE.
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
            }
          }}
        >
          <label htmlFor="ai-ticker" className="sr-only">Ticker</label>
          <input
            id="ai-ticker"
            value={input}
            onChange={(e) => setInput(e.target.value.toUpperCase())}
            placeholder="USO, AI.PA, PSX…"
            className="h-10 w-40 rounded-md border border-input bg-transparent px-3 text-sm tnum focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button type="submit" disabled={ask.isPending}>
            {ask.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
            Ask the AI
          </Button>
        </form>

        {ask.isError && (
          <p className="text-sm text-destructive" role="alert">Decision unavailable: {friendlyError(ask.error, "the AI decision could not be loaded. Please try again in a moment.")}</p>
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
              <span className="text-sm text-muted-foreground">{decision.decisionPlain ?? decision.decision_plain ?? ""}</span>
            </div>
            <div className="space-y-1.5">
              {decision.gates.map((g) => (
                <div key={g.name} className="flex items-start gap-2 text-sm">
                  {g.passed ? (
                    <Check className="mt-0.5 size-4 shrink-0 text-up" />
                  ) : (
                    <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" />
                  )}
                  <span>
                    <strong>{g.name}</strong> — {g.detail}
                  </span>
                </div>
              ))}
            </div>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="rounded-lg border p-3">
                <div className="font-medium">DeepSeek (Free)</div>
                <div className="text-muted-foreground">
                  Verdict: {String(decision.deepseek.verdict ?? "not_run")}
                  {typeof decision.deepseek.reason === "string" ? ` — ${decision.deepseek.reason}` : ""}
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="font-medium">Jev (Premium)</div>
                <div className="text-muted-foreground">
                  {typeof decision.jev.p === "number" && Number.isFinite(decision.jev.p) && decision.jev.p >= 0 && decision.jev.p <= 1
                    ? `p = ${(decision.jev.p as number).toFixed(2)} — a forecast, not a fact.`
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
            <p className="text-xs text-muted-foreground">{decision.researchNote}</p>
            <p className="text-xs text-muted-foreground">{decision.note}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
