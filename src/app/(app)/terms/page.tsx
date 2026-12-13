import type { Metadata } from "next";
export const metadata: Metadata = { title: "Terms — Zero-Trust Trader" };
// Placeholder pending legal review (REG-01/08).
export default function TermsPage() {
  return (
    <article className="mx-auto max-w-3xl space-y-4 text-sm leading-6">
      <h1 className="text-2xl font-semibold tracking-tight">Terms of use</h1>
      <p className="rounded-lg border border-warn/40 p-3">
        Draft for legal review — not yet final terms. Whether public BUY/NO_TRADE verdicts are a
        regulated advice/recommendation service is unresolved (REG-01) and blocks wider use
        until reviewed.
      </p>
      <p>
        Zero-Trust Trader is a research and paper-trading tool. It is not financial advice, it
        promises no profit, and past momentum is not a prediction. You can lose money. Nothing
        here places a Real order; live trading is disabled. AI outputs are votes only and can be
        wrong. Market data may be delayed, incomplete or wrong — verify before acting, and
        respect each provider&apos;s terms.
      </p>
    </article>
  );
}
