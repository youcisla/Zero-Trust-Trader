"use client";

// Evidence: is any of this actually working, measured?
// Verdict and sample size first, performance second, and performance
// only once the ledger has enough resolved rows to support it.
// EvidencePanel reads /api/ledger/evidence and renders only what the
// ledger returned; the methodology card below it is fixed in advance.
import Link from "next/link";
import { EvidencePanel } from "@/components/EvidencePanel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const RULES: { title: string; body: string }[] = [
  {
    title: "NO_TRADE counts too",
    body: "Recorded decisions are counted, including NO_TRADE. Counting only the trades taken would flatter the record.",
  },
  {
    title: "Fixed horizons, after costs",
    body: "Outcomes are marked at 1, 5, 21 and 63 trading days against a benchmark, after estimated costs. Returns use adjusted closing prices (dividends and splits included), measured from the trading day after the decision. That is a measurement convention, not a simulated fill price. The world-market benchmark is converted into euros so currency moves do not flatter or punish the result.",
  },
  {
    title: "The AIs have to earn their place",
    body: "Safety checks alone are compared with safety checks plus AI votes. DeepSeek and Jev are votes only, and this comparison is how we find out whether their vetoes help.",
  },
  {
    title: "No claim on a small sample",
    body: "No comparison is claimed before at least 50 resolved decisions on each side of the threshold. Small samples are labelled as small, however good a single trade felt.",
  },
];

export function EvidenceClient() {
  return (
    <>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Evidence</p>
        <h1 className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl">Can we trust the bot yet?</h1>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          The ledger below is meant to answer that, slowly. Until it has enough resolved
          decisions, the answer stays “not proven”. Progress looks like this: a decision is
          recorded, including NO_TRADE decisions, then it resolves over the following trading
          days. No claim is made until at least 50 decisions have resolved on each side of the
          threshold.
          Come back as the count grows.
        </p>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-muted-foreground">
          <strong className="font-medium text-foreground">Next:</strong> check the verdict and
          how far the sample has got below, before believing any performance number.
        </p>
      </div>
      <EvidencePanel />
      <Card>
        <CardHeader>
          <CardTitle>How evidence will be judged here</CardTitle>
          <CardDescription>
            These rules were fixed in advance, so results should not be re-tuned after the fact.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <ol className="grid gap-4 sm:grid-cols-2">
            {RULES.map((rule, i) => (
              <li key={rule.title} className="rounded-lg border p-3.5">
                <h3 className="font-medium">
                  <span className="mr-2 text-muted-foreground tnum">{i + 1}.</span>
                  {rule.title}
                </h3>
                <p className="mt-1 leading-6 text-muted-foreground">{rule.body}</p>
              </li>
            ))}
          </ol>
          <p className="max-w-prose leading-6 text-muted-foreground">
            Research context: Wang et al. (arXiv 2611.19530) found 0 of 91 LLM trading-agent runs
            had significant risk-adjusted alpha. Most of the return was market exposure. That is
            why the burden of proof here sits on the ledger, not on the models.
          </p>
          <p className="flex flex-wrap gap-x-2 gap-y-1">
            <Link
              href="/risk"
              className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              See the activity log and risk controls
            </Link>
            <span aria-hidden="true" className="inline-flex min-h-11 items-center text-muted-foreground">
              ·
            </span>
            <Link
              href="/markets"
              className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Pick a symbol and ask the AI
            </Link>
          </p>
        </CardContent>
      </Card>
    </>
  );
}
