"use client";

// Decide: one symbol, the available evidence, one verdict, one paper ticket.
// The URL is the source of truth for the symbol; the Zustand ticker is a
// cache synced from it (nav links, chart, AI panel, paper ticket read it).
// Asking the AI is always an explicit click — never auto-run on navigation.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useUi } from "@/lib/store";
import { api, type HistoryResponse } from "@/lib/client";
import type { Decision, Gate } from "@/lib/types";
import { HeroChart } from "@/components/HeroChart";
import { AiPanel } from "@/components/AiPanel";
import { PaperTicket } from "@/components/PaperTicket";
import { NewsFeed } from "@/components/NewsFeed";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { StatusPill } from "@/components/ui/status-pill";
import { Card } from "@/components/ui/card";
import { formatPrice } from "@/components/format";

type GateState = "pass" | "blocked" | "not_applicable" | "not_run";

function gateState(g: Gate): GateState {
  if (g.status === "not_applicable") return "not_applicable";
  if (g.status === "not_run" || g.status === "unknown") return "not_run";
  if (g.status === "pass") return "pass";
  if (g.status === "fail") return "blocked";
  return g.passed ? "pass" : "blocked";
}

export function DecideClient({ symbol }: { symbol: string }) {
  const router = useRouter();
  const ticker = useUi((s) => s.ticker);
  const setTicker = useUi((s) => s.setTicker);
  const strategyId = useUi((s) => s.strategyId);
  const timeframe = useUi((s) => s.timeframe);
  const [decision, setDecision] = useState<Decision | null>(null);

  // URL -> store on mount and on symbol navigation.
  useEffect(() => {
    setTicker(symbol);
  }, [symbol, setTicker]);

  // The chart symbol input commits to the store on Enter/blur; when it
  // settles on a different symbol, replace (not push) the URL so the
  // address bar, the chart, the AI panel and the ticket can never
  // disagree. The re-check at fire time makes mount/navigation sync
  // above win over a stale timer.
  useEffect(() => {
    if (!ticker || ticker === symbol) return;
    const id = setTimeout(() => {
      const current = useUi.getState().ticker;
      if (current && current !== symbol) {
        router.replace(`/decide/${encodeURIComponent(current)}`);
      }
    }, 700);
    return () => clearTimeout(id);
  }, [ticker, symbol, router]);

  // Shared query with HeroChart (same key/options): no extra network call,
  // and the header price always names the symbol in the URL.
  const { data: history } = useQuery({
    queryKey: ["history", symbol, timeframe],
    queryFn: () => api<HistoryResponse>(`/api/history?ticker=${encodeURIComponent(symbol)}&timeframe=${timeframe}`),
    refetchInterval: timeframe === "1D" || timeframe === "1W" ? 30_000 : timeframe === "MAX" || timeframe === "5Y" ? false : 60_000,
    staleTime: timeframe === "MAX" || timeframe === "5Y" ? 10 * 60_000 : 30_000,
  });
  const candles = history?.candles ?? [];
  const lastCandle = candles.length ? candles[candles.length - 1] : undefined;
  const priceLabel =
    lastCandle && Number.isFinite(lastCandle.close)
      ? formatPrice(symbol, lastCandle.close, lastCandle.close < 1 ? 4 : 2)
      : "—";

  const verdict = decision?.decision ?? null;
  const verdictLabel = verdict ?? "No verdict yet";
  const verdictTone = verdict === "BUY" ? "up" : verdict === "NO_TRADE" ? "warn" : "neutral";

  const riskGate = decision?.gates.find((g) => g.id === "risk");
  const riskRecheck = decision?.gates.find((g) => g.id === "risk_recheck");
  const riskState = decision ? (riskGate ? gateState(riskGate) : "missing") : "pending";
  const riskTone =
    riskState === "pass"
      ? "up"
      : riskState === "blocked" || riskState === "not_run"
        ? "warn"
        : "neutral";
  const riskLabel =
    riskState === "pass"
      ? "Clear"
      : riskState === "blocked"
        ? "Vetoed"
        : riskState === "not_run"
          ? "Not run"
          : riskState === "missing"
            ? "Missing"
            : riskState === "pending"
              ? "Not run yet"
              : "Not applicable";
  const riskReason = riskGate ? riskGate.plain ?? riskGate.detail ?? "—" : "—";

  const blockers = decision
    ? decision.gates.filter((g) => {
        const s = gateState(g);
        return s === "blocked" || s === "not_run";
      })
    : [];
  const gaps = decision?.plain_reasons ?? decision?.reasons ?? [];

  return (
    <>
      <PageHeader
        title={`Decide · ${symbol}`}
        description="Verdict first, then why it stands, what could block it and the evidence behind it. No real order is placed here."
        meta={
          <Link
            href="/markets"
            className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            ← Back to Markets
          </Link>
        }
        actions={
          <div role="group" aria-label="Verdict" className="flex flex-wrap items-center gap-2">
            <StatusPill tone={verdictTone}>{verdictLabel}</StatusPill>
            <span className="font-mono text-base font-semibold tnum">{symbol}</span>
            <span className="font-mono text-base tnum" title="Latest close">{priceLabel}</span>
          </div>
        }
      />

      <section aria-labelledby="why-heading" className="space-y-3">
        <SectionHeader
          id="why-heading"
          title="Why"
          description="Agent votes, safety checks and the deterministic rationale behind the verdict. Missing data stays missing and fails closed."
        />
        <AiPanel
          symbol={symbol}
          onSelectSymbol={(t) => router.push(`/decide/${encodeURIComponent(t)}`)}
          onDecisionChange={setDecision}
        />
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          Strategy in use: <span className="font-mono">{strategyId ?? "the default rulebook"}</span>.{" "}
          <Link href="/markets#strategies" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            change it in Markets
          </Link>
          . The strategy score is evidence strength, not a chance of winning.
        </p>
      </section>

      <section aria-labelledby="risk-veto-heading" className="space-y-3">
        <SectionHeader
          id="risk-veto-heading"
          title="Risk veto"
          description="Risk has the final veto. One veto means NO_TRADE — no agent or AI vote can override it."
        />
        <Card className="space-y-2 p-panel">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={riskTone}>{riskLabel}</StatusPill>
            {riskGate && typeof riskGate.value === "number" && typeof riskGate.threshold === "number" ? (
              <span className="text-data text-muted-foreground">
                Amount <span className="font-mono tnum">€{riskGate.value.toFixed(2)}</span> · max position{" "}
                <span className="font-mono tnum">€{riskGate.threshold.toFixed(2)}</span>
              </span>
            ) : null}
          </div>
          {riskState === "pending" ? (
            <p className="max-w-prose text-sm leading-6 text-muted-foreground">
              No check has run for {symbol} yet. Ask the AI above to run the safety checks. Until then missing evidence stays fail-closed: NO_TRADE (no trade suggested).
            </p>
          ) : riskState === "missing" ? (
            <p className="max-w-prose text-sm leading-6 text-muted-foreground">
              No risk gate result came back, so the block reason is “—”. A missing risk check fails closed: NO_TRADE (no trade suggested).
            </p>
          ) : riskState === "blocked" || riskState === "not_run" ? (
            <p className="max-w-prose text-sm leading-6">
              <span className="font-medium">Risk veto:</span> {riskGate?.name ?? "Risk check"} — {riskReason}
            </p>
          ) : (
            <p className="max-w-prose text-sm leading-6 text-muted-foreground">
              {riskReason}
            </p>
          )}
          {riskRecheck && gateState(riskRecheck) !== "pass" && gateState(riskRecheck) !== "not_applicable" ? (
            <p className="max-w-prose text-sm leading-6">
              <span className="font-medium">Risk recheck:</span> {riskRecheck.plain ?? riskRecheck.detail ?? "—"}
            </p>
          ) : null}
        </Card>
      </section>

      <section aria-labelledby="evidence-heading" className="space-y-3">
        <SectionHeader
          id="evidence-heading"
          title="Evidence"
          description={`Headlines, sources and the price chart for ${symbol}. Missing data renders as “—” and is never invented.`}
        />
        <NewsFeed symbol={symbol} />
        <HeroChart symbol={symbol} />
      </section>

      <section aria-labelledby="changes-heading" className="space-y-3">
        <SectionHeader
          id="changes-heading"
          title="What would change this"
          description="Gaps, unknowns and fail-closed reasons behind the verdict. A check that did not run counts against a BUY, never for it."
        />
        <Card className="space-y-3 p-panel text-sm leading-6">
          {!decision ? (
            <p className="max-w-prose text-muted-foreground">
              No verdict for {symbol} yet. Ask the AI above to run the safety checks; a fresh verdict is the only way past NO_TRADE (no trade suggested). Until a check runs, missing evidence stays fail-closed.
            </p>
          ) : (
            <>
              {blockers.length > 0 ? (
                <>
                  <p className="max-w-prose">These checks currently block a BUY. Each one would need to pass before a paper buy is suggested:</p>
                  <ul className="list-disc space-y-1.5 pl-5">
                    {blockers.map((g) => (
                      <li key={g.id ?? g.name}>
                        <span className="font-medium">{g.name}</span>
                        <span className="text-muted-foreground"> — {g.plain ?? g.detail ?? "—"}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : decision.decision === "BUY" ? (
                <p className="max-w-prose text-muted-foreground">
                  No check is blocking a BUY right now. Prices, headlines and risk limits move, so ask again for a fresh verdict before acting; a later check can still return NO_TRADE.
                </p>
              ) : (
                <p className="max-w-prose text-muted-foreground">
                  No gate is listed as blocked, so the gap is the verdict itself. Ask again for a fresh check; missing data stays fail-closed as NO_TRADE.
                </p>
              )}
              {gaps.length > 0 && (
                <div className="space-y-1.5 border-t pt-3">
                  <p className="font-medium">Deterministic reasons</p>
                  <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                    {gaps.map((r, i) => (
                      <li key={`${i}-${r}`}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="border-t pt-3 text-data leading-5 text-muted-foreground">
                Fail-closed: missing AI keys, unknown fundamentals, zero headlines or a missing risk result never count as a pass. The answer stays NO_TRADE.
              </p>
            </>
          )}
        </Card>
      </section>

      <section aria-labelledby="paper-ticket-heading" className="space-y-3">
        <SectionHeader
          id="paper-ticket-heading"
          title="Paper ticket"
          description="Paper trading · no real orders. Record a practice trade only after the verdict above holds up."
        />
        <PaperTicket symbol={symbol} />
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          Not financial advice. You can lose money.
        </p>
      </section>
    </>
  );
}
