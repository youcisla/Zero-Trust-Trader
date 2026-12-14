"use client";

// Decide: one symbol, full evidence, one verdict, one paper ticket.
// The URL is the source of truth for the symbol; the Zustand ticker is a
// cache synced from it (nav links, chart, AI panel, paper ticket read it).
// Asking the AI is always an explicit click — never auto-run on navigation.
import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useUi } from "@/lib/store";
import { HeroChart } from "@/components/HeroChart";
import { AiPanel } from "@/components/AiPanel";
import { PaperTicket } from "@/components/PaperTicket";
import { NewsFeed } from "@/components/NewsFeed";

export function DecideClient({ symbol }: { symbol: string }) {
  const router = useRouter();
  const ticker = useUi((s) => s.ticker);
  const setTicker = useUi((s) => s.setTicker);
  const strategyId = useUi((s) => s.strategyId);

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

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl break-words">Decide: <span className="tabular-nums">{symbol}</span></h1>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          Should you paper-trade {symbol}? Here is the case for and against. Chart, safety checks, AI votes,
          news and the paper ticket for this one symbol. No real order is placed here.{" "}
          <Link href="/markets" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            ← Back to all markets
          </Link>
        </p>
      </div>
      <HeroChart symbol={symbol} />
      <div className="grid gap-4 lg:grid-cols-2">
        <AiPanel
          symbol={symbol}
          onSelectSymbol={(t) => router.push(`/decide/${encodeURIComponent(t)}`)}
        />
        <PaperTicket symbol={symbol} />
      </div>
      <NewsFeed symbol={symbol} />
      <p className="max-w-prose text-sm leading-6 text-muted-foreground">
        Strategy in use: {strategyId ?? "the default rulebook"} —{" "}
        <Link href="/markets#strategies" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          change it in Markets
        </Link>
        . The strategy score is evidence strength, not a chance of winning.
      </p>
    </>
  );
}
