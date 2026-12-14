"use client";

// Shared shell for every app page (not /login, which stays a bare portal):
// sticky header with the safety badges, desktop nav tabs, mobile bottom
// nav, connect/error banner, legacy-anchor redirects and the footer.
// The shell owns the single ["status"] 30s poll; pages that read the same
// queryKey share this cache entry instead of polling again.
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { FileCheck2, Globe, Home, ListChecks, Moon, Radio, ShieldCheck, Sun, Wallet } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Logo } from "./Logo";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { CONNECT_ERRORS } from "./connect-errors";
import { JourneyBar } from "./JourneyBar";
import { SIGN_IN_ATTEMPT_KEY } from "@/lib/auth-journey";
import { providerErrorLine } from "@/lib/provider-error";

type NavItem = { label: string; href: string; match: (path: string) => boolean; icon: typeof Home };

// One focus treatment for every shell link (WCAG 2.2 focus visible):
// a 2px ring offset from the surface, never outline removal alone.
const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const [connectMsg, setConnectMsg] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const hydrateAccount = useUi((s) => s.hydrateAccount);
  const seedAccountFromSession = useUi((s) => s.seedAccountFromSession);
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const ticker = useUi((s) => s.ticker);
  const account = useUi((s) => s.account);
  const setAccount = useUi((s) => s.setAccount);

  const { data: status, error: statusError, dataUpdatedAt: statusAt } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });

  useEffect(() => {
    setMounted(true);
    hydrateAccount();
  }, [hydrateAccount]);

  // No persisted choice: the connection account seeds the view, so a
  // cleared localStorage cannot flip a Demo session to Real silently.
  useEffect(() => {
    if (status?.connected) {
      seedAccountFromSession(status.connection_account ?? status.account);
      // Sign-in finished. Clear the unfinished-attempt marker so a
      // later visit to /login cannot report a stale failure.
      try { window.sessionStorage.removeItem(SIGN_IN_ATTEMPT_KEY); } catch { /* storage unavailable */ }
    }
  }, [status?.connected, status?.connection_account, status?.account, seedAccountFromSession]);

  // Tick so the freshness badge can go stale honestly between polls.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  // Connect banner + legacy one-page anchors (#portfolio, #universe, …)
  // mapped to their new routes. Hashes never reach the server, so old
  // bookmarks and the old OAuth landing (/?connected=1#portfolio,
  // /?error=…#connect) are translated here, once, client-side.
  // Read via window.location, not useSearchParams (Suspense trap).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const hash = window.location.hash.replace(/^#/, "");
    const decide = `/decide/${encodeURIComponent(useUi.getState().ticker)}`;
    const legacy: Record<string, string> = {
      portfolio: "/portfolio",
      universe: "/markets",
      strategies: "/markets#strategies",
      ai: decide,
      trade: decide,
      chart: decide,
      news: decide,
      risk: "/risk",
      activity: "/risk",
      setup: "/risk",
      evidence: "/evidence",
      connect: "/login",
    };
    if (pathname === "/" && hash && legacy[hash]) {
      const target = legacy[hash];
      if (hash === "portfolio" && q.get("connected") === "1") {
        router.replace(`/portfolio?connected=1&account=${q.get("account") === "demo" ? "demo" : "real"}`);
      } else if (hash === "connect" && q.get("error")) {
        router.replace(`/login?error=${encodeURIComponent(q.get("error") ?? "")}`);
      } else {
        router.replace(target);
      }
      return;
    }
    if (q.get("connected") === "1") {
      // The URL alone proves nothing: a crafted link must not fake a
      // connection or flip the persisted account. Wait for the server
      // status poll, and only confirm when it agrees.
      if (!status) return;
      const landed = q.get("account");
      const confirmed =
        status.connected &&
        (landed === "real" || landed === "demo") &&
        (status.connection_account ?? status.account) === landed;
      if (!confirmed) {
        window.history.replaceState(null, "", window.location.pathname + window.location.hash);
        return;
      }
      setAccount(landed);
      setConnectMsg(
        landed === "demo"
          ? "Connected to eToro. You are viewing your optional Demo account. Real is the default view in the toggle."
          : landed === "real"
            ? "Connected to eToro. Your Real balance and trades are on the Portfolio page, read-only. Demo is optional there."
            : "Connected to eToro. Your balance and trades are on the Portfolio page, read-only. Real is the default view. Demo is optional.",
      );
    } else if (q.get("error")) {
      // Same detail line as /login, sanitised the same way. The whole
      // query string is stripped below, provider text included.
      const detail = providerErrorLine(q.get("provider_error"), q.get("provider_detail"));
      const base = CONNECT_ERRORS[q.get("error") ?? ""] ?? "Connecting to eToro failed. Please try again.";
      setConnectMsg(detail ? `${base} ${detail}` : base);
    } else {
      return;
    }
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  }, [pathname, router, setAccount, status]);

  const fresh = statusAt > 0 && now - statusAt < 90_000;
  const decideHref = `/decide/${encodeURIComponent(ticker)}`;
  const nav: NavItem[] = [
    { label: "Overview", href: "/", match: (p) => p === "/", icon: Home },
    { label: "Markets", href: "/markets", match: (p) => p.startsWith("/markets"), icon: Globe },
    { label: "Decide", href: decideHref, match: (p) => p.startsWith("/decide"), icon: ListChecks },
    { label: "Portfolio", href: "/portfolio", match: (p) => p.startsWith("/portfolio"), icon: Wallet },
    { label: "Evidence", href: "/evidence", match: (p) => p.startsWith("/evidence"), icon: FileCheck2 },
    { label: "Risk", href: "/risk", match: (p) => p.startsWith("/risk"), icon: ShieldCheck },
  ];
  // Mobile bottom nav: five destinations; Risk stays reachable from the
  // header link and the footer so the bar never crowds.
  const mobileNav = nav.slice(0, 5);

  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:flex focus:min-h-11 focus:items-center focus:rounded-md focus:bg-primary focus:px-4 focus:font-medium focus:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-6">
          <Link
            href="/"
            className={`flex min-h-11 items-center gap-3 rounded-lg pr-2 ${focusRing}`}
            aria-label="Zero-Trust Trader — Overview"
          >
            <Logo />
            <span>
              <span className="block text-[17px] font-bold leading-tight tracking-tight">Zero-Trust Trader</span>
              <span className="mt-0.5 block text-xs font-medium tracking-wide text-muted-foreground">
                {account === "real" ? "Real account read-only" : "Demo account optional"} · Paper trading, no real orders
              </span>
            </span>
          </Link>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {/* Safety state cluster: every badge pairs its dot with words,
                so state never rests on colour alone. Times are tabular. */}
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-card/70 px-2 py-1.5">
              <Badge variant="secondary" className="tnum gap-1.5">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${account === "real" ? "bg-accent" : "bg-muted-foreground"}`} />
                {account === "real" ? "Real account · read-only" : "Demo account · optional"}
              </Badge>
              <Badge variant="secondary" className="tnum gap-1.5">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground" />
                Paper trading · no real orders
              </Badge>
              <Badge variant={!status ? "secondary" : status.connected ? "up" : "secondary"} className="tnum gap-1.5">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${status?.connected ? "bg-up" : "bg-muted-foreground"}`} />
                {!status
                  ? statusError
                    ? "Connection unknown"
                    : "Checking…"
                  : status.connected
                    ? `Connected · ${(status.connection_account ?? status.account) === "demo" ? "Demo optional" : "Real read-only"}${status.session_expires_at ? ` · until ${new Date(status.session_expires_at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}` : ""}`
                    : "Not connected"}
              </Badge>
              <Badge variant={!status ? "secondary" : status.risk.killSwitch ? "down" : "secondary"} className="tnum gap-1.5">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${status?.risk.killSwitch ? "bg-down" : "bg-muted-foreground"}`} />
                Emergency stop (kill-switch): {!status ? (statusError ? "Unknown" : "Checking…") : status.risk.killSwitch ? "ON" : "OFF"}
              </Badge>
              <Badge variant="outline" className="tnum gap-1.5" title="Status refreshes by polling every 30 seconds">
                <Radio className={`size-3 ${fresh ? "text-up" : "text-warn"}`} aria-hidden="true" />
                {statusAt === 0
                  ? statusError
                    ? "Status unavailable"
                    : "Checking…"
                  : `${fresh ? "Updated" : "Stale"} · ${new Date(statusAt).toLocaleTimeString()}`}
              </Badge>
            </div>
            <Link
              href="/risk"
              aria-current={pathname.startsWith("/risk") ? "page" : undefined}
              className={`flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm font-medium underline-offset-4 hover:underline md:hidden ${focusRing} ${
                pathname.startsWith("/risk") ? "bg-secondary font-semibold" : ""
              }`}
            >
              <ShieldCheck className="size-4" aria-hidden="true" />
              Risk
            </Link>
            {status?.connected ? (
              <Button size="sm" className="min-h-11 px-4 text-sm font-semibold" asChild>
                <Link href="/portfolio">My balance &amp; trades</Link>
              </Button>
            ) : (
              <Button size="sm" className="min-h-11 px-4 text-sm font-semibold" asChild>
                <Link href={`/login?returnTo=${encodeURIComponent(pathname)}`}>Sign in with eToro</Link>
              </Button>
            )}
            <Button
              size="icon"
              variant="outline"
              className="min-h-11 min-w-11"
              aria-label={mounted && theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {mounted && theme === "light" ? <Moon /> : <Sun />}
            </Button>
          </div>
        </div>
        <nav aria-label="Main" className="hidden border-t border-border/60 bg-muted/30 md:block">
          <ul className="mx-auto flex max-w-7xl flex-wrap gap-1 px-4 sm:px-6">
            {nav.map((item) => {
              const active = item.match(pathname);
              return (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-2 rounded-t-lg border-b-2 px-3.5 text-sm motion-safe:transition-colors ${focusRing} ${
                      active
                        ? "border-accent bg-secondary font-semibold text-foreground"
                        : "border-transparent font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                    }`}
                  >
                    <item.icon className={`size-[18px] ${active ? "text-accent" : ""}`} aria-hidden="true" />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>

      <main id="main" className="mx-auto max-w-7xl space-y-5 px-4 py-5 pb-28 sm:px-6 md:pb-10">
        {connectMsg && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-l-4 border-l-accent bg-card px-4 py-2 text-sm"
          >
            <p className="min-w-0 py-1.5 leading-relaxed">{connectMsg}</p>
            <button
              type="button"
              className={`min-h-11 shrink-0 rounded-md px-3 font-medium underline underline-offset-4 hover:no-underline ${focusRing}`}
              onClick={() => setConnectMsg(null)}
            >
              Dismiss
            </button>
          </div>
        )}
        <JourneyBar />
        {children}
        <footer className="space-y-3 border-t pt-4 text-center text-xs text-muted-foreground">
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-2 gap-y-1">
            {nav.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                aria-current={item.match(pathname) ? "page" : undefined}
                className={`flex min-h-11 items-center rounded-md px-2.5 font-medium underline-offset-4 hover:text-foreground hover:underline ${focusRing} ${
                  item.match(pathname) ? "text-foreground" : ""
                }`}
              >
                {item.label}
              </Link>
            ))}
            <Link href="/login" className={`flex min-h-11 items-center rounded-md px-2.5 font-medium underline-offset-4 hover:text-foreground hover:underline ${focusRing}`}>
              Sign in
            </Link>
            <Link href="/privacy" className={`flex min-h-11 items-center rounded-md px-2.5 font-medium underline-offset-4 hover:text-foreground hover:underline ${focusRing}`}>Privacy</Link>
            <Link href="/terms" className={`flex min-h-11 items-center rounded-md px-2.5 font-medium underline-offset-4 hover:text-foreground hover:underline ${focusRing}`}>Terms</Link>
            <Link href="/mentions-legales" className={`flex min-h-11 items-center rounded-md px-2.5 font-medium underline-offset-4 hover:text-foreground hover:underline ${focusRing}`}>Mentions légales</Link>
          </nav>
          <p className="tnum mx-auto max-w-3xl leading-relaxed">
            Not financial advice. Past momentum is not a prediction. You can lose money. No profit is
            promised anywhere in this app. Your Real account is read-only by default, Demo is
            optional, paper trading places no real orders, and live trading is OFF. Research note: Wang et al. arXiv 2611.19530 — 0 of 91 LLM trading-agent runs had
            significant 4-factor alpha.
          </p>
        </footer>
      </main>

      {/* Mobile bottom nav: every destination is a full-height target
          (56px, above the 44px minimum) with the safe-area inset kept
          clear of the home indicator. Active = accent bar + filled
          surface + semibold label, never colour alone. */}
      <nav
        className="fixed bottom-0 left-0 right-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        aria-label="Main"
      >
        <ul className="flex justify-around">
          {mobileNav.map((item) => {
            const active = item.match(pathname);
            return (
              <li key={item.label} className="flex-1">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-14 flex-col items-center justify-center gap-1 border-t-2 px-1 py-1.5 text-[11px] leading-tight motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                    active
                      ? "border-accent bg-secondary/70 font-bold text-foreground"
                      : "border-transparent font-medium text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <item.icon className={`size-5 ${active ? "text-accent" : ""}`} aria-hidden="true" />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
