"use client";

// Overview page ("/") — decision-first, links to deeper pages instead of
// copying their panels. The shell (AppShell) owns the header, nav, badges
// and the single ["status"] poll; this component reads that same cache
// entry and owns only the ["scan"] poll for this page.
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
        status.configured.deepseek && status.configured.jev_openrouter
          ? "Ready — both AIs"
          : status.configured.deepseek || status.configured.jev_openrouter
            ? "Partial — one AI ready"
            : "Not configured"
      }`;
  const aiKpi = (ready: boolean | undefined) =>
    !status
      ? statusError
        ? "Unknown"
        : "Checking…"
      : `${ready ? "Ready" : "Not set"}${statusStale ? " (stale)" : ""}`;

  // Exceptions first: anything that needs attention outranks market movers.
  // Status-derived exceptions carry their freshness: last-known/stale
  // state is never presented as a current check.
  const exceptions: string[] = [];
  if (statusMismatch) {
    exceptions.push("Account mismatch: the status check did not return one consistent Real or Demo account, so the connection state is unknown and no account label is guessed. Sign in again if this persists.");
  }
  if (liveTrading === true) {
    exceptions.push(`${stalePrefix}Live trading is reported ON by the status check, which this app must never do. Do not trade; check the Risk page.`);
  }
  if (status?.risk?.killSwitch) {
    exceptions.push(
      `${stalePrefix}Emergency stop (kill-switch) is ON${status.risk.killSwitchReason ? `: ${status.risk.killSwitchReason}` : ""}. No new paper trades until it is turned off on the Risk page.`,
    );
  }
  if (status && !status.connected && !statusMismatch) {
    exceptions.push(`${stalePrefix}eToro is not connected yet. Sign in to see your Real balance and trades, read-only. Demo is optional, and paper exploration works without signing in.`);
  }
  if (status && (!status.configured.deepseek || !status.configured.jev_openrouter)) {
    exceptions.push(`${stalePrefix}An AI checker is not configured, so AI decisions will say NO_TRADE (no trade suggested) until it is set up. That is the fail-closed rule working as intended.`);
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

  return (
    <>
      {/* Landing header: what this page is for, in one breath. The
          account and paper labels below stay exact; nothing here
          promises a return. */}
      <div className="max-w-3xl">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {!status
            ? statusError
              ? "Overview · Live trading status unknown"
              : "Overview · Checking trading status…"
            : liveTrading === true
              ? `${stalePrefix}Overview · Live trading reported ON — do not trade`
              : liveTrading === false && statusStale
                ? "Overview · Last known (stale): paper trading · no real orders"
                : liveTrading === false
                  ? "Overview · Paper trading · no real orders"
                  : `${stalePrefix}Overview · Live trading status unknown`}
        </p>
        <h1 className="mt-2 text-balance text-3xl font-semibold leading-[1.08] tracking-tight sm:text-4xl">
          Check a market before you trade it
        </h1>
        <p className="mt-3 max-w-2xl text-pretty text-base leading-relaxed text-muted-foreground">
          Scan the catalogue, see what needs attention, then ask for a decision
          with every safety check shown. Your eToro account, when connected, is
          read-only here.
        </p>
      </div>

      {status && !status.connected && !statusStale && !statusMismatch && (
        <BeforeAuthPanel universeTotal={universeTotal} />
      )}
      {/* Decision strip + Universe Orb, side by side on desktop. Inside
          the strip the lead finding and the next safe action come first;
          the caveat and exceptions sit below a divider so they support
          the decision instead of competing with it. */}
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="p-5 sm:p-6">
            <div className="grid gap-6 sm:grid-cols-2">
              <section aria-labelledby="home-what-changed">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h2 id="home-what-changed" className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    What changed
                  </h2>
                  {scan && (
                    <p className="tnum text-xs text-muted-foreground" aria-live="polite">
                      {scanError
                        ? "Stale — last scan "
                        : scanFetching
                          ? "Refreshing… scan as of "
                          : "Scan as of "}
                      <time dateTime={scan.as_of}>
                        {new Date(scan.as_of).toLocaleTimeString()}
                      </time>
                    </p>
                  )}
                </div>
                {scanLoading ? (
                  <div aria-busy="true" className="space-y-2 pt-2">
                    <span className="sr-only">Scanning markets…</span>
                    <Skeleton className="h-8 w-40" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-3/4" />
                  </div>
                ) : scanError && !top ? (
                  <p className="mt-2 text-sm">
                    Scan unavailable: {friendlyError(scanError, "the market scan could not be loaded.")}
                  </p>
                ) : top ? (
                  <>
                    <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
                      <Link
                        href={`/decide/${encodeURIComponent(top.ticker)}`}
                        className="tnum rounded text-2xl font-semibold tracking-tight underline-offset-4 transition-colors motion-reduce:transition-none hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {top.ticker}
                      </Link>
                      <span className={`tnum text-lg font-semibold ${top.momentumPct == null || top.momentumPct === 0 ? "text-muted-foreground" : top.momentumPct > 0 ? "text-up" : "text-down"}`}>
                        {top.momentumPct == null ? "—" : fmtPct(top.momentumPct)}
                      </span>
                      {top.momentumPct != null && top.momentumPct !== 0 &&
                        (top.momentumPct > 0 ? (
                          <ArrowUpRight className="size-5 self-center text-up" aria-label="up" />
                        ) : (
                          <ArrowDownRight className="size-5 self-center text-down" aria-label="down" />
                        ))}
                    </p>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                      Leads the scan on rising-trend strength (momentum); 12-month
                      return {top.ret12mPct == null ? "—" : fmtPct(top.ret12mPct)}.
                      {bottom
                        ? ` Weakest: ${bottom.ticker} ${bottom.momentumPct == null ? "—" : fmtPct(bottom.momentumPct)}.`
                        : ""}
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-sm">
                    No scan data yet. Nothing is ranked until the scan returns, and
                    nothing here fills the gap with a guess.
                  </p>
                )}
              </section>
              <section aria-labelledby="home-next-action">
                <h2 id="home-next-action" className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  What you can safely do next
                </h2>
                <p className="mt-2 text-sm leading-relaxed">
                  Ask the AI about one symbol, read every safety check, then record
                  a paper trade if you still want to. No real money moves.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {status?.connected && !statusMismatch ? (
                    <Button size="sm" className="min-h-11" asChild>
                      <Link href={decideHref}>Ask the AI about {ticker}</Link>
                    </Button>
                  ) : (
                    <Button size="sm" className="min-h-11" asChild>
                      <Link href="/login?returnTo=%2F">
                        {statusMismatch ? "Sign in again" : "Sign in with eToro"}
                      </Link>
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="min-h-11" asChild>
                    <Link href="/markets">Browse all markets</Link>
                  </Button>
                </div>
              </section>
            </div>
            <div className="mt-6 grid gap-6 border-t pt-6 sm:grid-cols-2">
              <section aria-labelledby="home-not-prove">
                <h3 id="home-not-prove" className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  What this does not prove
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  Rising-trend strength (momentum) only — the trend that already
                  happened. Not a reason, not a prediction. A strong past trend
                  does not mean it will keep going up.
                </p>
              </section>
              <section
                aria-labelledby="home-attention"
                className={exceptions.length > 0 ? "border-l-2 border-warn pl-3" : undefined}
              >
                <h3 id="home-attention" className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  Needs attention
                </h3>
                {exceptions.length > 0 ? (
                  <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm leading-relaxed marker:text-warn">
                    {exceptions.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">
                    {!status
                      ? "Checking connection and AI status…"
                      : "Nothing urgent on the latest fresh status check. eToro is connected, both AI checkers are ready, and live trading is OFF."}
                  </p>
                )}
              </section>
            </div>
          </CardContent>
        </Card>
        <UniverseOrb
          counts={scan?.counts}
          universeTotal={universeTotal}
          scanned={scan?.scanned}
          available={available}
          unavailable={Boolean(scanError && !scan)}
        />
      </div>

      {scanError && (
        <ErrorBanner
          message={`Market scan unavailable: ${friendlyError(scanError, "the market scan could not be loaded. It retries automatically.")}${scan ? ` Figures below are from the last scan at ${new Date(scan.as_of).toLocaleTimeString()} and may be stale.` : ""}`}
          onRetry={() => refetchScan()}
        />
      )}

      {/* Hero: portfolio value summary + chart. Full portfolio lives on /portfolio. */}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-1">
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
                  Total value (equity estimate). Money not invested (cash){" "}
                  {portfolioData.summary.cash === null
                    ? "—"
                    : portfolioData.summary.currency
                      ? portfolioData.summary.cash.toLocaleString(undefined, {
                          style: "currency",
                          currency: portfolioData.summary.currency,
                        })
                      : `${portfolioData.summary.cash.toFixed(2)} (currency not returned by eToro)`} ·{" "}
                  {portfolioData.summary.positions.length} thing(s) you own (open positions) ·{" "}
                  <Link href="/portfolio" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    see balance &amp; trades
                  </Link>
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {viewedAccount === "demo"
                    ? "Optional Demo account, virtual money. Your Real account is the default view."
                    : "Your Real account, read-only. This app cannot place orders."}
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
                  <Button size="sm" className="min-h-11" asChild>
                    <Link href="/login?returnTo=%2F">Sign in with eToro</Link>
                  </Button>
                }
              >
                Sign in with eToro to see your portfolio here, read-only — Real by default, Demo optional.
                Nothing is invented while you are not connected.
              </EmptyState>
            )}
            <div className="mt-6 grid grid-cols-2 gap-5 border-t pt-5">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  Strongest rising trend
                </div>
                <div className="tnum mt-1 text-lg font-semibold tracking-tight">
                  {top ? (
                    <Link href={`/decide/${encodeURIComponent(top.ticker)}`} className="rounded underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {top.ticker} {top.momentumPct == null ? "—" : fmtPct(top.momentumPct)}
                    </Link>
                  ) : scanLoading ? (
                    "Scanning…"
                  ) : (
                    "—"
                  )}
                  {top && top.momentumPct != null && top.momentumPct !== 0 &&
                    (top.momentumPct > 0 ? (
                      <ArrowUpRight className="ml-1 inline size-4 text-up" aria-label="up" />
                    ) : (
                      <ArrowDownRight className="ml-1 inline size-4 text-down" aria-label="down" />
                    ))}
                </div>
                {top && (
                  <div className="tnum text-xs text-muted-foreground">
                    12-month return {top.ret12mPct == null ? "—" : fmtPct(top.ret12mPct)} — past trend, not a prediction
                  </div>
                )}
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">AI readiness</div>
                <div className="mt-1 text-lg font-semibold tracking-tight">{aiReadiness}</div>
                <div className="text-xs text-muted-foreground">AI checkers vote only; safety checks decide.</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <div className="lg:col-span-2">
          <HeroChart />
          <p className="mt-1 text-sm">
            <Link href={decideHref} className="inline-flex min-h-11 items-center rounded font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Open the {ticker} decision page — safety checks, AI votes and paper ticket →
            </Link>
          </p>
        </div>
      </div>

      {/* KPIs demoted to one compact status strip — exceptions live above. */}
      <Card>
        <CardContent className="grid gap-6 p-5 text-sm sm:grid-cols-2 sm:p-6 lg:grid-cols-4 lg:gap-0 lg:divide-x">
          <div className="lg:pr-5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Markets priced in latest scan</div>
            <div className="tnum mt-1.5 text-xl font-semibold tracking-tight">
              {scan ? `${available ?? scan.n} / ${universeTotal?.toLocaleString() ?? "—"}` : scanError ? "Unavailable" : "Checking…"}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              of the full catalogue — coverage, not live prices for every symbol.
              {scan ? <> {scanError ? "Stale — last successful scan as of " : "Scan as of "}<time dateTime={scan.as_of} className="tnum">{new Date(scan.as_of).toLocaleString()}</time>; polling every 30s, may be delayed.</> : ""}{" "}
              <Link href="/markets" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Browse all markets</Link>
            </p>
          </div>
          <div className="lg:px-5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">AI vote 1 — DeepSeek</div>
            <div className="mt-1.5 text-xl font-semibold tracking-tight">{aiKpi(status?.configured.deepseek)}</div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">scout / skeptic / chief / jury votes</p>
          </div>
          <div className="lg:px-5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">AI vote 2 — Jev</div>
            <div className="mt-1.5 text-xl font-semibold tracking-tight">{aiKpi(status?.configured.jev_openrouter)}</div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">probability forecast vote, via OpenRouter</p>
          </div>
          <div className="lg:pl-5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Live trading</div>
            <div className="mt-1.5 text-xl font-semibold tracking-tight">{liveTradingValue}</div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {!status
                ? statusError
                  ? "Status could not be loaded, so this is unknown — not assumed OFF. "
                  : "Reading the status check… "
                : liveTrading === true
                  ? "The status check reports live trading ON, which this app must never do. Do not trade. "
                  : liveTrading === false && statusStale
                    ? `Last known from the status check${statusAt > 0 ? ` at ${new Date(statusAt).toLocaleTimeString()}` : ""}; the current state is unknown. Paper trading · no real orders. Manual tickets only. `
                    : liveTrading === false
                      ? "Paper trading · no real orders. Manual tickets only. "
                      : "The status check did not confirm this, so it is unknown — not assumed OFF. "}
              <Link href="/risk" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Risk controls</Link> ·{" "}
              <Link href="/evidence" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Evidence</Link>
            </p>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
