"use client";

// Decide: one symbol, the available evidence, one verdict, one paper ticket.
// The URL is the source of truth for the symbol; the Zustand ticker is a
// cache synced from it (nav links, chart, AI panel, paper ticket read it).
// Asking the AI is always an explicit click — never auto-run on navigation.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useHistory } from "@/lib/use-history";
import { useUi } from "@/lib/store";
import type { Decision, Gate } from "@/lib/types";
import { HeroChart } from "@/components/HeroChart";
import { AiPanel } from "@/components/AiPanel";
import { PaperTicket } from "@/components/PaperTicket";
import { NewsFeed } from "@/components/NewsFeed";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { StatusPill } from "@/components/ui/status-pill";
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
  const timeframe = useUi((s) => s.timeframe);
  const [result, setDecision] = useState<Decision | null>(null);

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
  const { data: history } = useHistory(symbol, timeframe, false);
  const candles = history?.candles ?? [];
  const lastCandle = candles.length ? candles[candles.length - 1] : undefined;
  const priceLabel =
    lastCandle && Number.isFinite(lastCandle.close)
      ? formatPrice(symbol, lastCandle.close, lastCandle.close < 1 ? 4 : 2)
      : "—";

  const decision = result?.ticker === symbol ? result : null;
  const verdict = decision?.decision ?? null;
  const verdictLabel = verdict ?? "No verdict yet";
  const verdictTone = verdict === "BUY" ? "up" : verdict === "NO_TRADE" ? "warn" : "neutral";

  const risks = decision?.gates.filter((g) => g.id === "risk" || g.id?.startsWith("risk_")) ?? [];
  const [ticket, setTicket] = useState<string | null>(null);
  const blockers = decision
    ? decision.gates.filter((g) => {
        const s = gateState(g);
        return s === "blocked" || s === "not_run";
      })
    : [];

  return (
    <>
      <PageHeader
        title={`Decide · ${symbol}`}
        description="Check the sources and request a verdict. A risk veto blocks a BUY even if both AI votes agree."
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

      <nav aria-label="Decision review" className="grid grid-cols-3 divide-x border-y">
        {([
          ["checks", "Checks", decision ? verdictLabel : "On request"],
          ["evidence", "Evidence", candles.length ? timeframe + " history" : "Chart & news"],
          ["practice", "Paper ticket", ticket === symbol ? "Open" : "Optional"],
        ] as const).map(([id, label, detail], i) => (
          <a key={id} href={"#" + id} className="px-2 py-3 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:px-5">
            <span className="block text-sm font-medium"><span className="mr-2 hidden font-mono text-muted-foreground sm:inline">0{i + 1}</span>{label}</span>
            <span className="mt-1 block text-xs text-muted-foreground">{detail}</span>
          </a>
        ))}
      </nav>
      <section id="checks" aria-label="Decision checks" className="grid scroll-mt-24 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <AiPanel
          symbol={symbol}
          onSelectSymbol={(t) => router.push(`/decide/${encodeURIComponent(t)}`)}
          onDecisionChange={setDecision}
        />
        <aside className="space-y-4 border-y py-4 text-sm leading-6">
          <Link className="inline-flex min-h-11 items-center text-accent underline underline-offset-4" href={`/practice?ticker=${encodeURIComponent(symbol)}`}>Practice with {symbol}</Link>
          <h2 className="font-semibold">Risk veto</h2>
          {risks.length ? risks.map((g) => (
            <details key={g.id} open={gateState(g) === "blocked"}>
              <summary className="cursor-pointer py-2.5">{g.name} · <strong>{gateState(g).replaceAll("_", " ")}</strong></summary>
              <p className="break-words text-muted-foreground">{g.plain ?? g.detail ?? "—"}</p>
            </details>
          )) : (
            <p>{decision ? "Missing risk result. Treat this as NO_TRADE." : "No checks yet. The server checks the kill switch, position limits and paper exposure."}</p>
          )}
          <div className="border-t pt-3">
            <h3 className="font-medium">{blockers.length ? blockers.length + " failed or incomplete checks" : "Next step"}</h3>
            <p className="text-muted-foreground">
              {blockers[0] ? blockers[0].plain ?? blockers[0].detail ?? blockers[0].name :
                verdict === "NO_TRADE" ? "No trade suggested. Review the decision reasons." :
                "Check the latest close and source dates before recording any practice trade."}
            </p>
          </div>
          <div className="flex flex-wrap gap-x-4 underline underline-offset-4">
            <a className="py-2.5" href="#evidence">Review evidence</a>
            <Link className="py-2.5" href="/risk">Risk settings</Link>
          </div>
        </aside>
      </section>
      <section id="evidence" aria-labelledby="evidence-heading" className="scroll-mt-24 space-y-3">
        <SectionHeader id="evidence-heading" title={"Evidence for " + symbol} />
        <HeroChart symbol={symbol} />
        <details className="border-y">
          <summary className="cursor-pointer py-4 font-medium">Headlines and sources for {symbol}</summary>
          <NewsFeed symbol={symbol} />
        </details>
      </section>
      <section id="practice" aria-label="Paper ticket" className="scroll-mt-24 space-y-3">
        <SectionHeader title="Paper trading · no real orders"
          description={verdict === "BUY"
            ? "The suggestion covers the assessed amount only. Editing a ticket does not run a new assessment."
            : "No buy suggested. A manual practice record is separate from the decision and cannot change it."}
        />
        {ticket !== symbol ? (
          <button type="button" className="min-h-11 rounded-md border px-4 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setTicket(symbol)}>
            Open paper ticket for {symbol}
          </button>
        ) : (
          <div tabIndex={-1} ref={focusTicket}>
            <PaperTicket symbol={symbol} />
          </div>
        )}
        <p className="text-sm text-muted-foreground">Not financial advice. You can lose money.</p>
      </section>
    </>
  );
}

function focusTicket(node: HTMLDivElement | null) {
  node?.focus();
}
