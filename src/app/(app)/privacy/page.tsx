import type { Metadata } from "next";
export const metadata: Metadata = { title: "Privacy — Zero-Trust Trader" };
// Placeholder pending legal review (REG-06): factual description of
// what the code does today, not a legal conclusion.
export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-3xl space-y-4 text-sm leading-6">
      <h1 className="text-2xl font-semibold tracking-tight">Privacy</h1>
      <p className="rounded-lg border border-warn/40 p-3">
        Draft for legal review — not yet a final privacy notice. Do not rely on it as one.
      </p>
      <p>
        What the app does today: eToro sign-in uses OAuth; the access token is kept only in an
        encrypted, httpOnly cookie in your browser and is used to read your own portfolio
        (Real read-only by default, Demo optional). The app places no orders and moves no money.
      </p>
      <p>
        Decision requests are recorded in a measurement ledger (symbol, gate results, AI verdict
        hashes, costs) with no account identifiers, session data or raw headlines. Paper trades
        and activity are in-memory per server instance unless durable storage is provisioned.
        Theme and Real/Demo choice are stored in your browser local storage.
      </p>
      <p>
        Third parties involved when you use the app: eToro (sign-in/portfolio), Yahoo Finance
        (prices/news), Google News (headlines), SEC EDGAR (filings), DeepSeek and Jev via
        OpenRouter (AI votes on gate context, which includes sanitised headlines), Vercel
        (hosting), and Upstash if durable storage is provisioned. A processor/transfer map and
        retention periods still need legal review before any wider use.
      </p>
    </article>
  );
}
