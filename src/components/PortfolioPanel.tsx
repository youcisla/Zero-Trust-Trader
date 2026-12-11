"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { api, type PortfolioResponse, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";

export function usePortfolio() {
  const account = useUi((s) => s.account);
  const { data: status } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });
  const connected = status?.connected ?? false;
  const portfolio = useQuery({
    queryKey: ["portfolio", account],
    queryFn: () => api<PortfolioResponse>(`/api/connect?action=portfolio&account=${account}`),
    enabled: connected,
    refetchInterval: 30_000,
  });
  return { ...portfolio, status, connected, account };
}

const money = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : v.toLocaleString(undefined, { style: "currency", currency: "USD" });

function Pnl({ v, pct }: { v: number | null; pct?: number | null }) {
  if (v === null) return <span>—</span>;
  const up = v >= 0;
  return (
    <span className={`tnum ${up ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
      {up ? <ArrowUpRight className="inline size-4" aria-label="gain" /> : <ArrowDownRight className="inline size-4" aria-label="loss" />}{" "}
      {up ? "↑" : "↓"} {money(v)}
      {pct !== null && pct !== undefined ? ` (${up ? "+" : ""}${pct.toFixed(1)}%)` : ""}
    </span>
  );
}

export function PortfolioPanel() {
  const { connected, account, data, isLoading, error, refetch } = usePortfolio();
  const s = data?.summary;

  return (
    <Card id="portfolio">
      <CardHeader>
        <CardTitle>Your eToro {account === "demo" ? "Demo" : "Real"} balance &amp; trades</CardTitle>
        <CardDescription>
          Read-only, straight from eToro. {s?.currencyNote ?? ""} Equity is an estimate:
          available cash + invested + unrealized P&amp;L.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!connected && (
          <p className="text-sm text-muted-foreground">
            Not connected — <a href="/login" className="underline">sign in with eToro</a> and you
            will land back here with your balance and open trades. Nothing is invented while you
            are not connected.
          </p>
        )}
        {connected && isLoading && <p className="text-sm text-muted-foreground">Loading your eToro portfolio…</p>}
        {connected && error && (
          <div className="text-sm">
            <p className="text-destructive">Could not load your portfolio: {String(error)}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => refetch()}>Try again</Button>
          </div>
        )}
        {connected && s && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Total value (equity est.)</div>
                <div className="tnum text-3xl font-bold">{money(s.equityEstimate)}</div>
              </div>
              <div>
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Available cash</div>
                <div className="tnum text-2xl font-bold">{money(s.cash)}</div>
              </div>
              <div>
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Invested</div>
                <div className="tnum text-2xl font-bold">{money(s.invested)}</div>
              </div>
              <div>
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Unrealized P&amp;L</div>
                <div className="text-2xl font-bold"><Pnl v={s.unrealizedPnl} /></div>
                <p className="text-xs text-muted-foreground">{s.pendingOrders} pending order(s)</p>
              </div>
            </div>

            {s.allocation.length > 0 && (
              <div aria-label="Allocation">
                <div className="mb-1 flex h-4 w-full overflow-hidden rounded" role="img"
                  aria-label={s.allocation.map((a) => `${a.label} ${a.pct.toFixed(1)}%`).join(", ")}>
                  {s.allocation.map((a, i) => (
                    <div key={a.label} style={{ width: `${a.pct}%` }}
                      className={["bg-emerald-500", "bg-sky-500", "bg-amber-500", "bg-violet-500", "bg-slate-500"][i % 5]} />
                  ))}
                </div>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {s.allocation.map((a) => (
                    <li key={a.label} className="tnum">{a.label}: {money(a.value)} ({a.pct.toFixed(1)}%)</li>
                  ))}
                </ul>
              </div>
            )}

            {s.positions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No open positions in this {account} account right now. Your cash balance above is
                what eToro returned.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="py-2 pr-2">Instrument</th><th className="pr-2">Direction</th>
                      <th className="pr-2">Units</th><th className="pr-2">Open</th>
                      <th className="pr-2">Current</th><th className="pr-2">Invested</th><th>P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.positions.map((p) => (
                      <tr key={p.id} className="border-b last:border-0">
                        <td className="py-2 pr-2 font-medium">
                          {p.symbol ?? p.name ?? (p.instrumentId ? `#${p.instrumentId}` : "—")}
                          {p.name && p.symbol ? <span className="block text-xs font-normal text-muted-foreground">{p.name}</span> : null}
                          {p.mirror && <span className="block text-xs text-muted-foreground">copy / mirror</span>}
                        </td>
                        <td className="pr-2">{p.direction ?? "—"}</td>
                        <td className="tnum pr-2">{p.units ?? "—"}</td>
                        <td className="tnum pr-2">{p.openPrice ?? "—"}</td>
                        <td className="tnum pr-2">{p.currentPrice ?? "—"}</td>
                        <td className="tnum pr-2">{money(p.invested)}</td>
                        <td><Pnl v={p.pnl} pct={p.pnlPct} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(data.warnings?.length ?? 0) > 0 && (
              <p className="text-xs text-amber-600 dark:text-amber-400">{data.warnings!.join(" ")}</p>
            )}
            {data.fetched_at && <p className="text-xs text-muted-foreground">Fetched from eToro at {new Date(data.fetched_at).toLocaleTimeString()} · {data.source ?? ""}</p>}
            {s.closedTrades.length > 0 && (
              <div>
                <h3 className="mb-1 text-sm font-medium">Closed trades returned by eToro{s.realizedPnl !== null ? <> · realized P&amp;L <Pnl v={s.realizedPnl} /></> : null}</h3>
                <ul className="space-y-1 text-sm">
                  {s.closedTrades.slice(0, 20).map((t) => (
                    <li key={t.id} className="flex flex-wrap gap-2">
                      <span className="font-medium">{t.symbol ?? (t.instrumentId ? `#${t.instrumentId}` : "—")}</span>
                      <Pnl v={t.pnl} />
                      {t.closeDate && <span className="text-muted-foreground">{t.closeDate.slice(0, 10)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {s.pendingOrderRows.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Pending: {s.pendingOrderRows.map((o) => `${o.direction ?? "order"} ${o.amount ?? "—"} @ ${o.rate ?? "—"}`).join(" · ")}
              </p>
            )}
            {s.missing.length > 0 && (
              <p className="text-xs text-muted-foreground">
                eToro did not return: {s.missing.join(", ")} — shown as “—” above, not guessed.
              </p>
            )}
            <details>
              <summary className="cursor-pointer text-xs text-muted-foreground">Raw eToro response (for checking)</summary>
              <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-secondary p-3 text-xs tnum">
                {JSON.stringify(data.portfolio, null, 2)}
              </pre>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}
