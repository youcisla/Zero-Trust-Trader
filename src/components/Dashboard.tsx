"use client";

// Today ("/") — evidence desk triage page. Fixed order: answer, attention,
// accounts, market pulse, decisions. The shell (AppShell) owns the header,
// nav, badges and the single ["status"] poll; this component reads that same
// cache entry and owns only the ["scan"] poll for this page.
import { InstrumentDock } from "./InstrumentDock";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { api, type ScanResponse, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Skeleton } from "./ui/skeleton";
import { EmptyState, ErrorBanner, LoadingState } from "./ui/states";
import { PageHeader } from "./ui/page-header";
import { SectionHeader } from "./ui/section-header";
import { Stat } from "./ui/stat";
import { StatusPill } from "./ui/status-pill";
import { Watchlist } from "./Watchlist";
import { HeroChart } from "./HeroChart";
import { usePortfolio } from "./PortfolioPanel";
import { AccountToggle } from "./AccountToggle";
import { friendlyError } from "./format";
import { fmtPct } from "@/lib/utils";
import { EXPIRING_SOON_MS } from "@/lib/auth-journey";

const DASH = "—";
const countLabel = (v: number | undefined) =>
  typeof v === "number" && Number.isFinite(v) ? v.toLocaleString() : DASH;

const panels = { watch: "Watchlist", left: "Watchlist above chart", market: "Market pulse", accounts: "Accounts", decisions: "Decisions" };
type Panel = keyof typeof panels;
const defaults = { watch: true, left: true, market: true, accounts: true, decisions: true };

export default function Dashboard() {
  const [layout, setLayout] = useState(defaults);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("desk-layout-v1") ?? "{}");
      const next = { ...defaults };
      for (const key of Object.keys(defaults) as Panel[]) {
        if (typeof saved?.[key] === "boolean") next[key] = saved[key];
      }
      // Restore only after hydration.
      queueMicrotask(() => setLayout(next));
    } catch { /* use defaults */ }
  }, []);
  function applyLayout(next: typeof defaults) {
    setLayout(next);
    try { localStorage.setItem("desk-layout-v1", JSON.stringify(next)); }
    catch { /* session-only layout */ }
  }
  const {
    data: portfolioData,
    connected: portfolioConnected,
    error: portfolioError,
    refetch: refetchPortfolio,
    account,
    viewedAccount,
    portfolioAccountError,
    statusMismatch,
    statusStale,
    statusAt,
    refetchStatus,
  } = usePortfolio();
  const setAccount = useUi((s) => s.setAccount);
  const ticker = useUi((s) => s.ticker);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  const { data: status, error: statusError } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
  });
  const {
    data: scan,
    isLoading: scanLoading,
    isFetching: scanFetching,
    error: scanError,
    refetch: refetchScan,
  } = useQuery({
    queryKey: ["scan"],
    queryFn: () => api<ScanResponse>("/api/scan"),
    refetchInterval: 30_000,
  });

  // A retained scan is stale the moment a refetch fails, and by age
  // once it is older than the 30s poll can explain (90s, the same
  // freshness bound the shell uses for status). A future/invalid
  // as_of is not fresh either.
  const scanAsOfMs = scan ? Date.parse(scan.as_of) : NaN;
  const scanStale =
    Boolean(scan) &&
    (Boolean(scanError) ||
      !Number.isFinite(scanAsOfMs) ||
      scanAsOfMs > now ||
      now - scanAsOfMs > 90_000);
  const top = scan?.top?.[0];
  const bottom = scan?.bottom?.[scan.bottom.length - 1];
  const universeTotal: number | undefined = scan?.universe_total;
  const available = (scan as { available?: number } | undefined)?.available;
  const scanned: number | undefined = scan?.scanned;
  const unavailable =
    typeof universeTotal === "number" && typeof available === "number"
      ? Math.max(0, universeTotal - available)
      : undefined;
  // One source for the account label: the validated portfolio response
  // (viewedAccount, from usePortfolio). Before figures arrive the
  // requested account names what is loading; a mismatch or an
  // unverified response gets no Real/Demo label at all.
  const heroAccount =
    viewedAccount ??
    (portfolioData || portfolioAccountError || statusMismatch ? null : account);
  const decideHref = `/decide/${encodeURIComponent(ticker)}`;
  const stalePrefix = statusStale ? "Last known (stale): " : "";
  // Live trading is read from status, never hardcoded: fresh OFF,
  // last-known OFF when stale, unknown when unread, reported ON if
  // the server ever says so.
  const liveTrading =
    typeof status?.live_trading_enabled === "boolean" ? status.live_trading_enabled : null;
  // Paper is only asserted when live trading is OFF *and* the status
  // check confirms trading_mode paper-only; otherwise unknown wording.
  const paperConfirmed =
    liveTrading === false && status?.trading_mode === "paper-only";
  const paperUnknownNote =
    !status && !statusError
      ? "Paper trading: checking…"
      : "Paper trading: unknown — status did not confirm it.";
  const aiDeepseek =
    typeof status?.configured?.deepseek === "boolean" ? status.configured.deepseek : null;
  const aiJev =
    typeof status?.configured?.jev_openrouter === "boolean"
      ? status.configured.jev_openrouter
      : null;
  const aiBothReady = aiDeepseek === true && aiJev === true;
  const aiNotConfigured = aiDeepseek === false || aiJev === false;
  const missingAi =
    aiDeepseek === false && aiJev === false
      ? "DeepSeek and Jev are"
      : aiDeepseek === false
        ? "DeepSeek is"
        : "Jev is";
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
  const setupUnknown =
    Boolean(status) &&
    !setupIncomplete &&
    !(status?.configured?.etoro_client === true && status?.configured?.app_secret === true);
  const liveTradingValue = !status
    ? statusError
      ? "Unknown"
      : "Checking…"
    : liveTrading === null
      ? `${stalePrefix}Unknown`
      : liveTrading
        ? `${stalePrefix}Reported ON — do not trade`
        : statusStale
          ? "OFF — last known (stale)"
          : "OFF";

  const aiReadiness = !status
    ? statusError
      ? "Unknown"
      : "Checking…"
    : `${stalePrefix}${
        aiBothReady
          ? "Ready — both AIs"
          : aiDeepseek === null || aiJev === null
            ? "Unknown — status did not report both AI checkers"
            : aiDeepseek || aiJev
              ? "Partial — one AI ready"
              : "Not configured"
      }`;

  // Actionable exceptions only; stale state is never presented as current.
  const criticalExceptions: string[] = [];
  const exceptions: string[] = [];
  if (statusMismatch) {
    criticalExceptions.push("Account mismatch: the status check did not return one consistent Real or Demo account, so the connection state is unknown and no account label is guessed. Sign in again if this persists.");
  }
  if (liveTrading === true) {
    criticalExceptions.push(`${stalePrefix}Live trading is reported ON by the status check, which this app must never do. Do not trade; check the Risk page.`);
  }
  if (status?.risk?.killSwitch) {
    criticalExceptions.push(
      `${stalePrefix}Emergency stop (kill-switch) is ON${status.risk.killSwitchReason ? `: ${status.risk.killSwitchReason}` : ""}. ${paperConfirmed ? "No new paper trades" : "No new trades should be placed"} until it is turned off on the Risk page.`,
    );
  }
  if (status && !status.connected && !statusMismatch) {
    exceptions.push(`${stalePrefix}eToro is not connected yet. Sign in to see your Real balance and trades, read-only. Demo is optional, and ${paperConfirmed ? "paper exploration" : "exploration"} works without signing in.`);
  }
  if (aiNotConfigured) {
    exceptions.push(`${stalePrefix}AI not configured — ${missingAi} not set up, so AI decisions will say NO_TRADE (no trade suggested) until setup is finished. That is the fail-closed rule working as intended.`);
  } else if (status && (aiDeepseek === null || aiJev === null)) {
    exceptions.push(`${stalePrefix}AI readiness is unknown — the status check did not report both AI checkers, so neither vote is assumed ready.`);
  }
  if (status && liveTrading === null) {
    exceptions.push(`${stalePrefix}Live trading status is unknown — the status check did not report it, so it is not assumed OFF. ${paperUnknownNote}`);
  } else if (status && liveTrading === false && !paperConfirmed) {
    exceptions.push(`${stalePrefix}Live trading is OFF, but paper trading is unknown — the status check did not confirm trading_mode paper-only.`);
  }
  if (sessionExpired) {
    exceptions.push(`${stalePrefix}Your eToro session has expired. Reconnect to restore the read-only view; your positions do not change.`);
  } else if (sessionExpiringSoon) {
    exceptions.push(`${stalePrefix}Your eToro session expires in about ${sessionMinutesLeft} minute${sessionMinutesLeft === 1 ? "" : "s"}. Reconnect to keep the read-only view, or let it expire; your positions do not change either way.`);
  }
  if (setupIncomplete) {
    exceptions.push(`${stalePrefix}Setup incomplete — eToro sign-in is not configured yet${status?.connected ? "; reconnecting may not work" : " and cannot start"} until the site owner finishes setup.`);
  } else if (setupUnknown) {
    exceptions.push(`${stalePrefix}Setup status is unknown — the status check did not report whether eToro sign-in is configured.`);
  }
  if (statusError && status) {
    exceptions.push(`The latest status check failed, so connection, AI, emergency-stop and live-trading state on this page are last known${statusAt > 0 ? ` from ${new Date(statusAt).toLocaleTimeString()}` : ""} and may be stale — not current.`);
  } else if (statusError) {
    exceptions.push("Status could not be loaded. Connection, AI and live-trading state are unknown right now. The app does not guess them.");
  } else if (statusStale) {
    exceptions.push(`Status is stale${statusAt > 0 ? ` (last known from ${new Date(statusAt).toLocaleTimeString()})` : ""}, so connection, AI, emergency-stop and live-trading state on this page may be out of date.`);
  }
  if (scanError) {
    exceptions.push("The market scan is unavailable. Chart and watchlist prices load separately.");
  }
  const attentionItems = exceptions;

  const connected = Boolean(status?.connected) && !statusMismatch;

  // Plain one-line answer to "what can I do right now".
  const accountLabel = statusMismatch || portfolioAccountError
    ? "account unknown"
    : heroAccount === "real" && portfolioConnected
      ? "Real account · read-only"
      : heroAccount === "demo" && portfolioConnected
        ? "Demo account · optional"
        : connected
          ? "eToro connected"
          : status
            ? "not connected"
            : statusError
              ? "connection unknown"
              : "checking connection…";
  const paperLabel = !status
    ? statusError
      ? "paper trading: unknown"
      : "checking paper trading…"
    : liveTrading === true
      ? "live trading reported ON — do not trade"
      : paperConfirmed
        ? statusStale
          ? "last known: paper trading · no real orders"
          : "Paper trading · no real orders"
        : liveTrading === false
          ? "paper trading: unknown"
          : "trading mode unknown";
  const capability =
    liveTrading === true
      ? "Do not place trades; check the Risk page."
      : "Explore markets and review evidence. This app cannot place real orders.";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Today"
        description="Select a symbol to explore its price history, test a rule or practice a trade."
        actions={
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <details className="relative">
              <summary className="cursor-pointer rounded-md border px-3 py-3">Customize</summary>
              <div className="absolute left-0 z-30 mt-1 w-52 rounded-lg border bg-card p-3 shadow-lg">
                {(Object.keys(panels) as Panel[]).map(key => (
                  <label key={key} className="flex min-h-11 items-center gap-2">
                    <input type="checkbox" disabled={key === "left" && !layout.watch} checked={layout[key]}
                      onChange={() => applyLayout({ ...layout, [key]: !layout[key] })} />
                    {panels[key]}
                  </label>
                ))}
                <button className="min-h-11 text-accent underline" onClick={() => applyLayout(defaults)}>Reset layout</button>
              </div>
            </details>
            <Link className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 font-medium text-primary-foreground" href="/markets">Find instruments</Link>
          </div>
        }
        meta={
          <span>
            Not financial advice. You can lose money.
            {statusStale ? ` ${stalePrefix.replace(": ", "")} status.` : ""}
          </span>
        }
      />

      {criticalExceptions.length > 0 && (
        <div role="alert" className="border-l-2 border-warn bg-warn/10 px-4 py-2 text-sm">
          {criticalExceptions.map(message => <p key={message}>{message}</p>)}
        </div>
      )}
      {layout.watch && layout.left && <Watchlist />}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 overflow-hidden rounded-lg border bg-card"><HeroChart /></div>
        <InstrumentDock />
      </div>
      {layout.watch && !layout.left && <Watchlist />}
      <nav aria-label="Dashboard sections" className="flex flex-wrap gap-x-5 border-y text-sm">
        <a className="inline-flex min-h-11 items-center hover:text-accent" href="#home-answer">Overview</a>
        {(["market", "accounts", "decisions"] as const).map(key => layout[key] &&
          <a key={key} className="inline-flex min-h-11 items-center hover:text-accent" href={"#home-" + key}>{panels[key]}</a>)}
      </nav>
      <div className="grid gap-4 xl:grid-cols-2">
      <section aria-labelledby="home-answer">
        <SectionHeader id="home-answer" title="Right now" />
        <div className="space-y-3 border-l-2 border-accent bg-card p-4 text-sm leading-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={liveTrading === true ? "warn" : paperConfirmed ? "info" : "neutral"}>
              {paperLabel}
            </StatusPill>
            <StatusPill tone={heroAccount === "real" && portfolioConnected ? "accent" : "neutral"}>
              {accountLabel}
            </StatusPill>
          </div>
          <p className="min-w-0 sm:flex-1">
            {capability}
          </p>
        </div>
      </section>

      {attentionItems.length > 0 && (
        <section aria-labelledby="home-attention">
          <SectionHeader id="home-attention" title="Needs attention" />
          <div role="alert" className="border-l-2 border-warn bg-warn/5 p-4">
            <ul className="list-disc space-y-1.5 pl-4 text-sm leading-relaxed marker:text-warn">
              {attentionItems.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">
              Live trading: {liveTradingValue}. AI readiness: {aiReadiness}.
            </p>
          </div>
        </section>
      )}

      </div>

      {layout.market && <section aria-labelledby="home-market">
        <SectionHeader
          id="home-market"
          title="Market pulse"
          meta={
            scan ? (
              <span className="tnum">
                {scanStale ? "Stale — last scan " : scanFetching ? "Refreshing — scan as of " : "Scan as of "}
                <time dateTime={scan.as_of}>{new Date(scan.as_of).toLocaleTimeString()}</time>
              </span>
            ) : null
          }
        />
        <div>
          <Card className="lg:col-span-1">
            <CardContent className="grid gap-4 p-panel sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Available" value={countLabel(available)} hint={scan ? "markets priced in the latest scan" : "coverage, not a live price for every symbol"} />
              <Stat label="Unavailable" value={countLabel(unavailable)} />
              <Stat label="Scanned" value={countLabel(scanned)} />
              <Stat label="Universe total" value={countLabel(universeTotal)} />
              {scanLoading && (
                <LoadingState label="Scanning markets…" className="space-y-1.5">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                </LoadingState>
              )}
              <p className="text-sm">
                <Link href={decideHref} className="inline-flex min-h-11 items-center rounded font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Open the {ticker} decision page — safety checks, AI votes and{" "}
                  {paperConfirmed ? "paper ticket" : "ticket"} →
                </Link>
              </p>
            </CardContent>
          </Card>
        </div>
        {scanError && (
          <ErrorBanner
            className="mt-3"
            message={`Market scan unavailable: ${friendlyError(scanError, "the market scan could not be loaded. It retries automatically.")}${scan ? ` Figures below are from the last scan at ${new Date(scan.as_of).toLocaleTimeString()} and may be stale.` : ""}`}
            onRetry={() => refetchScan()}
          />
        )}
      </section>}

      {layout.accounts && <section aria-labelledby="home-accounts">
        <SectionHeader
          id="home-accounts"
          title="Accounts"
          description="Real account is read-only and the default. Demo is optional."
        />
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>
                {heroAccount === "real" && portfolioConnected
                  ? "Real account · read-only"
                  : heroAccount === "demo" && portfolioConnected
                    ? "Demo account · optional"
                    : statusMismatch || portfolioAccountError
                      ? "Your eToro account — account unknown"
                      : "Your eToro account"}
              </CardTitle>
              {portfolioConnected && <AccountToggle />}
            </div>
          </CardHeader>
          <CardContent>
            {portfolioConnected && viewedAccount && portfolioData?.summary ? (
              <div>
                {portfolioError ? (
                  <p className="mb-2 text-sm text-warn" role="alert">
                    Could not refresh — showing your last snapshot
                    {portfolioData.fetched_at ? ` from ${new Date(portfolioData.fetched_at).toLocaleTimeString()}` : ""}.
                    It may be out of date, not current.
                  </p>
                ) : portfolioData.fetched_at ? (
                  <p className="mb-2 text-xs text-muted-foreground">Fetched from eToro at {new Date(portfolioData.fetched_at).toLocaleTimeString()} · polling, may be delayed.</p>
                ) : null}
                <Stat
                  label="Total value (equity estimate)"
                  value={
                    portfolioData.summary.equityEstimate === null
                      ? DASH
                      : portfolioData.summary.currency
                        ? portfolioData.summary.equityEstimate.toLocaleString(undefined, {
                            style: "currency",
                            currency: portfolioData.summary.currency,
                          })
                        : `${portfolioData.summary.equityEstimate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (currency not returned by eToro)`
                  }
                />
                <p className="tnum mt-2.5 text-sm leading-relaxed text-muted-foreground">
                  Cash not invested{" "}
                  {portfolioData.summary.cash === null
                    ? DASH
                    : portfolioData.summary.currency
                      ? portfolioData.summary.cash.toLocaleString(undefined, {
                          style: "currency",
                          currency: portfolioData.summary.currency,
                        })
                      : `${portfolioData.summary.cash.toFixed(2)} (currency not returned by eToro)`} ·{" "}
                  {portfolioData.summary.positions.length} open position
                  {portfolioData.summary.positions.length === 1 ? "" : "s"} ·{" "}
                  <Link href="/portfolio" className="rounded underline underline-offset-4 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    see balance &amp; trades
                  </Link>
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {viewedAccount === "demo"
                    ? "Optional Demo account, virtual money. Your Real account is the default view."
                    : paperConfirmed
                      ? "Your Real account, read-only. This app cannot place orders."
                      : `Your Real account, read-only. ${paperUnknownNote}`}
                </p>
              </div>
            ) : statusMismatch || portfolioAccountError ? (
              <div className="space-y-2 text-sm">
                <p className="text-destructive" role="alert">
                  Account mismatch:{" "}
                  {portfolioAccountError ??
                    "the status check did not return one consistent Real or Demo account, so the connection state is unknown."}{" "}
                  No balance is shown and no Real/Demo label is guessed.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    onClick={() => {
                      refetchStatus();
                      refetchPortfolio();
                    }}
                  >
                    Try again
                  </Button>
                  <Button variant="outline" size="sm" className="min-h-11" asChild>
                    <Link href="/login?returnTo=%2F">Sign in again</Link>
                  </Button>
                </div>
              </div>
            ) : portfolioConnected && portfolioError ? (
              <div className="space-y-2 text-sm">
                <p className="text-destructive" role="alert">
                  Your {account === "real" ? "Real" : "Demo"} account could not be read:{" "}
                  {friendlyError(portfolioError, "eToro did not return your portfolio.")} Nothing
                  was substituted with other data.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" className="min-h-11" onClick={() => refetchPortfolio()}>
                    Try again
                  </Button>
                  {(portfolioError as { status?: number; code?: string }).status !== 401 &&
                    (portfolioError as { code?: string }).code !== "not_connected" &&
                    (portfolioError as { code?: string }).code !== "etoro_token_expired" && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-11"
                        onClick={() => setAccount(account === "real" ? "demo" : "real")}
                      >
                        View {account === "real" ? "Demo · optional" : "Real account"} instead
                      </Button>
                    )}
                </div>
              </div>
            ) : portfolioConnected ? (
              <LoadingState label={`Connected — loading your ${account === "real" ? "Real" : "Demo"} balance and trades…`}>
                <Skeleton className="h-10 w-40" />
                <Skeleton className="h-4 w-full" />
              </LoadingState>
            ) : portfolioConnected === undefined && !status && statusError ? (
              <div className="space-y-2 text-sm">
                <p className="text-destructive" role="alert">
                  Whether eToro is connected is unknown — the status check failed, so no
                  balance is shown and no account label is guessed.
                </p>
                <Button variant="outline" size="sm" className="min-h-11" onClick={() => refetchStatus()}>
                  Try again
                </Button>
              </div>
            ) : portfolioConnected === undefined ? (
              <LoadingState label="Checking whether eToro is connected…">
                <Skeleton className="h-10 w-40" />
                <Skeleton className="h-4 w-3/4" />
              </LoadingState>
            ) : (
              <EmptyState
                title={
                  statusStale
                    ? "Last known (stale): not connected — no balance to show"
                    : "Not connected — no balance to show"
                }
                action={
                  <Button size="sm" variant="outline" className="min-h-11" asChild>
                    <Link href="/login?returnTo=%2F">Connect eToro — Real account · read-only</Link>
                  </Button>
                }
              >
                Explore first; connect when you want your own balance and trades
                here, read-only — Real by default, Demo optional. Nothing is
                invented while you are not connected.
              </EmptyState>
            )}
          </CardContent>
        </Card>
      </section>}

      {layout.decisions && <section aria-labelledby="home-decisions">
        <SectionHeader
          id="home-decisions"
          title="Decisions"
          description="No recent decision log is returned by the API. Open a symbol to see its checks, votes and any paper ticket."
          action={
            <Link href="/markets" className="inline-flex min-h-11 items-center rounded font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Browse all markets
            </Link>
          }
        />
        {scanLoading ? (
          <LoadingState label="Scanning markets…" className="rounded-lg border bg-card p-panel">
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </LoadingState>
        ) : scanError && !top ? (
          <p className="rounded-lg border bg-card p-panel text-sm leading-relaxed">
            Scan unavailable: {friendlyError(scanError, "the market scan could not be loaded.")}{" "}
            Nothing here invents a mover while it is down.
          </p>
        ) : top ? (
          <Card>
            <CardContent className="p-panel sm:p-panel">
              <p className="text-sm font-medium text-muted-foreground">
                {scanStale
                  ? "Strongest mover in the last scan — stale"
                  : "Strongest mover in the latest scan"}
              </p>
              <p className="mt-2 text-balance text-xl font-semibold leading-snug tracking-tight">
                <Link
                  href={`/decide/${encodeURIComponent(top.ticker)}`}
                  className="rounded underline-offset-4 hover:underline transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {scanStale ? "Why was " : "Why is "}
                  <span className="tnum">{top.ticker}</span>
                  {scanStale
                    ? " leading in the last scan — and would the gates let it through?"
                    : " leading — and would the gates let it through?"}
                </Link>
              </p>
              <p className="tnum mt-2 flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
                <span className={`text-lg font-semibold ${top.momentumPct == null || top.momentumPct === 0 ? "text-muted-foreground" : top.momentumPct > 0 ? "text-up" : "text-down"}`}>
                  {top.momentumPct == null ? DASH : fmtPct(top.momentumPct)}
                </span>
                {top.momentumPct != null && top.momentumPct !== 0 &&
                  (top.momentumPct > 0 ? (
                    <ArrowUpRight className="size-4 self-center text-up" aria-label="up" />
                  ) : (
                    <ArrowDownRight className="size-4 self-center text-down" aria-label="down" />
                  ))}
                <span>
                  rising-trend strength (momentum) · 12-month return{" "}
                  {top.ret12mPct == null ? DASH : fmtPct(top.ret12mPct)}
                  {bottom
                    ? ` · weakest: ${bottom.ticker} ${bottom.momentumPct == null ? DASH : fmtPct(bottom.momentumPct)}`
                    : ""}
                </span>
              </p>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Momentum is the trend that already happened, not a prediction it continues.
                The decision page shows the votes, the checks and the reason — NO_TRADE is a
                valid answer.
              </p>
              <p className="mt-2 flex flex-wrap gap-x-4 text-sm">
                <Link
                  href={`/decide/${encodeURIComponent(top.ticker)}`}
                  className="inline-flex min-h-11 items-center rounded font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  See the checks for {top.ticker} →
                </Link>
                <Link
                  href={decideHref}
                  className="inline-flex min-h-11 items-center rounded font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Open {ticker} →
                </Link>
              </p>
            </CardContent>
          </Card>
        ) : (
          <p className="rounded-lg border bg-card p-panel text-sm leading-relaxed">
            No scan data yet. Nothing is ranked until the scan returns, and
            nothing here fills the gap with a guess.
          </p>
        )}
      </section>}
    </div>
  );
}
