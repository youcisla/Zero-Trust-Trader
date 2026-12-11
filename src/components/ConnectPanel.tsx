"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Link2, LogOut, TriangleAlert } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { useUi, type Account } from "@/lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export function ConnectPanel() {
  const qc = useQueryClient();
  const account = useUi((s) => s.account);
  const setAccount = useUi((s) => s.setAccount);
  const [portfolio, setPortfolio] = useState<unknown>(null);
  const [portfolioNote, setPortfolioNote] = useState<string | null>(null);

  const { data: status } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });

  const connect = useMutation({
    mutationFn: async () => {
      const r = (await api<{ redirect_to?: string; error?: string; message?: string }>("/api/connect?action=start")) as {
        redirect_to?: string;
        error?: string;
        message?: string;
      };
      if (r.redirect_to) window.location.href = r.redirect_to;
      else throw new Error(r.message ?? r.error ?? "Could not start connect");
    },
  });
  const disconnect = useMutation({
    mutationFn: () => api("/api/connect?action=disconnect"),
    onSuccess: () => {
      setPortfolio(null);
      qc.invalidateQueries({ queryKey: ["status"] });
    },
  });
  const showPortfolio = useMutation({
    mutationFn: () => api<{ portfolio: unknown; note?: string; account: string }>(`/api/connect?action=portfolio&account=${account}`),
    onSuccess: (d) => {
      setPortfolio(d.portfolio);
      setPortfolioNote(d.note ?? null);
    },
    onError: (e) => setPortfolioNote(String(e)),
  });

  const connected = status?.connected ?? false;

  return (
    <Card id="connect">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Link2 className="size-5" /> eToro account — Demo or Real, read-only
        </CardTitle>
        <CardDescription>
          You log in on eToro&apos;s own page. We never see your password. The token lives only in an
          encrypted cookie in your browser. We only read your portfolio — no trading, no withdrawals.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={connected ? "up" : "secondary"}>
            {connected ? "Connected" : "Not connected"}
          </Badge>
          <div className="flex rounded-md border" role="group" aria-label="eToro account type">
            {(["demo", "real"] as Account[]).map((a) => (
              <Button
                key={a}
                size="sm"
                variant={account === a ? "default" : "ghost"}
                onClick={() => setAccount(a)}
                className="rounded-none first:rounded-l-md last:rounded-r-md"
              >
                {a === "demo" ? "Demo" : "Real"}
              </Button>
            ))}
          </div>
          {account === "real" && (
            <span className="flex items-center gap-1 text-sm text-amber-600 dark:text-amber-400">
              <TriangleAlert className="size-4" />
              Real is read-only here too. A Real trade is always a manual ticket you place in eToro itself.
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {!connected ? (
            <Button disabled={connect.isPending} onClick={() => connect.mutate()}>
              Connect eToro ({account === "demo" ? "Demo" : "Real"}, read-only)
            </Button>
          ) : (
            <>
              <Button variant="secondary" disabled={showPortfolio.isPending} onClick={() => showPortfolio.mutate()}>
                Show {account} portfolio
              </Button>
              <Button variant="outline" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
                <LogOut /> Disconnect
              </Button>
            </>
          )}
        </div>
        {connect.isError && <p className="text-sm text-destructive">Connect failed: {String(connect.error)}</p>}
        {portfolioNote && <p className="text-sm text-muted-foreground">{portfolioNote}</p>}
        {portfolio != null && (
          <pre className="max-h-64 overflow-auto rounded-lg bg-secondary p-3 text-xs tnum">
            {JSON.stringify(portfolio, null, 2)}
          </pre>
        )}
        {!connected && (
          <p className="text-xs text-muted-foreground">
            To open a new Demo or Real account, use eToro itself — this app cannot create eToro accounts.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function SetupChecklist({ status }: { status: StatusResponse | undefined }) {
  const items: { label: string; ok: boolean; hint: string }[] = [
    { label: "eToro app (client id + secret)", ok: status?.configured.etoro_client ?? false, hint: "Register at api-portal.etoro.com, add ETORO_CLIENT_ID / ETORO_CLIENT_SECRET in Vercel." },
    { label: "App secret (cookie encryption)", ok: status?.configured.app_secret ?? false, hint: "APP_SECRET, 32+ random characters, in Vercel." },
    { label: "DeepSeek — main AI (Free)", ok: status?.configured.deepseek ?? false, hint: "DEEPSEEK_API_KEY in Vercel. Missing = DeepSeek not_run = NO_TRADE." },
    { label: "Jev — Premium probability (OpenRouter)", ok: status?.configured.jev_openrouter ?? false, hint: "OPENROUTER_API_KEY in Vercel. Missing = Jev not_run = NO_TRADE." },
    { label: "eToro connected", ok: status?.connected ?? false, hint: "Use the Connect panel above." },
  ];
  return (
    <Card id="setup">
      <CardHeader>
        <CardTitle>Setup checklist</CardTitle>
        <CardDescription>What is configured, and what is still missing. Secret values are never shown.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {items.map((it) => (
          <div key={it.label} className="flex items-start gap-2">
            {it.ok ? (
              <Check className="mt-0.5 size-4 shrink-0 text-emerald-500" />
            ) : (
              <span className="mt-0.5 size-4 shrink-0 rounded-full border-2 border-muted-foreground/40" aria-label="not configured" />
            )}
            <span>
              <strong>{it.label}</strong> — {it.ok ? "Ready" : it.hint}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
