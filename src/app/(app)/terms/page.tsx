import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
export const metadata: Metadata = pageMetadata({
  title: "Terms — Zero-Trust Trader",
  description:
    "Draft terms of use for legal review. Zero-Trust Trader is a research and paper-trading tool, not financial advice. No real orders are placed. You can lose money.",
  path: "/terms",
});
// Draft pending legal review (REG-01/08/09/11/15). Canonical labelling
// register: docs/ztt-2.0/legal-labelling.md (Sprint 7). No authorisation
// or compliance claim is made on this page.
export default function TermsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Terms of use" />
      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[15rem_1fr]">
        <nav className="space-y-1 border-t text-sm lg:sticky lg:top-40" aria-label="On this page">
          <a className="flex min-h-11 items-center gap-3 border-b hover:text-accent" href="#part-0"><span className="font-mono text-xs text-muted-foreground">01</span>What this is</a>
          <a className="flex min-h-11 items-center gap-3 border-b hover:text-accent" href="#part-1"><span className="font-mono text-xs text-muted-foreground">02</span>AI-generated output</a>
          <a className="flex min-h-11 items-center gap-3 border-b hover:text-accent" href="#part-2"><span className="font-mono text-xs text-muted-foreground">03</span>Crypto-assets, MiCA and the AMF</a>
          <a className="flex min-h-11 items-center gap-3 border-b hover:text-accent" href="#part-3"><span className="font-mono text-xs text-muted-foreground">04</span>Market data</a>
          <div className="flex flex-wrap gap-x-4 pt-4 text-accent">
            <Link className="py-3 underline" href="/privacy">Privacy</Link>
            <Link className="py-3 underline" href="/mentions-legales">Mentions légales</Link>
          </div>
        </nav>
        <article className="min-w-0 max-w-prose space-y-5 pb-4 text-base leading-7 [overflow-wrap:anywhere]">
      <p className="rounded-lg border border-warn/40 bg-warn/5 p-4 leading-6">
        Draft for legal review. These are not yet final terms. Whether public BUY/NO_TRADE verdicts are a
        regulated advice/recommendation service is unresolved (REG-01) and blocks wider use
        until reviewed. A &quot;not financial advice&quot; label does not settle that question.
      </p>
      <h2 id="part-0" className="scroll-mt-56 border-t pt-6 text-xl font-semibold tracking-tight">What this is</h2>
      <p>
        Zero-Trust Trader is a research and paper-trading tool. It is not financial advice, it
        promises no profit, and past momentum is not a prediction. You can lose money. Nothing
        here places a Real order; live trading is disabled. Your eToro Real account is read-only
        by default and Demo is optional; this app cannot place, modify or close orders, create
        accounts or move money. No strategy here has shown a measured edge after costs. Treat every verdict as an unproven research signal, not a recommendation to act.
      </p>
      <h2 id="part-1" className="scroll-mt-56 border-t pt-6 text-xl font-semibold tracking-tight">AI-generated output</h2>
      <p>
        DeepSeek and Jev outputs are AI-generated votes, labelled as such where they are shown.
        They are votes only: deterministic safety checks and a Risk veto decide, no AI alone
        approves, sizes or places a trade, and there is no human review of each AI output. AI
        output can be wrong, including confidently wrong. This page makes no claim of EU AI Act
        compliance or certification.
      </p>
      <h2 id="part-2" className="scroll-mt-56 border-t pt-6 text-xl font-semibold tracking-tight">Crypto-assets, MiCA and the AMF</h2>
      <p>
        Crypto rows are a catalogue and paper signals only. Zero-Trust Trader is not a
        crypto-asset service provider: it is not authorised under MiCA (no PSCA/CASP
        authorisation) and is not approved or supervised by the AMF. It offers no custody,
        exchange, transfer, order or advice service for crypto-assets. Crypto, especially meme
        coins, is extremely high risk — extreme volatility, thin liquidity and rug risk — and
        you can lose all the money you put in. Listing a crypto-asset here is not a
        recommendation.
      </p>
      <h2 id="part-3" className="scroll-mt-56 border-t pt-6 text-xl font-semibold tracking-tight">Market data</h2>
      <p>
        Market data may be delayed, incomplete or wrong. Verify before acting, and respect each
        provider&apos;s terms. Charts are rendered with TradingView Lightweight Charts; the data
        is not TradingView&apos;s. Yahoo Finance, Google, the SEC, eToro, DeepSeek and OpenRouter
        do not endorse this app.
      </p>
        </article>
      </div>
    </div>
  );
}
