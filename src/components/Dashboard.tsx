"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownRight,
  ArrowUpRight,
  Moon,
  Radio,
  Sun,
} from "lucide-react";
import { api, type ScanResponse, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Logo } from "./Logo";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { HeroChart } from "./HeroChart";
import { MomentumBars, StrategyChooser } from "./StrategyChooser";
import { AiPanel } from "./AiPanel";
import { PaperTicket } from "./PaperTicket";
import { NewsFeed } from "./NewsFeed";
import { ActivityFeed, RiskPanel } from "./RiskActivity";
import { SetupChecklist } from "./ConnectPanel";
import { UniverseBrowser } from "./UniverseBrowser";
import { LoginPortal } from "./LoginPortal";
import { PortfolioPanel, usePortfolio } from "./PortfolioPanel";
import { fmtPct } from "@/lib/utils";

function useLiveFeed() {
  const setLiveFeed = useUi((s) => s.setLiveFeed);
  useEffect(() => {
    const es = new EventSource("/api/stream");
    es.addEventListener("snapshot", (e) => {
      try {
        setLiveFeed(JSON.parse(e.data));
      } catch {
        /* ignore a malformed event */
      }
    });
    es.addEventListener("heartbeat", (e) => {
      try {
        setLiveFeed(JSON.parse(e.data));
      } catch {
        /* ignore */
      }
    });
    es.onerror = () => {
      // EventSource reconnects automatically; polling below is the fallback.
    };
    return () => es.close();
  }, [setLiveFeed]);
}

const CONNECT_ERRORS: Record<string, string> = {
  invalid_state: "The eToro sign-in link expired or did not match. Please connect again.",
  token_exchange_failed: "eToro did not return a token. Please connect again.",
  id_token_invalid: "eToro sign-in could not be verified. Please connect again.",
  etoro_denied: "You cancelled the eToro sign-in, so nothing was connected.",
  callback_failed: "Connecting to eToro failed. Please try again.",
};

export default function Dashboard() {
  useLiveFeed();
  const [connectMsg, setConnectMsg] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const { data: portfolioData, connected: portfolioConnected } = usePortfolio();
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("connected") === "1") setConnectMsg("Connected to eToro — your balance and trades are below.");
    else if (q.get("error")) setConnectMsg(CONNECT_ERRORS[q.get("error") ?? ""] ?? "Connecting to eToro failed. Please try again.");
    if (q.has("connected") || q.has("error")) {
      window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    }
  }, []);
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const liveFeed = useUi((s) => s.liveFeed);
  const ticker = useUi((s) => s.ticker);
  const setTicker = useUi((s) => s.setTicker);

  const { data: status } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });
  const { data: scan, isLoading: scanLoading, error: scanError } = useQuery({
    queryKey: ["scan"],
    queryFn: () => api<ScanResponse>("/api/scan"),
    refetchInterval: 60_000,
  });

  const top = scan?.top?.[0];
  const bottom = scan?.bottom?.[scan.bottom.length - 1];
  const updated = liveFeed?.ts ?? scan?.as_of;
  const universeTotal: number | undefined = scan?.universe_total;

  return (
    <div className="min-h-screen pb-20 md:pb-8">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:p-2 focus:bg-primary focus:text-primary-foreground">
        Skip to dashboard
      </a>
      <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <Logo />
          <div>
            <h1 className="text-lg font-bold leading-tight">Zero-Trust Trader</h1>
            <p className="text-xs text-muted-foreground">Demo / Paper only · Not financial advice · You can lose money</p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Badge variant="warn">DEMO · PAPER ONLY</Badge>
            <Badge variant={status?.connected ? "up" : "secondary"}>
              {status?.connected ? "Connected" : "Not connected"}
            </Badge>
            <Badge variant={status?.risk.killSwitch ? "down" : "secondary"}>
              Kill-switch: {status?.risk.killSwitch ? "ON" : "OFF"}
            </Badge>
            <Badge variant="outline" className="gap-1">
              <Radio className="size-3 text-emerald-500" />
              Live {updated ? `· ${new Date(updated).toLocaleTimeString()}` : ""}
            </Badge>
            {status?.connected ? (
              <Button size="sm" asChild><a href="#portfolio">My balance &amp; trades</a></Button>
            ) : (
              <>
                <Button size="sm" onClick={() => setLoginOpen(true)}>Sign in with eToro</Button>
                <Button size="sm" variant="outline" asChild><a href="/login">Login portal</a></Button>
              </>
            )}
            <Button
              size="icon"
              variant="outline"
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? <Sun /> : <Moon />}
            </Button>
          </div>
        </div>
      </header>

      {loginOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Sign in with eToro"
          onClick={() => setLoginOpen(false)}>
          <div className="w-full max-w-md rounded-2xl border bg-card p-6 shadow-lg" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex justify-end">
              <Button size="sm" variant="ghost" onClick={() => setLoginOpen(false)} aria-label="Close sign-in">Close ✕</Button>
            </div>
            <LoginPortal compact />
          </div>
        </div>
      )}

      <main id="main" className="mx-auto max-w-7xl space-y-4 px-4 py-4">
        {connectMsg && (
          <div role="status" className="rounded-lg border bg-card px-4 py-3 text-sm">
            {connectMsg}{" "}
            <button className="underline" onClick={() => setConnectMsg(null)}>Dismiss</button>
          </div>
        )}
        {/* Decision strip — what changed, why, what needs attention, what to do next. */}
        <Card>
          <CardContent className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What changed</div>
              <p className="text-sm">
                {scanLoading
                  ? `Scanning markets — ${universeTotal?.toLocaleString() ?? "883"} symbols catalogued…`
                  : scanError
                    ? `Scan unavailable: ${String(scanError)}`
                    : top
                      ? `${top.ticker} leads the scan at ${fmtPct(top.momentumPct ?? 0)} momentum; 12-month return ${fmtPct(top.ret12mPct ?? 0)}. Weakest: ${bottom?.ticker} ${fmtPct(bottom?.momentumPct ?? 0)}.`
                      : "No scan data yet."}
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Why it changed</div>
              <p className="text-sm">Momentum only — the trend that already happened. Not a reason, not a prediction.</p>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Needs attention</div>
              <p className="text-sm">
                {status?.connected
                  ? "eToro is connected. Check the kill-switch and your paper trades below."
                  : "eToro is not connected yet — use Sign in with eToro (top right) or the login portal."}
                {!status?.configured.deepseek || !status?.configured.jev_openrouter
                  ? " An AI key is missing, so AI decisions will say NO_TRADE until it is set."
                  : ""}
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What you can safely do next</div>
              <p className="text-sm">Ask the AI about one ticker, then record a paper trade. No real money moves.</p>
            </div>
          </CardContent>
        </Card>

        {/* Hero: portfolio value placeholder + chart */}
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Demo portfolio value</CardTitle>
            </CardHeader>
            <CardContent>
              {portfolioConnected && portfolioData?.summary ? (
                <div>
                  <div className="tnum text-4xl font-bold">
                    {portfolioData.summary.equityEstimate === null
                      ? "—"
                      : portfolioData.summary.equityEstimate.toLocaleString(undefined, { style: "currency", currency: "USD" })}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Cash {portfolioData.summary.cash === null ? "—" : `$${portfolioData.summary.cash.toFixed(2)}`} ·
                    {" "}{portfolioData.summary.positions.length} open position(s) ·{" "}
                    <a href="#portfolio" className="underline">see balance &amp; trades</a>
                  </p>
                </div>
              ) : portfolioConnected ? (
                <p className="text-sm">Connected — loading your balance and trades…</p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  —<br />
                  Sign in with eToro to see your portfolio here. Nothing is invented while you are not connected. <a href="/login" className="underline">Open the login portal</a>
                </p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div>
                  <div className="text-xs uppercase tracking-wide text-muted-foreground">Strongest market · 12m</div>
                  <div className="tnum text-lg font-bold">
                    {top ? `${top.ticker} ${fmtPct(top.momentumPct ?? 0)}` : "—"}
                    {top && ((top.momentumPct ?? 0) >= 0 ? <ArrowUpRight className="ml-1 inline size-4 text-emerald-500" /> : <ArrowDownRight className="ml-1 inline size-4 text-red-500" />)}
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-muted-foreground">AI readiness</div>
                  <div className="text-lg font-bold">
                    {status?.configured.deepseek && status?.configured.jev_openrouter
                      ? "Ready — both AIs"
                      : status?.configured.deepseek || status?.configured.jev_openrouter
                        ? "Partial — one AI ready"
                        : "Not configured"}
                  </div>
                </div>
              </div>
              <label className="mt-4 block text-xs font-medium uppercase tracking-wide text-muted-foreground" htmlFor="hero-ticker">
                Chart ticker
              </label>
              <input
                id="hero-ticker"
                value={ticker}
                onChange={(e) => setTicker(e.target.value.toUpperCase())}
                className="mt-1 h-9 w-32 rounded-md border border-input bg-transparent px-3 text-sm tnum focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </CardContent>
          </Card>
          <div className="lg:col-span-2">
            <HeroChart />
          </div>
        </div>

        <PortfolioPanel />

        {/* KPI cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader><CardTitle className="text-sm text-muted-foreground">Scanned markets</CardTitle></CardHeader>
            <CardContent><div className="tnum text-2xl font-bold">{scan ? `${scan.n} / ${universeTotal?.toLocaleString() ?? "—"}` : "—"}</div><p className="text-xs text-muted-foreground">scanned in this batch (batched + cached) of the full catalogue · paper-only</p></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm text-muted-foreground">DeepSeek (Free)</CardTitle></CardHeader>
            <CardContent><div className="text-2xl font-bold">{status?.configured.deepseek ? "Ready" : "Not set"}</div><p className="text-xs text-muted-foreground">scout / skeptic / chief / jury</p></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm text-muted-foreground">Jev (Premium)</CardTitle></CardHeader>
            <CardContent><div className="text-2xl font-bold">{status?.configured.jev_openrouter ? "Ready" : "Not set"}</div><p className="text-xs text-muted-foreground">probability vote, via OpenRouter</p></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm text-muted-foreground">Live trading</CardTitle></CardHeader>
            <CardContent><div className="text-2xl font-bold">OFF</div><p className="text-xs text-muted-foreground">Demo / paper only. Manual tickets only.</p></CardContent>
          </Card>
        </div>

        <UniverseBrowser />

        <div className="grid gap-4 lg:grid-cols-2">
          {scan?.rows ? <MomentumBars rows={scan.rows} /> : <Card><CardContent className="p-5 text-sm text-muted-foreground">Loading momentum…</CardContent></Card>}
          <StrategyChooser />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <AiPanel />
          <PaperTicket />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <NewsFeed />
          <RiskPanel />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <ActivityFeed />
          <SetupChecklist status={status} />
        </div>

        <p className="text-center text-xs text-muted-foreground">
          Not financial advice. Past momentum is not a prediction. You can lose money. No profit is promised anywhere in this app.
          Research note: Wang et al. arXiv 2611.19530 — 0 of 91 LLM trading-agent runs had significant 4-factor alpha.
        </p>
      </main>

      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t bg-background/95 backdrop-blur md:hidden" aria-label="Dashboard sections">
        <div className="flex justify-around py-2 text-xs">
          <a href="#strategies" className="px-2 py-1">Strategies</a>
          <a href="#ai" className="px-2 py-1">AI</a>
          <a href="#trade" className="px-2 py-1">Trade</a>
          <a href="#news" className="px-2 py-1">News</a>
          <a href="/login" className="px-2 py-1">Sign in</a>
          <a href="#universe" className="px-2 py-1">Markets</a>
        </div>
      </nav>
    </div>
  );
}
