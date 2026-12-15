import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
export const metadata: Metadata = pageMetadata({
  title: "Privacy — Zero-Trust Trader",
  description:
    "Draft privacy notice for legal review: what the app does today with eToro sign-in, cookies, browser storage and AI processing. Paper trading — no real orders are placed.",
  path: "/privacy",
});
// Draft pending legal review (REG-06/07): factual description of what
// the code does today, not a legal conclusion. Canonical labelling
// register: docs/ztt-2.0/legal-labelling.md (Sprint 7).
export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Privacy" />
      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[15rem_1fr]">
        <nav className="space-y-1 border-t text-sm lg:sticky lg:top-40" aria-label="On this page">
          <a className="flex min-h-11 items-center gap-3 border-b hover:text-accent" href="#part-0"><span className="font-mono text-xs text-muted-foreground">01</span>What the app does today</a>
          <a className="flex min-h-11 items-center gap-3 border-b hover:text-accent" href="#part-1"><span className="font-mono text-xs text-muted-foreground">02</span>Cookies and browser storage</a>
          <a className="flex min-h-11 items-center gap-3 border-b hover:text-accent" href="#part-2"><span className="font-mono text-xs text-muted-foreground">03</span>AI processing</a>
          <a className="flex min-h-11 items-center gap-3 border-b hover:text-accent" href="#part-3"><span className="font-mono text-xs text-muted-foreground">04</span>Third parties</a>
          <div className="flex flex-wrap gap-x-4 pt-4 text-accent">
            <Link className="py-3 underline" href="/terms">Terms</Link>
            <Link className="py-3 underline" href="/mentions-legales">Mentions légales</Link>
          </div>
        </nav>
        <article className="min-w-0 max-w-prose space-y-5 pb-4 text-base leading-7 [overflow-wrap:anywhere]">
      <p className="rounded-lg border border-warn/40 bg-warn/5 p-4 leading-6">
        Draft for legal review. This is not yet a final privacy notice. Do not rely on it as one.
        Controller identity, retention periods and a rights contact still have to be completed
        by the owner and checked by counsel before any wider use.
      </p>
      <h2 id="part-0" className="scroll-mt-56 border-t pt-6 text-xl font-semibold tracking-tight">What the app does today</h2>
      <p>
        eToro sign-in uses OAuth and asks for your email and profile plus read-only access to your
        Real and Demo portfolios, balances and market data. Your email and profile are not stored;
        only a hashed account subject is kept in the session cookie. The access token is kept only
        in an encrypted, httpOnly cookie in your browser and is used to read your own portfolio
        (Real shown first, Demo if you switch). The app places no orders and moves no money. Disconnecting deletes the cookie
        and asks eToro to revoke the token.
      </p>
      <p>
        Decision requests are recorded in a measurement ledger (symbol, gate results, AI verdict
        hashes, model/prompt versions, costs) with no account identifiers, session data or raw
        headlines. Paper trades and activity are in-memory per server instance unless durable
        storage is provisioned. Sanitised, bounded client-error and security (CSP) reports may
        be logged without cookies or account data; rate limiting uses your IP address
        transiently.
      </p>
      <h2 id="part-1" className="scroll-mt-56 border-t pt-6 text-xl font-semibold tracking-tight">Cookies and browser storage</h2>
      <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
        <li>
          <code className="break-all text-[0.8125rem]">ztt_etoro</code> cookies (httpOnly, Secure, SameSite=Lax, 1 hour; split into
          numbered parts when the encrypted session is large) — encrypted eToro session so
          you stay signed in.
        </li>
        <li>
          <code className="break-all text-[0.8125rem]">ztt_oauth_*</code> cookies (httpOnly, Secure, SameSite=Lax, 10 minutes, sign-in
          path only, one per sign-in attempt) — signed sign-in state that protects the OAuth
          redirect, including when you sign in from more than one tab.
        </li>
        <li>
          <code className="break-all text-[0.8125rem]">ztt-theme</code> and <code className="break-all text-[0.8125rem]">ztt-account-v2</code> in local storage — your theme
          and Real/Demo view choice, kept until you clear site data (disconnect clears the
          account choice).
        </li>
        <li>
          <code className="break-all text-[0.8125rem]">ztt-journey-v1</code> in local storage — first/last visit, recent symbols you
          viewed, and last-known connection account (Real/Demo), emergency-stop and AI-readiness
          state, so the app can show what changed since your last visit. No balances, positions
          or secrets. Kept until you use “Clear saved journey”, clear site data, or disconnect
          (disconnect clears it).
        </li>
        <li>
          <code className="break-all text-[0.8125rem]">ztt-signin-started-at</code> in session storage, a timestamp set when you
          start eToro sign-in, so the login page can tell you if sign-in did not finish.
          It is cleared when you connect, dismiss the message, or close the tab.
        </li>
        <li>A session-storage timestamp on error pages, only to stop reload loops.</li>
      </ul>
      <p>
        No analytics or advertising tracker is used in the app today. Whether each item above
        is exempt from consent is still under legal review; this list is disclosure, not that
        conclusion.
      </p>
      <h2 id="part-2" className="scroll-mt-56 border-t pt-6 text-xl font-semibold tracking-tight">AI processing</h2>
      <p>
        When you ask for a decision, gate context, including sanitised news headlines, is sent
        to DeepSeek and to Jev via OpenRouter for an AI vote. Account identifiers, session data
        and your eToro portfolio are not sent; an aggregate concentration summary of the
        in-app paper book (counts and percentages only, no symbols) may be included. AI output is labelled as AI-generated where it is shown
        and can be wrong; deterministic safety checks and a Risk veto decide, and no AI alone
        approves or places a trade.
      </p>
      <h2 id="part-3" className="scroll-mt-56 border-t pt-6 text-xl font-semibold tracking-tight">Third parties</h2>
      <p>
        Third parties involved when you use the app: eToro (sign-in/portfolio), Yahoo Finance
        (prices/news), Google News (headlines), SEC EDGAR (filings), DeepSeek and Jev via
        OpenRouter (AI votes), Vercel (hosting), and Upstash if durable storage is provisioned.
        A processor/transfer map, retention periods and data-subject-rights details still need
        legal review before any wider use.
      </p>
        </article>
      </div>
    </div>
  );
}
