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
  const { data: history, dataUpdatedAt, isError } = useHistory(symbol, timeframe, false);
  const candles = history?.ticker === symbol ? history.candles : [];
  const lastCandle = candles.length ? candles[candles.length - 1] : undefined;
  const priceLabel =
    lastCandle && Number.isFinite(lastCandle.close)
      ? lastCandle.close.toLocaleString(undefined, { maximumSignificantDigits: 7 })
      : "—";

  const decision = result?.ticker === symbol ? result : null;
  const verdict = decision?.decision ?? null;
  const verdictLabel = verdict ?? "No verdict yet";
  const verdictTone = verdict === "BUY" ? "up" : verdict === "NO_TRADE" ? "warn" : "neutral";

  const risks = decision?.gates.filter((g) => g.id === "risk" || g.id?.startsWith("risk_")) ?? [];
  const blockers = decision
    ? decision.gates.filter((g) => {
        const s = gateState(g);
        return s === "blocked" || s === "not_run";
      })
    : [];

  const [openedTicket, setOpenedTicket] = useState<string | null>(null);
  const [view, setView] = useState("Chart");
  const source = history?.ticker === symbol ? history : null;
  const screens = ["Chart", "News", "Risk"];

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title={`Decide · ${symbol}`}
        description={
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span className="font-mono text-lg text-foreground">{priceLabel} {source?.currency ?? ""}</span>
            <span>{source?.price_as_of ? "Yahoo Finance · delayed · " + new Date(source.price_as_of).toLocaleString() : "Quote date unavailable"}</span>
          </span>
        }
        meta={isError ? "Refresh failed. Any retained quote may be stale." :
          source ? (source.currency ? "" : "Currency unavailable. ") + "Last refresh " + new Date(dataUpdatedAt).toLocaleTimeString() : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-x-5 text-sm">
            <Link href="/markets" className="inline-flex min-h-11 items-center hover:underline">Markets</Link>
            <Link className="inline-flex min-h-11 items-center hover:underline" href={`/research?ticker=${encodeURIComponent(symbol)}`}>Test a rule</Link>
            <Link className="inline-flex min-h-11 items-center text-accent hover:underline" href={`/practice?ticker=${encodeURIComponent(symbol)}`}>Practice with {symbol}</Link>
          </div>
        }
      />
      <div className="grid min-w-0 items-start border-t xl:grid-cols-[minmax(0,1fr)_minmax(22rem,35%)]">
        <section id="practice" className="min-w-0 space-y-3 pb-5 xl:pr-5" aria-label="Review evidence">
          <div className="flex flex-wrap items-center justify-between border-b">
            <div className="flex" role="group" aria-label="Review panel">
              {screens.map(name => <button key={name} type="button" aria-pressed={view === name}
                onClick={() => setView(name)}
                className="min-h-12 border-b-2 border-transparent px-2.5 text-sm font-medium hover:bg-muted aria-pressed:border-accent aria-pressed:text-accent sm:px-4">
                {name}{name === "Risk" && blockers.length > 0 ? " (" + blockers.length + ")" : ""}
              </button>)}
              <button type="button" aria-pressed={view === "Ticket"} onClick={() => { setOpenedTicket(symbol); setView("Ticket"); }}
                className="min-h-12 border-b-2 border-transparent px-2.5 text-sm font-medium hover:bg-muted aria-pressed:border-accent aria-pressed:text-accent sm:px-4">
                <span className="sr-only">Open paper ticket for {symbol}</span><span aria-hidden="true">Ticket</span>
              </button>
            </div>
            <a href="#checks" className="inline-flex min-h-11 items-center text-sm text-accent underline underline-offset-4 xl:hidden">Checks</a>
          </div>
          {view === "Chart" && <HeroChart symbol={symbol} />}
          {view === "News" && <NewsFeed symbol={symbol} />}
          {view === "Risk" && <section className="space-y-4 py-3 text-sm leading-6">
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
          <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/risk">Risk settings</Link>
          </section>}
          {(view === "Ticket" || openedTicket === symbol) && <div hidden={view !== "Ticket"} className="space-y-3 py-3">
            <SectionHeader title="Paper trading · no real orders"
              description={verdict === "BUY"
                ? "The suggestion covers the assessed amount only. Editing a ticket does not run a new assessment."
                : "No buy suggested. A manual practice record is separate from the decision and cannot change it."}
            />
            <PaperTicket key={symbol} symbol={symbol} />
            <p className="text-sm text-muted-foreground">Not financial advice. You can lose money.</p>
          </div>}
        </section>
        <section id="checks" aria-label="Decision checks" className="min-w-0 scroll-mt-24 border-t pt-4 xl:border-l xl:border-t-0 xl:pl-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <StatusPill tone={verdictTone}>{verdictLabel}</StatusPill>
            <span className="text-xs text-muted-foreground">Paper trading · no real orders</span>
          </div>
          <AiPanel symbol={symbol} onSelectSymbol={t => router.push(`/decide/${encodeURIComponent(t)}`)}
            onDecisionChange={setDecision} />
        </section>
      </div>
    </div>
  );
}
