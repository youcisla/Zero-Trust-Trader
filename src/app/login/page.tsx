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

/** Sign-in portal page. The portal comes first in the document so phones
 *  and keyboards reach the task before the explanation; on large screens
 *  the explanation sits beside it. One h1 names the page, the portal and
 *  the explanation carry their own h2s. */
export default function LoginPage() {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-6xl items-center gap-8 px-4 py-6 sm:py-10 lg:grid-cols-[1fr_minmax(0,34rem)] lg:gap-12">
      <h1 className="sr-only">Sign in</h1>
      <div className="lg:order-2">
        <ConnectErrorBanner />
        <LoginPortal />
      </div>
      <section aria-labelledby="before-you-connect" className="space-y-5 lg:order-1 lg:py-4">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Before you connect
        </p>
        <h2
          id="before-you-connect"
          className="max-w-xl text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl"
        >
          Your eToro account, shown with the evidence. Nothing traded for you.
        </h2>
        <p className="max-w-xl text-sm leading-6 text-muted-foreground">
          You can explore the full market catalogue without signing in. Price history goes back as far as the source allows, news shows its sources, and past decisions stay on record. Connecting adds your own eToro balance, positions and trades, read-only. Real is the default. Demo is optional.
        </p>
        <ol className="grid max-w-xl gap-2 text-sm sm:grid-cols-3" aria-label="What you will see after connecting">
          {[
            ["1 · Portfolio", "Real balance and trades, fetched-at time shown"],
            ["2 · Decide", "Chart, safety gates and AI votes per symbol"],
            ["3 · Evidence", "Every paper decision recorded, outcomes marked"],
          ].map(([title, body]) => (
            <li key={title} className="rounded-lg border p-3.5">
              <div className="font-medium tabular-nums">{title}</div>
              <p className="mt-1 leading-5 text-muted-foreground">{body}</p>
            </li>
          ))}
        </ol>
        <p className="max-w-xl text-sm leading-6 text-muted-foreground">
          Not ready?{" "}
          <Link
            className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href="/markets"
          >
            Explore markets without signing in
          </Link>
          . Paper exploration needs no account.
        </p>
      </section>
    </main>
  );
}
