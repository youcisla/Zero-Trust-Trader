import type { Metadata } from "next";
import Link from "next/link";
import { LoginPortal } from "@/components/LoginPortal";
import { ConnectErrorBanner } from "./ConnectErrorBanner";

export const metadata: Metadata = {
  title: "Sign in — Zero-Trust Trader",
  description:
    "Sign in with eToro to see your Real balance, positions and trades, read-only. Demo is optional. Paper trading — no real orders are placed. Not financial advice — you can lose money.",
};

export default function LoginPage() {
  return (
    <main className="mx-auto grid min-h-screen w-full max-w-6xl items-center gap-8 px-4 py-10 lg:grid-cols-[1fr_minmax(0,34rem)]">
      <section className="space-y-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Before you connect
        </p>
        <h1 className="max-w-xl text-3xl font-semibold tracking-tight">
          Your account, beside the evidence. Nothing traded for you.
        </h1>
        <p className="max-w-xl text-sm leading-6 text-muted-foreground">
          Without signing in you can already explore the full market catalogue, maximum
          available price history, sourced news and the recorded decision evidence.
          Connecting adds one thing: your own eToro balance, positions and trades,
          read-only — Real by default, Demo optional.
        </p>
        <div className="grid max-w-xl gap-2 text-sm sm:grid-cols-3" aria-label="What you will see after connecting">
          {[
            ["1 · Portfolio", "Real balance and trades, fetched-at time shown"],
            ["2 · Decide", "Chart, safety gates and AI votes per symbol"],
            ["3 · Evidence", "Every paper decision recorded, outcomes marked"],
          ].map(([title, body]) => (
            <div key={title} className="rounded-lg border p-3">
              <div className="font-medium">{title}</div>
              <p className="mt-1 text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          Not ready?{" "}
          <Link className="underline underline-offset-4" href="/markets">
            Explore markets without signing in
          </Link>{" "}
          — paper exploration needs no account.
        </p>
      </section>
      <div>
        <ConnectErrorBanner />
        <LoginPortal />
      </div>
    </main>
  );
}
