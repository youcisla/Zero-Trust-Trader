import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { Logo } from "@/components/Logo";
import { ArrowUpRight, ChartNoAxesCombined, BookOpen, History } from "lucide-react";
import Link from "next/link";
import { LoginPortal } from "@/components/LoginPortal";
import { ConnectErrorBanner } from "./ConnectErrorBanner";

export const metadata: Metadata = pageMetadata({
  title: "Sign in — Zero-Trust Trader",
  description:
    "Sign in with eToro to see your Real balance, positions and trades, read-only. Demo is optional. Paper trading — no real orders are placed. Not financial advice — you can lose money.",
  path: "/login",
});

export default function LoginPage() {
  return (
    <main className="mx-auto min-h-dvh max-w-6xl px-4 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b py-4">
        <Link href="/" className="inline-flex min-h-11 items-center gap-3 font-semibold"><Logo decorative />Zero-Trust Trader</Link>
        <Link href="/markets" className="inline-flex min-h-11 items-center gap-2 text-sm text-accent">
          Explore markets without signing in <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </header>
      <div className="grid items-start gap-8 py-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-16 lg:py-12">
        <div className="min-w-0 space-y-5">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Portfolio access</h1>
          <ConnectErrorBanner />
          <LoginPortal />
        </div>
        <aside className="min-w-0 space-y-7 border-t py-6 lg:border-l lg:border-t-0 lg:py-0 lg:pl-10">
          <section aria-label="What you will see after connecting" className="space-y-3">
            <h2 className="text-lg font-semibold">What changes when you connect?</h2>
            <p className="text-sm leading-6 text-muted-foreground">Your portfolio shows the balance, positions and trades reported by eToro, read-only. Real is the default. Demo is optional.</p>
            <p className="border-l-2 border-accent pl-3 text-sm font-medium">Nothing traded for you.</p>
          </section>
          <nav aria-label="Guest tools">
            <h2 className="text-lg font-semibold">Continue as a guest</h2>
            <p className="mb-4 mt-2 text-sm text-muted-foreground">Paper exploration needs no account.</p>
            {[
              { href: "/markets", title: "Browse markets", copy: "Find a symbol and inspect its price history.", icon: ChartNoAxesCombined },
              { href: "/research", title: "Test a rule", copy: "Compare historical returns after costs.", icon: BookOpen },
              { href: "/practice", title: "Replay a session", copy: "Practise entries and exits with virtual cash.", icon: History },
            ].map(({ href, title, copy, icon: Icon }) => (
              <Link key={href} href={href} className="group flex items-start gap-3 border-t py-4 text-sm">
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex-1"><span className="font-medium group-hover:underline">{title}</span>
                  <span className="mt-1 block leading-5 text-muted-foreground">{copy}</span></span>
                <ArrowUpRight aria-hidden="true" className="size-4 text-accent" />
              </Link>
            ))}
          </nav>
        </aside>
      </div>
    </main>
  );
}
