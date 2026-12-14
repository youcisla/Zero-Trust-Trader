"use client";

// Decide: one symbol, the available evidence, one verdict, one paper ticket.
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
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground break-words">Decide: <span className="tabular-nums">{symbol}</span></p>
        <h1 className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl break-words">Is {symbol} worth a paper trade?</h1>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          Check the case for and against this one symbol before you commit to anything.
          No real order is placed here.{" "}
          <Link href="/markets" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            ← Back to all markets
          </Link>
        </p>
        <ol className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
          <li className="rounded-lg border p-3.5">
            <span className="mr-2 text-muted-foreground tnum">1.</span>
            <strong className="font-medium">Look at the chart.</strong>
            <span className="mt-1 block leading-6 text-muted-foreground">See where the price has actually been.</span>
          </li>
          <li className="rounded-lg border p-3.5">
            <span className="mr-2 text-muted-foreground tnum">2.</span>
            <strong className="font-medium">Read the verdict.</strong>
            <span className="mt-1 block leading-6 text-muted-foreground">Safety checks and AI votes can still say no.</span>
          </li>
          <li className="rounded-lg border p-3.5">
            <span className="mr-2 text-muted-foreground tnum">3.</span>
            <strong className="font-medium">Record a paper trade.</strong>
            <span className="mt-1 block leading-6 text-muted-foreground">Only if the verdict holds up. Practice money only.</span>
          </li>
        </ol>
      </div>
      <section aria-label="Step 1: chart" className="space-y-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Step 1 · Chart</h2>
        <HeroChart symbol={symbol} />
      </section>
      <section aria-label="Step 2: verdict" className="space-y-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Step 2 · Verdict</h2>
        <AiPanel
          symbol={symbol}
          onSelectSymbol={(t) => router.push(`/decide/${encodeURIComponent(t)}`)}
        />
      </section>
      <section aria-label="Step 3: paper trade" className="space-y-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Step 3 · Paper trade</h2>
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          The ticket comes last, on purpose. Use it only after the verdict above holds up.
        </p>
        <PaperTicket symbol={symbol} />
      </section>
      <NewsFeed symbol={symbol} />
      <p className="max-w-prose text-sm leading-6 text-muted-foreground">
        Strategy in use: {strategyId ?? "the default rulebook"}.{" "}
        <Link href="/markets#strategies" className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          change it in Markets
        </Link>
        . The strategy score is evidence strength, not a chance of winning.
      </p>
    </>
  );
}
