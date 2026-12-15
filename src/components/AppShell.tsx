"use client";

// Shared shell for every app page (not /login, which stays a bare portal):
// sticky header (one calm status line; the full safety badges live in
// a details disclosure, warnings surface in the header), desktop nav, mobile bottom
// nav, connect/error banner, legacy-anchor redirects and the footer.
// The shell owns the single ["status"] 30s poll; pages that read the same
// queryKey share this cache entry instead of polling again.
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { readKeys } from "@/app/providers";
import { useIsFetching, useQueryClient, useQuery } from "@tanstack/react-query";
import { PlayCircle, FlaskConical, RefreshCw, FileCheck2, Globe, Home, ListChecks, Moon, ShieldCheck, Sun, Wallet } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Logo } from "./Logo";
import { Button } from "./ui/button";
import { CONNECT_ERRORS } from "./connect-errors";
import { validatedConnectionAccount } from "@/lib/connection-account";
import { StatusStrip } from "./StatusStrip";
import { EXPIRING_SOON_MS, SIGN_IN_ATTEMPT_KEY } from "@/lib/auth-journey";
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

  // One validated source for the connection account (src/lib/connection-account):
  // a mismatch is an error state and no Real/Demo label is guessed.
  const { account: connectionAccount, mismatch: statusMismatch } =
    validatedConnectionAccount(status);
  // Fresh means a recent successful read. A failed refetch makes the
  // retained status last-known/stale at once, not at the 90s mark, and
  // every safety badge below says so instead of presenting it current.
  const fresh = Boolean(status) && !statusError && statusAt > 0 && now - statusAt < 90_000;
  const statusStale = Boolean(status) && !fresh;
  const stalePrefix = statusStale ? "Last known (stale): " : "";
  const killSwitch =
    typeof status?.risk?.killSwitch === "boolean" ? status.risk.killSwitch : null;
  const liveTrading =
    typeof status?.live_trading_enabled === "boolean" ? status.live_trading_enabled : null;
  // Session/setup/AI state is only claimed when the status payload
  // actually reports it; a missing field stays unknown, never guessed.
  const sessionExpiresMs = status?.session_expires_at
    ? Date.parse(status.session_expires_at)
    : NaN;
  const sessionExpired =
    Boolean(status?.connected) && Number.isFinite(sessionExpiresMs) && sessionExpiresMs <= now;
  const sessionExpiringSoon =
    Boolean(status?.connected) &&
    Number.isFinite(sessionExpiresMs) &&
    sessionExpiresMs > now &&
    sessionExpiresMs - now <= EXPIRING_SOON_MS;
  const sessionMinutesLeft = sessionExpiringSoon
    ? Math.max(1, Math.ceil((sessionExpiresMs - now) / 60_000))
    : null;
  const setupIncomplete =
    Boolean(status) &&
    (status?.configured?.etoro_client === false || status?.configured?.app_secret === false);
  const setupReady =
    status?.configured?.etoro_client === true && status?.configured?.app_secret === true;
  const aiDeepseek =
    typeof status?.configured?.deepseek === "boolean" ? status.configured.deepseek : null;
  const aiJev =
    typeof status?.configured?.jev_openrouter === "boolean"
      ? status.configured.jev_openrouter
      : null;

  // Psychology of the header: when everything is normal it says so in
  // one line under the name and stays quiet. The six operator badges
  // move into a "Safety details" disclosure. Anything abnormal is
  // pulled out of that panel and shown in the header itself, in the
  // same words the badges use, so a warning never waits behind a click.
  const paperConfirmed = liveTrading === false && status?.trading_mode === "paper-only";
  const headerWarnings: { text: string; severe: boolean }[] = [];
  if (liveTrading === true)
    headerWarnings.push({ text: `${stalePrefix}Live trading reported ON — do not trade`, severe: true });
  if (statusMismatch)
    headerWarnings.push({
      text: `${stalePrefix}Connection account mismatch — unknown, no label guessed`,
      severe: false,
    });
  if (killSwitch === true)
    headerWarnings.push({ text: `${stalePrefix}Emergency stop (kill-switch): ON`, severe: true });
  if (status && killSwitch === null)
    headerWarnings.push({ text: "Emergency stop (kill-switch): Unknown", severe: false });
  if (!status && statusError)
    headerWarnings.push({ text: "Status unavailable — Live trading: unknown", severe: false });
  if (status && liveTrading === null)
    headerWarnings.push({ text: `${stalePrefix}Live trading: unknown`, severe: false });
  if (status && liveTrading === false && !paperConfirmed)
    headerWarnings.push({
      text: `${stalePrefix}Paper trading: unknown — status did not confirm it`,
      severe: false,
    });
  if (sessionExpired)
    headerWarnings.push({
      text: `${stalePrefix}Session expired — reconnect to restore the read-only view`,
      severe: false,
    });
  if (sessionExpiringSoon)
    headerWarnings.push({
      text: `${stalePrefix}Session expiring soon — ends in about ${sessionMinutesLeft} minute${sessionMinutesLeft === 1 ? "" : "s"}; reconnect to keep the read-only view`,
      severe: false,
    });
  if (setupIncomplete)
    headerWarnings.push({
      text: `${stalePrefix}Setup incomplete — eToro sign-in is not configured yet${status?.connected ? "; reconnecting may not work" : " and cannot start"} until the site owner finishes setup`,
      severe: false,
    });
  if (statusStale)
    headerWarnings.push({
      text: `Stale · last known ${new Date(statusAt).toLocaleTimeString()}${statusError ? " · status check failed" : ""}`,
      severe: false,
    });

  useEffect(() => {
    setMounted(true);
    hydrateAccount();
  }, [hydrateAccount]);

  // No persisted choice: the validated connection account seeds the
  // view, so a cleared localStorage cannot flip a Demo session to Real
  // silently. Only a fresh, non-mismatched read may seed it — a stale
  // or contradictory status must not move the view or clear the
  // sign-in attempt marker.
  useEffect(() => {
    if (fresh && status?.connected && connectionAccount) {
      seedAccountFromSession(connectionAccount);
      // Sign-in finished. Clear the unfinished-attempt marker so a
      // later visit to /login cannot report a stale failure.
      try { window.sessionStorage.removeItem(SIGN_IN_ATTEMPT_KEY); } catch { /* storage unavailable */ }
    }
  }, [fresh, status?.connected, connectionAccount, seedAccountFromSession]);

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
        // Only a valid account is carried over; anything else is
        // dropped rather than guessed as Real.
        const landedAccount = q.get("account");
        router.replace(
          landedAccount === "real" || landedAccount === "demo"
            ? `/portfolio?connected=1&account=${landedAccount}`
            : "/portfolio?connected=1",
        );
      } else if (hash === "connect" && q.get("error")) {
        router.replace(`/login?error=${encodeURIComponent(q.get("error") ?? "")}`);
      } else {
        router.replace(target);
      }
      return;
    }
    if (q.get("connected") === "1") {
      // The URL alone proves nothing: a crafted link must not fake a
      // connection or flip the persisted account. Wait for a fresh
      // server status poll, and only confirm when its one validated
      // account agrees. A stale read waits for the next poll instead
      // of confirming from last-known state.
      if (!status || statusStale) return;
      const landed = q.get("account");
      if (statusMismatch) {
        setConnectMsg(
          "Account mismatch: the status check did not return one consistent Real or Demo account, so the connection could not be confirmed and no account label was guessed. Sign in again if this persists.",
        );
        window.history.replaceState(null, "", window.location.pathname + window.location.hash);
        return;
      }
      const confirmed =
        status.connected &&
        (landed === "real" || landed === "demo") &&
        connectionAccount === landed;
      if (!confirmed) {
        window.history.replaceState(null, "", window.location.pathname + window.location.hash);
        return;
      }
      setAccount(landed);
      setConnectMsg(
        landed === "demo"
          ? "Connected to eToro. You are viewing your optional Demo account. Real is the default view in the toggle."
          : "Connected to eToro. Your Real balance and trades are on the Portfolio page, read-only. Demo is optional there.",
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
  }, [pathname, router, setAccount, status, statusStale, statusMismatch, connectionAccount]);

  const client = useQueryClient();
  const reads = { predicate: (q: { queryKey: readonly unknown[] }) => readKeys.has(String(q.queryKey[0])) };
  const refreshing = useIsFetching(reads) > 0;
  const decideHref = `/decide/${encodeURIComponent(ticker)}`;
  const nav: NavItem[] = [
    { label: "Today", href: "/", match: (p) => p === "/", icon: Home },
    { label: "Markets", href: "/markets", match: (p) => p.startsWith("/markets"), icon: Globe },
    { label: "Research", href: `/research?ticker=${encodeURIComponent(ticker)}`, match: p => p === "/research", icon: FlaskConical },
    { label: "Decide", href: decideHref, match: (p) => p.startsWith("/decide"), icon: ListChecks },
    { label: "Practice", href: `/practice?ticker=${encodeURIComponent(ticker)}`, match: p => p === "/practice", icon: PlayCircle },
    { label: "Portfolio", href: "/portfolio", match: (p) => p.startsWith("/portfolio"), icon: Wallet },
    { label: "Track record", href: "/evidence", match: (p) => p.startsWith("/evidence"), icon: FileCheck2 },
    { label: "Safety", href: "/risk", match: (p) => p.startsWith("/risk"), icon: ShieldCheck },
  ];
  // Keep the five research steps within thumb reach.
  const mobileNav = nav.filter((item) => ["Today","Markets","Research","Decide","Practice"].includes(item.label));

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:flex focus:min-h-11 focus:items-center focus:rounded-md focus:bg-primary focus:px-4 focus:font-medium focus:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        Skip to main content
      </a>

      <aside className="hidden fixed inset-y-0 left-0 z-30 w-48 flex-col gap-8 overflow-y-auto border-r bg-card px-3 py-6 xl:flex">
        <Link
          href="/"
          aria-label="Zero-Trust Trader — Overview"
          className={`flex items-center gap-2.5 rounded-md px-2 py-1 ${focusRing}`}
        >
          <Logo decorative className="size-8 shrink-0" />
          <span className="text-base font-semibold leading-tight tracking-tight">Zero-Trust Trader</span>
        </Link>
        <nav aria-label="Main" className="flex-1">
          <ul className="space-y-1">
            {nav.map((item) => {
              const active = item.match(pathname);
              return (
                <li key={item.label}>
                  {["Today", "Portfolio"].includes(item.label) && <p className="px-3 pb-2 pt-4 text-xs font-medium text-muted-foreground">{item.label === "Today" ? "Research tools" : "Account and controls"}</p>}
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-3 rounded-sm border-l-2 px-3 text-sm motion-safe:transition-colors motion-safe:duration-150 ${focusRing} ${
                      active
                        ? "border-accent bg-accent/10 font-semibold text-accent"
                        : "border-transparent font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                    }`}
                  >
                    <item.icon className={`size-[18px] shrink-0 ${active ? "text-accent" : ""}`} aria-hidden="true" />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <p className="sr-only">
          Real account read-only. Demo account optional. Paper trading, no real orders.
        </p>
        <p className="sr-only">
          Real account · read-only · Demo account · optional · Paper trading · no real orders
        </p>
        <div className="border-t pt-4 text-xs text-muted-foreground"><span className="block font-mono text-lg text-foreground">{ticker}</span>Paper trading · no real orders</div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col xl:ml-48">
        <header className="sticky top-0 z-40 border-b border-border bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
          <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap sm:items-center">
            <div className="min-w-0 flex-1">
              <StatusStrip
                status={status}
                statusError={Boolean(statusError)}
                statusAt={statusAt}
                fresh={fresh}
                stalePrefix={stalePrefix}
                mounted={mounted}
                account={account}
                connectionAccount={connectionAccount}
                statusMismatch={statusMismatch}
                killSwitch={killSwitch}
                liveTrading={liveTrading}
                paperConfirmed={paperConfirmed}
                aiDeepseek={aiDeepseek}
                aiJev={aiJev}
                setupIncomplete={setupIncomplete}
                setupReady={setupReady}
                sessionExpiresMs={sessionExpiresMs}
                sessionExpired={sessionExpired}
                sessionExpiringSoon={sessionExpiringSoon}
                sessionMinutesLeft={sessionMinutesLeft}
                warnings={headerWarnings}
              />
            </div>
            <div className="flex shrink-0 items-center gap-1.5 px-3 py-1.5 sm:px-0 sm:pr-6 lg:pr-8">
              {status?.connected && !statusMismatch ? (
                <Button size="sm" className="min-h-11 px-3 text-sm font-semibold" asChild>
                  <Link href="/portfolio">My balance &amp; trades</Link>
                </Button>
              ) : (
                <Button size="sm" className="min-h-11 px-3 text-sm font-semibold" asChild>
                  <Link href={`/login?returnTo=${encodeURIComponent(pathname)}`}>
                    {statusMismatch ? "Sign in again" : "Sign in"}
                  </Link>
                </Button>
              )}
              <Button size="icon" variant="outline" aria-label="Refresh page data" title="Refresh page data"
                className="min-h-11 min-w-11" aria-busy={refreshing}
                onClick={() => client.refetchQueries({ ...reads, type: "active" }, { cancelRefetch: false })}>
                <RefreshCw className={refreshing ? "motion-safe:animate-spin" : ""} />
              </Button>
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
          <nav aria-label="Account and safety" className="flex justify-around border-t text-sm xl:hidden">
            {nav.filter(item => !mobileNav.includes(item)).map(item => (
              <Link key={item.href} href={item.href} aria-current={item.match(pathname) ? "page" : undefined}
                className="flex min-h-11 items-center gap-1 px-1 text-muted-foreground aria-[current=page]:text-accent">
                <item.icon className="size-4" aria-hidden="true" />{item.label}
              </Link>
            ))}
          </nav>
        </header>

        <main id="main" className="mx-auto w-full max-w-[1600px] flex-1 space-y-4 px-4 py-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 xl:pb-10"
        >
          {connectMsg && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border bg-card px-4 py-2 text-sm"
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
          {children}
          <footer className="space-y-3 border-t border-border pt-4 text-center text-xs text-muted-foreground">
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
              promised anywhere in this app.{" "}
              {fresh && paperConfirmed
                ? "Your Real account is read-only by default, Demo is optional, paper trading places no real orders, and live trading is OFF."
                : status && paperConfirmed
                  ? "Your Real account is read-only by default, Demo is optional, paper trading places no real orders, and live trading was OFF at the last known status check (stale — the current state is unknown)."
                  : fresh && liveTrading === false
                    ? "Your Real account is read-only by default, Demo is optional, and live trading is OFF, but paper trading is unknown — the status check did not confirm it."
                    : status && liveTrading === false
                      ? "Your Real account is read-only by default, Demo is optional, and live trading was OFF at the last known status check (stale — the current state is unknown); paper trading is unknown — the status check did not confirm it."
                      : liveTrading === true
                        ? `${stalePrefix}Live trading is reported ON by the status check, which this app must never do. Do not trade; check the Risk page.`
                        : "Your Real account is read-only by default, Demo is optional, and the live trading status is unknown right now — it is not assumed OFF."}{" "}
              Research note: Wang et al. arXiv 2611.19530 — 0 of 91 LLM trading-agent runs had
              significant 4-factor alpha.
            </p>
          </footer>
        </main>
      </div>

      <nav
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] xl:hidden"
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
                  className={`flex min-h-14 flex-col items-center justify-center gap-1 border-t-2 px-1 py-1.5 text-caption leading-tight motion-safe:transition-colors motion-safe:duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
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
