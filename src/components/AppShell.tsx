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
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, FileCheck2, Globe, Home, ListChecks, Moon, Radio, ShieldCheck, Sun, TriangleAlert, Wallet } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Logo } from "./Logo";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { CONNECT_ERRORS } from "./connect-errors";
import { JourneyBar, validatedConnectionAccount } from "./JourneyBar";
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

  // One validated source for the connection account (see JourneyBar):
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

  const decideHref = `/decide/${encodeURIComponent(ticker)}`;
  const nav: NavItem[] = [
    { label: "Today", href: "/", match: (p) => p === "/", icon: Home },
    { label: "Markets", href: "/markets", match: (p) => p.startsWith("/markets"), icon: Globe },
    { label: "Decide", href: decideHref, match: (p) => p.startsWith("/decide"), icon: ListChecks },
    { label: "Portfolio", href: "/portfolio", match: (p) => p.startsWith("/portfolio"), icon: Wallet },
    { label: "Track record", href: "/evidence", match: (p) => p.startsWith("/evidence"), icon: FileCheck2 },
    { label: "Safety", href: "/risk", match: (p) => p.startsWith("/risk"), icon: ShieldCheck },
  ];
  // Mobile bottom nav: five destinations; Risk stays reachable from the
  // header link and the footer so the bar never crowds.
  const mobileNav = nav.slice(0, 5);

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:flex focus:min-h-11 focus:items-center focus:rounded-md focus:bg-primary focus:px-4 focus:font-medium focus:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-40 border-b bg-background pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 sm:px-6">
          {/* The status pill sits outside the logo link (stretched-link
              pattern): the link keeps its short accessible name and the
              pill text stays readable by assistive tech instead of being
              hidden behind the link's aria-label. */}
          <div className="relative grid min-w-0 max-w-full grid-cols-[2.25rem_minmax(0,auto)] items-center gap-x-3 pr-2">
            <Link
              href="/"
              className={`absolute inset-0 rounded-lg ${focusRing}`}
              aria-label="Zero-Trust Trader — Overview"
            />
            <Logo decorative className="pointer-events-none relative row-span-2 size-9 self-center" />
            <span className="pointer-events-none relative block text-lg font-semibold leading-tight tracking-tight">Zero-Trust Trader</span>
            <span
              className={`pointer-events-none relative mt-1 inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 justify-self-start rounded-full border px-2.5 py-0.5 text-xs font-medium leading-snug ${
                  liveTrading === true || killSwitch === true
                    ? "border-down/40 bg-down/10 text-down"
                    : headerWarnings.length > 0
                      ? "border-warn/40 bg-warn/10 text-warn"
                      : "border-transparent bg-secondary text-muted-foreground"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`size-1.5 shrink-0 rounded-full ${
                    status?.connected && !statusMismatch && headerWarnings.length === 0
                      ? "bg-up"
                      : "bg-muted-foreground"
                  }`}
                />
                {statusMismatch
                  ? "Account unknown — no label guessed"
                  : status && !status.connected
                    ? "Guest"
                    : !status
                      ? statusError
                        ? "Connection unknown"
                        : "Checking connection…"
                      : !mounted
                        ? "Checking account view"
                        : account === "real"
                          ? "Viewing: Real account read-only"
                          : "Viewing: Demo account optional"}{" "}
                ·{" "}
                {paperConfirmed
                  ? `${stalePrefix}Paper trading, no real orders`
                  : liveTrading === true
                    ? `${stalePrefix}Live trading reported ON — do not trade`
                    : !status
                      ? statusError
                        ? "Paper trading: unknown — status unavailable"
                        : "Checking trading status…"
                      : `${stalePrefix}Paper trading: unknown — status did not confirm it`}
            </span>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {/* Full status, one click away instead of six badges
                competing with the page. Every badge still pairs its dot
                with words, so state never rests on colour alone. */}
            <details className="group relative">
              <summary
                className={`flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground motion-safe:transition-colors hover:bg-secondary hover:text-foreground [&::-webkit-details-marker]:hidden ${focusRing} ${headerWarnings.length > 0 ? "text-warn hover:text-warn" : ""}`}
              >
                <ShieldCheck className="size-4" aria-hidden="true" />
                <span>Full status</span>
                {headerWarnings.length > 0 && (
                  <TriangleAlert className="size-4" aria-hidden="true" />
                )}
                <ChevronDown
                  className="size-4 motion-safe:transition-transform motion-safe:duration-150 group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex max-h-[min(70dvh,calc(100dvh-10rem))] flex-wrap items-center gap-1.5 overflow-y-auto overscroll-contain rounded-xl border bg-card p-3 shadow-lg [&>*]:max-w-full sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-[calc(100%+0.5rem)] sm:max-h-[calc(100dvh-8rem)] sm:w-[min(92vw,24rem)]">
                <p className="w-full text-xs leading-relaxed text-muted-foreground">
                  Checked every 30 seconds. If anything is wrong, it shows in the header
                  without opening this.
                </p>
              {/* View choice is local and always known once hydrated;
                  before that no Real/Demo label is guessed. */}
              <Badge variant="secondary" className="tnum gap-1.5">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${mounted && account === "real" ? "bg-accent" : "bg-muted-foreground"}`} />
                {!mounted
                  ? "Account view: checking…"
                  : account === "real"
                    ? "Viewing: Real account · read-only"
                    : "Viewing: Demo account · optional"}
              </Badge>
              {/* Status-derived badges: fresh state plainly, retained
                  state as last known (stale), no state as unknown. */}
              <Badge variant="secondary" className="tnum gap-1.5">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground" />
                {!status
                  ? statusError
                    ? "Paper trading: unknown — status unavailable"
                    : "Paper trading: checking…"
                  : liveTrading === true
                    ? `${stalePrefix}Live trading reported ON — do not trade`
                    : liveTrading === false && status.trading_mode === "paper-only"
                      ? `${stalePrefix}Paper trading · no real orders`
                      : `${stalePrefix}Paper trading: unknown — status did not confirm it`}
              </Badge>
              <Badge variant={liveTrading === true ? "down" : "secondary"} className="tnum gap-1.5">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${liveTrading === true ? "bg-down" : "bg-muted-foreground"}`} />
                {!status
                  ? statusError
                    ? "Live trading: unknown"
                    : "Live trading: checking…"
                  : liveTrading === null
                    ? `${stalePrefix}Live trading: unknown`
                    : `${stalePrefix}Live trading: ${liveTrading ? "reported ON — do not trade" : "OFF"}`}
              </Badge>
              <Badge variant={!status || statusMismatch ? "secondary" : status.connected ? "up" : "secondary"} className="tnum gap-1.5">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${status?.connected && !statusMismatch ? "bg-up" : "bg-muted-foreground"}`} />
                {!status
                  ? statusError
                    ? "Connection unknown"
                    : "Checking…"
                  : statusMismatch
                    ? `${stalePrefix}Connection account mismatch — unknown, no label guessed`
                    : status.connected
                      ? `${stalePrefix}Connected · ${connectionAccount === "demo" ? "Demo account · optional" : connectionAccount === "real" ? "Real account · read-only" : "account unknown"}${sessionExpired ? " · session expired" : sessionExpiringSoon ? ` · session expiring soon, ends in about ${sessionMinutesLeft} minute${sessionMinutesLeft === 1 ? "" : "s"}` : Number.isFinite(sessionExpiresMs) ? ` · until ${new Date(sessionExpiresMs).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}` : ""}`
                      : `${stalePrefix}Not connected`}
              </Badge>
              <Badge variant={aiDeepseek === false || aiJev === false ? "warn" : "secondary"} className="tnum gap-1.5 rounded-2xl text-left">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${aiDeepseek && aiJev ? "bg-up" : "bg-muted-foreground"}`} />
                {!status
                  ? statusError
                    ? "AI checkers: unknown — status unavailable"
                    : "AI checkers: checking…"
                  : aiDeepseek === null || aiJev === null
                    ? `${stalePrefix}AI checkers: unknown — status did not report both`
                    : aiDeepseek && aiJev
                      ? `${stalePrefix}AI checkers: Ready — both AIs`
                      : `${stalePrefix}AI not configured — ${!aiDeepseek && !aiJev ? "DeepSeek and Jev are" : !aiDeepseek ? "DeepSeek is" : "Jev is"} not set up, so AI decisions say NO_TRADE`}
              </Badge>
              <Badge variant={setupIncomplete ? "warn" : "secondary"} className="tnum gap-1.5 rounded-2xl text-left">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${setupReady ? "bg-up" : "bg-muted-foreground"}`} />
                {!status
                  ? statusError
                    ? "Setup: unknown — status unavailable"
                    : "Setup: checking…"
                  : setupIncomplete
                    ? `${stalePrefix}Setup incomplete — eToro sign-in is not configured yet`
                    : setupReady
                      ? `${stalePrefix}eToro sign-in setup: Ready`
                      : `${stalePrefix}Setup: unknown — status did not report it`}
              </Badge>
              <Badge variant={killSwitch ? "down" : "secondary"} className="tnum gap-1.5">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${killSwitch ? "bg-down" : "bg-muted-foreground"}`} />
                {status && killSwitch === null ? (
                  "Emergency stop (kill-switch): Unknown"
                ) : (
                  <>
                    {stalePrefix}Emergency stop (kill-switch): {!status ? (statusError ? "Unknown" : "Checking…") : status.risk.killSwitch ? "ON" : "OFF"}
                  </>
                )}
              </Badge>
              <Badge variant="outline" className="tnum gap-1.5" title="Status refreshes by polling every 30 seconds">
                <Radio className={`size-3 ${fresh ? "text-up" : "text-warn"}`} aria-hidden="true" />
                {statusAt === 0
                  ? statusError
                    ? "Status unavailable"
                    : "Checking…"
                  : fresh
                    ? `Updated · ${new Date(statusAt).toLocaleTimeString()}`
                    : `Stale · last known ${new Date(statusAt).toLocaleTimeString()}${statusError ? " · status check failed" : ""}`}
              </Badge>
              </div>
            </details>
            <Link
              href="/risk"
              aria-current={pathname.startsWith("/risk") ? "page" : undefined}
              className={`flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm font-medium underline-offset-4 hover:underline md:hidden ${focusRing} ${
                pathname.startsWith("/risk") ? "bg-secondary font-semibold" : ""
              }`}
            >
              <ShieldCheck className="size-4" aria-hidden="true" />
              Safety
            </Link>
            {status?.connected && !statusMismatch ? (
              <Button size="sm" className="min-h-11 px-4 text-sm font-semibold" asChild>
                <Link href="/portfolio">My balance &amp; trades</Link>
              </Button>
            ) : (
              <Button size="sm" className="min-h-11 px-4 text-sm font-semibold" asChild>
                <Link href={`/login?returnTo=${encodeURIComponent(pathname)}`}>
                  {statusMismatch ? "Sign in again" : "Sign in with eToro"}
                </Link>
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
        {headerWarnings.length > 0 && (
          <div className="mx-auto flex max-w-7xl flex-wrap gap-1.5 px-4 pb-2 sm:px-6">
            {headerWarnings.map((warning) => (
              <span
                key={warning.text}
                role={warning.severe ? "alert" : "status"}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold leading-snug ${
                  warning.severe
                    ? "border-down/40 bg-down/10 text-down"
                    : "border-warn/40 bg-warn/10 text-warn"
                }`}
              >
                <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                {warning.text}
              </span>
            ))}
          </div>
        )}
        <nav aria-label="Main" className="hidden border-t border-border/60 md:block">
          <ul className="mx-auto flex max-w-7xl flex-wrap gap-1 px-4 sm:px-6">
            {nav.map((item) => {
              const active = item.match(pathname);
              return (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-2 rounded-t-lg border-b-2 px-3.5 text-sm motion-safe:transition-colors motion-safe:duration-150 ${focusRing} ${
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

      <main id="main" className="mx-auto max-w-7xl space-y-4 px-4 py-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:px-6 md:pb-10">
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

      {/* Mobile bottom nav: every destination is a full-height target
          (56px, above the 44px minimum) with the safe-area inset kept
          clear of the home indicator. Active = accent bar + filled
          surface + semibold label, never colour alone. */}
      <nav
        className="fixed bottom-0 left-0 right-0 z-40 border-t bg-background pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:hidden"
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
