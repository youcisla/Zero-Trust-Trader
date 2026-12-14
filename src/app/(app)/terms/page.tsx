import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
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
    <article className="mx-auto max-w-prose space-y-4 pb-4 text-sm leading-6">
      <h1 className="text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl">Terms of use</h1>
      <p className="rounded-lg border border-warn/40 p-4 leading-6">
        Draft for legal review. These are not yet final terms. Whether public BUY/NO_TRADE verdicts are a
        regulated advice/recommendation service is unresolved (REG-01) and blocks wider use
        until reviewed. A &quot;not financial advice&quot; label does not settle that question.
      </p>
      <h2 className="pt-4 text-base font-semibold leading-6 tracking-tight">What this is</h2>
      <p>
        Zero-Trust Trader is a research and paper-trading tool. It is not financial advice, it
        promises no profit, and past momentum is not a prediction. You can lose money. Nothing
        here places a Real order; live trading is disabled. Your eToro Real account is read-only
        by default and Demo is optional; this app cannot place, modify or close orders, create
        accounts or move money. No strategy here has shown a measured edge after costs. Treat every verdict as an unproven research signal, not a recommendation to act.
      </p>
      <h2 className="pt-4 text-base font-semibold leading-6 tracking-tight">AI-generated output</h2>
      <p>
        DeepSeek and Jev outputs are AI-generated votes, labelled as such where they are shown.
        They are votes only: deterministic safety checks and a Risk veto decide, no AI alone
        approves, sizes or places a trade, and there is no human review of each AI output. AI
        output can be wrong, including confidently wrong. This page makes no claim of EU AI Act
        compliance or certification.
      </p>
      <h2 className="pt-4 text-base font-semibold leading-6 tracking-tight">Crypto-assets, MiCA and the AMF</h2>
      <p>
        Crypto rows are a catalogue and paper signals only. Zero-Trust Trader is not a
        crypto-asset service provider: it is not authorised under MiCA (no PSCA/CASP
        authorisation) and is not approved or supervised by the AMF. It offers no custody,
        exchange, transfer, order or advice service for crypto-assets. Crypto, especially meme
        coins, is extremely high risk — extreme volatility, thin liquidity and rug risk — and
        you can lose all the money you put in. Listing a crypto-asset here is not a
        recommendation.
      </p>
      <h2 className="pt-4 text-base font-semibold leading-6 tracking-tight">Market data</h2>
      <p>
        Market data may be delayed, incomplete or wrong. Verify before acting, and respect each
        provider&apos;s terms. Charts are rendered with TradingView Lightweight Charts; the data
        is not TradingView&apos;s. Yahoo Finance, Google, the SEC, eToro, DeepSeek and OpenRouter
        do not endorse this app.
      </p>
    </article>
  );
}
