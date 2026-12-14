"use client";

// Overview page ("/") — first impression first: one promise, one primary
// action, the BTCUSD chart beside it. Everything operator-shaped
// (exceptions, AI readiness, catalogue orb, connect panel) sits below
// or behind a details disclosure; only safety-critical alerts break
// that rule. The shell (AppShell) owns the header, nav, badges and the
// single ["status"] poll; this component reads that same cache entry
// and owns only the ["scan"] poll for this page.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { api, type ScanResponse, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Skeleton } from "./ui/skeleton";
import { EmptyState, ErrorBanner } from "./ui/states";
import { HeroChart } from "./HeroChart";
import { usePortfolio } from "./PortfolioPanel";
import { AccountToggle } from "./AccountToggle";
import { friendlyError } from "./format";
import { fmtPct } from "@/lib/utils";
// Universe Orb (Three.js, lazy + reduced-motion/no-WebGL fallback, built
// by the parallel Three.js workstream). counts/universeTotal/scanned/
// available all come straight from /api/scan, never invented; the orb
// shows catalogue coverage, not live prices.
import UniverseOrb from "@/components/UniverseOrb";
import { BeforeAuthPanel } from "./AuthJourney";
import { EXPIRING_SOON_MS } from "@/lib/auth-journey";

export default function Dashboard() {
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
  // One source for the hero label: the validated portfolio response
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
  const aiKpi = (ready: boolean | undefined) =>
    !status
      ? statusError
        ? "Unknown"
        : "Checking…"
      : `${ready ? "Ready" : "Not set"}${statusStale ? " (stale)" : ""}`;

  // Critical exceptions stay visible above the hero; the rest wait in
  // the details section below. Status-derived exceptions carry their
  // freshness: last-known/stale state is never presented as current.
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
    exceptions.push("The market scan could not be loaded. Nothing below invents prices while it is unavailable.");
  }

  const connected = Boolean(status?.connected) && !statusMismatch;
  const balanceSummary =
    portfolioConnected && viewedAccount && portfolioData?.summary ? portfolioData.summary : null;

  return (
    <>
      {criticalExceptions.length > 0 && (
        <div role="alert" className="border-l-2 border-warn pl-3">
          <ul className="list-disc space-y-1.5 pl-4 text-sm leading-relaxed marker:text-warn">
            {criticalExceptions.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Hero: one promise, one primary action, chart beside it. The
          chart defaults to BTCUSD, so a first-time visitor sees a real
          market before being asked to connect anything. */}
      <div className="grid items-start gap-5 lg:grid-cols-5">
        <div className="lg:col-span-2 lg:pt-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {!status
              ? statusError
                ? "Overview · Live trading status unknown"
                : "Overview · Checking trading status…"
              : liveTrading === true
                ? `${stalePrefix}Overview · Live trading reported ON — do not trade`
                : paperConfirmed && statusStale
                  ? "Overview · Last known (stale): paper trading · no real orders"
                  : paperConfirmed
                    ? "Overview · Paper trading · no real orders"
                    : liveTrading === false
                      ? `${stalePrefix}Overview · Live trading OFF · paper trading: unknown`
                      : `${stalePrefix}Overview · Live trading status unknown`}
          </p>
          <h1 className="mt-2 text-balance text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl">
            See why the bot says no.
          </h1>
          <p className="mt-3 max-w-xl text-pretty text-base leading-relaxed text-muted-foreground">
            It scans{" "}
            {universeTotal ? `${universeTotal.toLocaleString()} markets` : "the full market catalogue"},{" "}
            {aiBothReady
              ? "DeepSeek and Jev vote"
              : aiNotConfigured
                ? "DeepSeek and Jev are meant to vote, but an AI checker is not configured (see the note below)"
                : "DeepSeek and Jev vote when configured"}
            , and fixed risk gates can veto both. Every call goes in the ledger,
            NO_TRADE included.{" "}
            {paperConfirmed
              ? "No profit is promised, and no live orders are placed."
              : liveTrading === true
                ? "No profit is promised."
                : `No profit is promised. ${paperUnknownNote}`}
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button size="lg" className="min-h-11" asChild>
              <Link href="/decide/BTC-USD">Explore BTCUSD</Link>
            </Button>
            {connected ? (
              <Link
                href="/markets"
                className="inline-flex min-h-11 items-center rounded text-sm font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Browse all markets
              </Link>
            ) : (
              <Link
                href="/login?returnTo=%2F"
                className="inline-flex min-h-11 items-center rounded text-sm font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {statusMismatch
                  ? "Sign in again"
                  : "Connect eToro — Real account · read-only"}
              </Link>
            )}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Not financial advice. You can lose money.
          </p>

          {balanceSummary && viewedAccount && (
            <p className="tnum mt-5 border-t pt-4 text-sm leading-relaxed">
              <span className="font-semibold">
                {viewedAccount === "real" ? "Real account · read-only" : "Demo account · optional"}
              </span>{" "}
              ·{" "}
              {balanceSummary.equityEstimate === null
                ? "total value —"
                : balanceSummary.currency
                  ? balanceSummary.equityEstimate.toLocaleString(undefined, {
                      style: "currency",
                      currency: balanceSummary.currency,
                    })
                  : `${balanceSummary.equityEstimate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (currency not returned by eToro)`}{" "}
              · {balanceSummary.positions.length} open position
              {balanceSummary.positions.length === 1 ? "" : "s"} ·{" "}
              <Link href="/portfolio" className="rounded underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                balance &amp; trades
              </Link>
              {portfolioError ? (
                <span className="block text-warn">
                  Could not refresh — this is your last snapshot
                  {portfolioData?.fetched_at
                    ? ` from ${new Date(portfolioData.fetched_at).toLocaleTimeString()}`
                    : ""}
                  , and it may be out of date.
                </span>
              ) : null}
            </p>
          )}

          {/* Proof strip: only what the data on this page can back up. */}
          <ul className="mt-6 space-y-2.5 border-t pt-4 text-sm leading-relaxed text-muted-foreground">
            <li className="tnum">
              <span className="font-semibold text-foreground">
                {scan
                  ? `${(available ?? scan.n).toLocaleString()} / ${universeTotal?.toLocaleString() ?? "—"}`
                  : scanError
                    ? "Unavailable"
                    : "Checking…"}
              </span>{" "}
              markets priced in the latest scan
              {scan ? (
                <>
                  {" "}
                  ({scanStale ? "stale — last scan " : scanFetching ? "refreshing — scan as of " : "scan as of "}
                  <time dateTime={scan.as_of}>{new Date(scan.as_of).toLocaleTimeString()}</time>,
                  polling, may be delayed)
                </>
              ) : (
                " — coverage, not a live price for every symbol"
              )}
              .
            </li>
            <li className={aiNotConfigured ? "font-medium text-warn" : undefined}>
              {aiBothReady ? (
                <>
                  {stalePrefix}Two AI votes, one risk veto. The AIs can be overruled; the gates
                  cannot.{" "}
                </>
              ) : aiNotConfigured ? (
                <>
                  {stalePrefix}AI not configured — {missingAi} not set up, so AI
                  decisions say NO_TRADE (no trade suggested) until setup is
                  finished. The risk gates still apply.{" "}
                </>
              ) : (
                <>
                  {!status && !statusError
                    ? "Checking whether both AI checkers are configured — neither vote is assumed ready yet. "
                    : "AI readiness unknown — neither AI vote is assumed ready, and decisions fail closed to NO_TRADE. "}
                </>
              )}
              <Link href="/evidence" className="rounded underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                See the measured evidence
              </Link>
              .
            </li>
            <li>
              Live trading: <span className="font-semibold text-foreground">{liveTradingValue}</span>
              {paperConfirmed && !statusStale
                ? " — paper trading · no real orders, manual tickets only."
                : paperConfirmed
                  ? " — paper trading · no real orders on the last known check; the current state is unknown."
                  : liveTrading === false
                    ? " — paper trading: unknown, status did not confirm it."
                    : "."}
            </li>
            {(sessionExpired || sessionExpiringSoon || setupIncomplete) && (
              <li className="font-medium text-warn">
                {stalePrefix}
                {sessionExpired
                  ? "Session expired — reconnect to restore the read-only view. "
                  : sessionExpiringSoon
                    ? `Session expiring soon — ends in about ${sessionMinutesLeft} minute${sessionMinutesLeft === 1 ? "" : "s"}; reconnect to keep the read-only view. `
                    : ""}
                {setupIncomplete
                  ? `Setup incomplete — eToro sign-in is not configured yet${status?.connected ? "; reconnecting may not work" : " and cannot start"} until the site owner finishes setup. `
                  : ""}
                <Link href="/login?returnTo=%2F" className="rounded underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {sessionExpired || sessionExpiringSoon ? "Reconnect eToro" : "Sign-in setup"}
                </Link>
                .
              </li>
            )}
          </ul>
        </div>

        <div className="min-w-0 lg:col-span-3">
          <HeroChart />
          <p className="mt-1 text-sm">
            <Link href={decideHref} className="inline-flex min-h-11 items-center rounded font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Open the {ticker} decision page — safety checks, AI votes and{" "}
              {paperConfirmed ? "paper ticket" : "ticket"} →
            </Link>
          </p>
        </div>
      </div>

      {scanError && (
        <ErrorBanner
          message={`Market scan unavailable: ${friendlyError(scanError, "the market scan could not be loaded. It retries automatically.")}${scan ? ` Figures below are from the last scan at ${new Date(scan.as_of).toLocaleTimeString()} and may be stale.` : ""}`}
          onRetry={() => refetchScan()}
        />
      )}

      {/* Curiosity loop next to the account: the strongest mover as an
          open question, answered only on its decision page. */}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <CardContent className="p-5 sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                {scanStale
                  ? "Strongest mover in the last scan — stale"
                  : "Strongest mover in the latest scan"}
              </h2>
              {scan && (
                <p className="tnum text-xs text-muted-foreground">
                  {scanStale ? "Stale — last scan " : scanFetching ? "Refreshing… scan as of " : "Scan as of "}
                  <time dateTime={scan.as_of}>{new Date(scan.as_of).toLocaleTimeString()}</time>
                </p>
              )}
            </div>
            {scanLoading ? (
              <div aria-busy="true" className="space-y-2 pt-3">
                <span className="sr-only">Scanning markets…</span>
                <Skeleton className="h-8 w-3/4" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : scanError && !top ? (
              <p className="mt-3 text-sm leading-relaxed">
                Scan unavailable: {friendlyError(scanError, "the market scan could not be loaded.")}{" "}
                Nothing here invents a mover while it is down.
              </p>
            ) : top ? (
              <>
                <p className="mt-3 text-balance text-2xl font-semibold leading-snug tracking-tight">
                  <Link
                    href={`/decide/${encodeURIComponent(top.ticker)}`}
                    className="rounded underline-offset-4 transition-colors motion-reduce:transition-none hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                    {top.momentumPct == null ? "—" : fmtPct(top.momentumPct)}
                  </span>
                  {top.momentumPct != null && top.momentumPct !== 0 &&
                    (top.momentumPct > 0 ? (
                      <ArrowUpRight className="size-4 self-center text-up" aria-label="up" />
                    ) : (
                      <ArrowDownRight className="size-4 self-center text-down" aria-label="down" />
                    ))}
                  <span>
                    rising-trend strength (momentum) · 12-month return{" "}
                    {top.ret12mPct == null ? "—" : fmtPct(top.ret12mPct)}
                    {bottom
                      ? ` · weakest: ${bottom.ticker} ${bottom.momentumPct == null ? "—" : fmtPct(bottom.momentumPct)}`
                      : ""}
                  </span>
                </p>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  DeepSeek and Jev might disagree about it. A risk gate might veto
                  both. Either way the decision page shows the votes, the checks
                  and the reason — and NO_TRADE is a valid answer. Momentum is the
                  trend that already happened, not a prediction it continues.
                </p>
                <p className="mt-2 text-sm">
                  <Link
                    href={`/decide/${encodeURIComponent(top.ticker)}`}
                    className="inline-flex min-h-11 items-center rounded font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    See the checks for {top.ticker} →
                  </Link>
                </p>
              </>
            ) : (
              <p className="mt-3 text-sm leading-relaxed">
                No scan data yet. Nothing is ranked until the scan returns, and
                nothing here fills the gap with a guess.
              </p>
            )}
          </CardContent>
        </Card>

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
                <div className="tnum text-4xl font-semibold leading-none tracking-tight">
                  {portfolioData.summary.equityEstimate === null
                    ? "—"
                    : portfolioData.summary.currency
                      ? portfolioData.summary.equityEstimate.toLocaleString(undefined, {
                          style: "currency",
                          currency: portfolioData.summary.currency,
                        })
                      : `${portfolioData.summary.equityEstimate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (currency not returned by eToro)`}
                </div>
                <p className="tnum mt-2.5 text-sm leading-relaxed text-muted-foreground">
                  Total value (equity estimate). Cash not invested{" "}
                  {portfolioData.summary.cash === null
                    ? "—"
                    : portfolioData.summary.currency
                      ? portfolioData.summary.cash.toLocaleString(undefined, {
                          style: "currency",
                          currency: portfolioData.summary.currency,
                        })
                      : `${portfolioData.summary.cash.toFixed(2)} (currency not returned by eToro)`} ·{" "}
                  {portfolioData.summary.positions.length} open position
                  {portfolioData.summary.positions.length === 1 ? "" : "s"} ·{" "}
                  <Link href="/portfolio" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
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
              <div aria-busy="true" className="space-y-2">
                <span className="sr-only">
                  Connected — loading your {account === "real" ? "Real" : "Demo"} balance and trades…
                </span>
                <Skeleton className="h-10 w-40" />
                <Skeleton className="h-4 w-full" />
              </div>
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
              <div aria-busy="true" className="space-y-2">
                <span className="sr-only">Checking whether eToro is connected…</span>
                <Skeleton className="h-10 w-40" />
                <Skeleton className="h-4 w-3/4" />
              </div>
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
      </div>

      {/* Progressive disclosure: the operator view, on request. */}
      <details className="group rounded-xl border bg-card text-card-foreground shadow-sm">
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 rounded-xl px-5 py-3 text-sm font-medium transition-colors motion-reduce:transition-none hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6">
          Status details
          {exceptions.length > 0 && (
            <span className="text-warn">
              · {exceptions.length} thing{exceptions.length === 1 ? "" : "s"} to check
            </span>
          )}
          <span className="font-normal text-muted-foreground">
            · AI readiness · catalogue coverage
            {status && !status.connected && !statusStale && !statusMismatch
              ? " · connecting eToro"
              : ""}
          </span>
        </summary>
        <div className="space-y-5 border-t px-5 py-5 sm:px-6">
          <section aria-labelledby="home-attention">
            <h2 id="home-attention" className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              Needs attention
            </h2>
            {exceptions.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm leading-relaxed marker:text-warn">
                {exceptions.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                {criticalExceptions.length > 0
                  ? "Nothing else needs attention beyond the alert at the top of this page."
                  : !status
                    ? "Checking connection and AI status…"
                    : "Nothing urgent on the latest fresh status check. eToro is connected, both AI checkers are ready, live trading is OFF, and paper trading places no real orders."}
              </p>
            )}
          </section>

          <section aria-labelledby="home-ai-readiness">
            <h2 id="home-ai-readiness" className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              AI readiness — {aiReadiness}
            </h2>
            <dl className="mt-2 grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-medium">AI vote 1 — DeepSeek: {aiKpi(aiDeepseek ?? undefined)}</dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  Scout, skeptic, chief and jury votes. Votes only; the safety
                  checks decide.
                </dd>
              </div>
              <div>
                <dt className="font-medium">AI vote 2 — Jev: {aiKpi(aiJev ?? undefined)}</dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  Probability forecast vote, via OpenRouter.{" "}
                  <Link href="/risk" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    Risk controls
                  </Link>{" "}
                  ·{" "}
                  <Link href="/markets" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    Browse all markets
                  </Link>
                </dd>
              </div>
            </dl>
          </section>

          <UniverseOrb
            counts={scan?.counts}
            universeTotal={universeTotal}
            scanned={scan?.scanned}
            available={available}
            unavailable={Boolean(scanError && !scan)}
          />

          {status && !status.connected && !statusStale && !statusMismatch && (
            <BeforeAuthPanel universeTotal={universeTotal} />
          )}
        </div>
      </details>
    </>
  );
}
