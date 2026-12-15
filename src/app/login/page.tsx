import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import Link from "next/link";
import { LoginPortal } from "@/components/LoginPortal";
import { ConnectErrorBanner } from "./ConnectErrorBanner";

export const metadata: Metadata = pageMetadata({
  title: "Sign in — Zero-Trust Trader",
  description:
    "Sign in with eToro to see your Real balance, positions and trades, read-only. Demo is optional. Paper trading — no real orders are placed. Not financial advice — you can lose money.",
  path: "/login",
});

/** Sign-in page: one column, value first, then the portal. The
 *  explanation of what connecting adds sits below the portal, where
 *  it helps people who are still deciding without delaying the
 *  people who already have. */
export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col justify-center gap-6 lg:grid lg:grid-cols-2 lg:items-center lg:gap-12 px-4 py-8 sm:py-12">
      <section aria-labelledby="login-value" className="space-y-5 lg:self-end">
        <h1
          id="login-value"
          className="text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-4xl lg:text-5xl"
        >
          Your eToro account, shown with the evidence. Nothing traded for you.
        </h1>
        <p className="mx-auto max-w-prose text-sm leading-6 text-muted-foreground">
          Connect to see your own balance, positions and trades beside the charts, news and
          paper decisions, read-only. Real is the default. Demo is optional.
        </p>
      </section>

      <div className="lg:row-span-2">
        <ConnectErrorBanner />
        <LoginPortal />
      </div>

      <section aria-labelledby="after-connecting" className="space-y-3 lg:self-start">
        <h2 id="after-connecting" className="text-base font-semibold tracking-tight">
          What you will see after connecting
        </h2>
        <ol
          className="divide-y rounded-lg border text-sm"
          aria-label="What you will see after connecting"
        >
          {[
            ["Portfolio", "Your Real balance and trades, with the time they were fetched."],
            ["Decide", "Chart, safety gates and AI votes for each symbol."],
            ["Evidence", "Every paper decision on record, with its outcome marked."],
          ].map(([title, body], i) => (
            <li key={title} className="flex gap-3 p-3.5">
              <span aria-hidden="true" className="font-medium tabular-nums text-muted-foreground">
                {i + 1}
              </span>
              <p className="leading-5">
                <span className="font-medium">{title}. </span>
                <span className="text-muted-foreground">{body}</span>
              </p>
            </li>
          ))}
        </ol>
        <p className="text-sm leading-6 text-muted-foreground">
          Not ready?{" "}
          <Link
            className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href="/markets"
          >
            Explore markets without signing in
          </Link>
          . Paper exploration needs no account, and the full market catalogue is open to guests.
        </p>
      </section>
    </main>
  );
}
