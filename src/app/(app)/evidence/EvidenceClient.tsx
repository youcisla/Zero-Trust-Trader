"use client";

// Evidence: is any of this actually working, measured?
// Sample size first, performance second. EvidencePanel (ledger workstream)
// reads /api/ledger/evidence and renders only what the ledger returned;
// the methodology card below it is fixed in advance.
import Link from "next/link";
import { EvidencePanel } from "@/components/EvidencePanel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function EvidenceClient() {
  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Evidence</h1>
        <p className="text-sm text-muted-foreground">
          Is any of this actually working, measured? — and until the ledger says
          otherwise, the answer is “not proven”, however good a single trade felt.
        </p>
      </div>
      <EvidencePanel />
      <Card>
        <CardHeader>
          <CardTitle>How evidence will be judged here</CardTitle>
          <CardDescription>Fixed in advance, so results cannot be re-tuned after the fact.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <ul className="list-disc space-y-1 pl-5">
            <li>Every decision is recorded, including NO_TRADE — only counting the trades taken would flatter the record.</li>
            <li>Outcomes are marked at fixed horizons (1 / 5 / 21 / 63 trading days) against a benchmark, after estimated costs. Returns use adjusted closing prices (dividends/splits included), measured from the trading day after the decision — a measurement convention, not a simulated fill price — and the world-market benchmark is converted into euros so currency moves do not flatter or punish the result.</li>
            <li>Safety checks alone are compared with safety checks + AI votes, so the AIs must earn their place. DeepSeek and Jev are votes only.</li>
            <li>No comparison is claimed before at least 50 resolved decisions. Small samples are labelled, not spun.</li>
            <li>Research context: Wang et al. (arXiv 2611.19530) found 0 of 91 LLM trading-agent runs had significant risk-adjusted alpha — most return was market exposure, not skill.</li>
          </ul>
          <p>
            <Link href="/risk" className="underline underline-offset-4">
              See the activity log and risk controls
            </Link>{" "}
            ·{" "}
            <Link href="/markets" className="underline underline-offset-4">
              Pick a symbol and ask the AI
            </Link>
          </p>
        </CardContent>
      </Card>
    </>
  );
}
