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
  const { data: portfolioData, connected: portfolioConnected, error: portfolioError, refetch: refetchPortfolio } = usePortfolio();
  const setAccount = useUi((s) => s.setAccount);
  const account = useUi((s) => s.account);
  const ticker = useUi((s) => s.ticker);

  const { data: status, error: statusError } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
  });
  const {
    data: scan,
    isLoading: scanLoading,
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
  const heroAccount =
    portfolioData?.account === "real" || portfolioData?.account === "demo"
      ? portfolioData.account
      : account;
  const decideHref = `/decide/${encodeURIComponent(ticker)}`;

  const aiReadiness = !status
    ? "Checking…"
    : status.configured.deepseek && status.configured.jev_openrouter
      ? "Ready — both AIs"
      : status.configured.deepseek || status.configured.jev_openrouter
        ? "Partial — one AI ready"
        : "Not configured";
  const aiKpi = (ready: boolean | undefined) => (!status ? "Checking…" : ready ? "Ready" : "Not set");

  // Exceptions first: anything that needs attention outranks market movers.
  const exceptions: string[] = [];
  if (status?.risk.killSwitch) {
    exceptions.push(
      `Emergency stop (kill-switch) is ON${status.risk.killSwitchReason ? `: ${status.risk.killSwitchReason}` : ""}. No new paper trades until it is turned off on the Risk page.`,
    );
  }
  if (status && !status.connected) {
    exceptions.push("eToro is not connected yet. Sign in to see your Real balance and trades, read-only. Demo is optional, and paper exploration works without signing in.");
  }
  if (status && (!status.configured.deepseek || !status.configured.jev_openrouter)) {
    exceptions.push("An AI checker is not configured, so AI decisions will say NO_TRADE (no trade suggested) until it is set up. That is the fail-closed rule working as intended.");
  }
  if (statusError) {
    exceptions.push("Status could not be loaded. Connection and AI state are unknown right now. The app does not guess them.");
  }
  if (scanError) {
    exceptions.push("The market scan could not be loaded. Nothing below invents prices while it is unavailable.");
  }

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
        <p className="text-sm text-muted-foreground">
          What changed, what needs attention, and what you can safely do next.
        </p>
      </div>

      {status && !status.connected && <BeforeAuthPanel universeTotal={universeTotal} />}
      {/* Decision strip hero + Universe Orb slot, side by side on desktop. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="grid gap-3 p-5 sm:grid-cols-2">
            <div>
              <div className="text-xs font-semibold text-muted-foreground">What changed</div>
              {scanLoading ? (
                <div aria-busy="true" className="space-y-2 pt-1">
                  <span className="sr-only">Scanning markets…</span>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-3/4" />
                </div>
              ) : (
                <p className="text-sm">
                  {scanError
                    ? `Scan unavailable: ${friendlyError(scanError, "the market scan could not be loaded.")}`
                    : top
                      ? `${top.ticker} leads the scan at ${top.momentumPct == null ? "—" : fmtPct(top.momentumPct)} rising-trend strength (momentum); 12-month return ${top.ret12mPct == null ? "—" : fmtPct(top.ret12mPct)}.${bottom ? ` Weakest: ${bottom.ticker} ${bottom.momentumPct == null ? "—" : fmtPct(bottom.momentumPct)}.` : ""}`
                      : "No scan data yet."}
                </p>
              )}
            </div>
            <div>
              <div className="text-xs font-semibold text-muted-foreground">What this does not prove</div>
              <p className="text-sm">
                Rising-trend strength (momentum) only — the trend that already happened. Not a reason,
                not a prediction. A strong past trend does not mean it will keep going up.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-muted-foreground">Needs attention</div>
              {exceptions.length > 0 ? (
                <ul className="list-disc space-y-1 pl-4 text-sm">
                  {exceptions.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm">
                  {!status
                    ? "Checking connection and AI status…"
                    : "Nothing urgent. eToro is connected and both AI checkers are ready."}
                </p>
              )}
            </div>
            <div>
              <div className="text-xs font-semibold text-muted-foreground">
                What you can safely do next
              </div>
              <p className="text-sm">
                Ask the AI about one symbol, read every safety check, then record a paper trade if you
                still want to. No real money moves.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {status?.connected ? (
                  <Button size="sm" className="min-h-11" asChild>
                    <Link href={decideHref}>Ask the AI about {ticker}</Link>
                  </Button>
                ) : (
                  <Button size="sm" className="min-h-11" asChild>
                    <Link href="/login?returnTo=%2F">Sign in with eToro</Link>
                  </Button>
                )}
                <Button size="sm" variant="outline" className="min-h-11" asChild>
                  <Link href="/markets">Browse all markets</Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
        <UniverseOrb
          counts={scan?.counts}
          universeTotal={universeTotal}
          scanned={scan?.scanned}
          available={available}
        />
      </div>

      {scanError && (
        <ErrorBanner
          message={`Market scan unavailable: ${friendlyError(scanError, "the market scan could not be loaded. It retries automatically.")}${scan ? ` Figures below are from the last scan at ${new Date(scan.as_of).toLocaleTimeString()} and may be stale.` : ""}`}
          onRetry={() => refetchScan()}
        />
      )}

      {/* Hero: portfolio value summary + chart. Full portfolio lives on /portfolio. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>{heroAccount === "real" ? "Real account · read-only" : "Demo account · optional"}</CardTitle>
              {portfolioConnected && <AccountToggle />}
            </div>
          </CardHeader>
          <CardContent>
            {portfolioConnected && portfolioData?.summary ? (
              <div>
                {portfolioError ? (
                  <p className="mb-2 text-sm text-amber-600 dark:text-amber-300" role="alert">
                    Could not refresh — showing your last snapshot
                    {portfolioData.fetched_at ? ` from ${new Date(portfolioData.fetched_at).toLocaleTimeString()}` : ""}.
                    It may be out of date, not current.
                  </p>
                ) : portfolioData.fetched_at ? (
                  <p className="mb-2 text-xs text-muted-foreground">Fetched from eToro at {new Date(portfolioData.fetched_at).toLocaleTimeString()} · polling, may be delayed.</p>
                ) : null}
                <div className="tnum text-3xl font-semibold tracking-tight">
                  {portfolioData.summary.equityEstimate === null
                    ? "—"
                    : portfolioData.summary.currency
                      ? portfolioData.summary.equityEstimate.toLocaleString(undefined, {
                          style: "currency",
                          currency: portfolioData.summary.currency,
                        })
                      : `${portfolioData.summary.equityEstimate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (currency not returned by eToro)`}
                </div>
                <p className="tnum mt-1 text-sm text-muted-foreground">
                  Total value (equity estimate). Money not invested (cash){" "}
                  {portfolioData.summary.cash === null ? "—" : portfolioData.summary.cash.toFixed(2)} ·{" "}
                  {portfolioData.summary.positions.length} thing(s) you own (open positions) ·{" "}
                  <Link href="/portfolio" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    see balance &amp; trades
                  </Link>
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {heroAccount === "real"
                    ? "Your Real account, read-only. This app cannot place orders."
                    : "Optional Demo account, virtual money. Your Real account is the default view."}
                </p>
              </div>
            ) : portfolioConnected && portfolioError ? (
              <div className="space-y-2 text-sm">
                <p className="text-destructive" role="alert">
                  Your {heroAccount === "real" ? "Real" : "Demo"} account could not be read:{" "}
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
                        onClick={() => setAccount(heroAccount === "real" ? "demo" : "real")}
                      >
                        View {heroAccount === "real" ? "Demo · optional" : "Real account"} instead
                      </Button>
                    )}
                </div>
              </div>
            ) : portfolioConnected ? (
              <div aria-busy="true" className="space-y-2">
                <span className="sr-only">
                  Connected — loading your {heroAccount === "real" ? "Real" : "Demo"} balance and trades…
                </span>
                <Skeleton className="h-10 w-40" />
                <Skeleton className="h-4 w-full" />
              </div>
            ) : portfolioConnected === undefined ? (
              <div aria-busy="true" className="space-y-2">
                <span className="sr-only">Checking whether eToro is connected…</span>
                <Skeleton className="h-10 w-40" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            ) : (
              <EmptyState
                title="Not connected — no balance to show"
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
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <div className="text-xs text-muted-foreground">
                  Strongest rising trend
                </div>
                <div className="tnum text-lg font-bold">
                  {top ? (
                    <Link href={`/decide/${encodeURIComponent(top.ticker)}`} className="rounded underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {top.ticker} {top.momentumPct == null ? "—" : fmtPct(top.momentumPct)}
                    </Link>
                  ) : scanLoading ? (
                    "Scanning…"
                  ) : (
                    "—"
                  )}
                  {top && top.momentumPct != null &&
                    (top.momentumPct >= 0 ? (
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
                <div className="text-xs text-muted-foreground">AI readiness</div>
                <div className="text-lg font-bold">{aiReadiness}</div>
                <div className="text-xs text-muted-foreground">AI checkers vote only; safety checks decide.</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <div className="lg:col-span-2">
          <HeroChart />
          <p className="mt-2 text-sm">
            <Link href={decideHref} className="rounded underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Open the {ticker} decision page — safety checks, AI votes and paper ticket →
            </Link>
          </p>
        </div>
      </div>

      {/* KPIs demoted to one compact status strip — exceptions live above. */}
      <Card>
        <CardContent className="grid gap-3 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="text-xs text-muted-foreground">Markets priced in latest scan</div>
            <div className="tnum text-lg font-bold">
              {scan ? `${available ?? scan.n} / ${universeTotal?.toLocaleString() ?? "—"}` : "Checking…"}
            </div>
            <p className="text-xs text-muted-foreground">
              of the full catalogue — coverage, not live prices for every symbol.
              {scan ? <> Scan as of <time dateTime={scan.as_of} className="tnum">{new Date(scan.as_of).toLocaleString()}</time>; polling every 30s, may be delayed.</> : ""}{" "}
              <Link href="/markets" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Browse all markets</Link>
            </p>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">AI vote 1 — DeepSeek</div>
            <div className="text-lg font-bold">{aiKpi(status?.configured.deepseek)}</div>
            <p className="text-xs text-muted-foreground">scout / skeptic / chief / jury votes</p>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">AI vote 2 — Jev</div>
            <div className="text-lg font-bold">{aiKpi(status?.configured.jev_openrouter)}</div>
            <p className="text-xs text-muted-foreground">probability forecast vote, via OpenRouter</p>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Live trading</div>
            <div className="text-lg font-bold">OFF</div>
            <p className="text-xs text-muted-foreground">
              Manual tickets only.{" "}
              <Link href="/risk" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Risk controls</Link> ·{" "}
              <Link href="/evidence" className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Evidence</Link>
            </p>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
