"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Lock, LogOut, ShieldCheck, TriangleAlert } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { useUi, type Account } from "@/lib/store";
import { Logo } from "./Logo";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export function useEtoroConnect() {
  const qc = useQueryClient();
  const { data: status } = useQuery({
    queryKey: ["status"], queryFn: () => api<StatusResponse>("/api/status"), refetchInterval: 30_000,
  });
  const connect = useMutation({
    mutationFn: async () => {
      const r = await api<{ redirect_to?: string }>("/api/connect?action=start");
      if (r.redirect_to) window.location.href = r.redirect_to;
      else throw new Error("Could not start eToro sign-in");
    },
  });
  const disconnect = useMutation({
    mutationFn: () => api("/api/connect?action=disconnect"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["status"] });
      qc.invalidateQueries({ queryKey: ["portfolio"] });
      qc.invalidateQueries({ queryKey: ["etoro-health"] });
    },
  });
  return { status, connect, disconnect, connected: status?.connected ?? false };
}

/** Professional sign-in portal. Used on /login and in the header modal.
 *  Login is a portal, not a dashboard section. */
export function LoginPortal({ compact = false }: { compact?: boolean }) {
  const account = useUi((s) => s.account);
  const setAccount = useUi((s) => s.setAccount);
  const { status, connect, disconnect, connected } = useEtoroConnect();
  const needsSetup = status ? !status.configured.etoro_client || !status.configured.app_secret : false;

  return (
    <div className={compact ? "space-y-4" : "mx-auto w-full max-w-md space-y-5 rounded-2xl border bg-card p-6 shadow-lg sm:p-8"}>
      <div className="space-y-2 text-center">
        <div className="flex justify-center"><Logo /></div>
        <h1 className="text-2xl font-bold">Sign in to Zero-Trust Trader</h1>
        <p className="text-sm text-muted-foreground">
          Connect your eToro account to see your balance, positions and trades here.
          Demo / paper only in this app — no real orders are ever placed.
        </p>
        <Badge variant="warn">DEMO · PAPER ONLY</Badge>{" "}
        <Badge variant={connected ? "up" : "secondary"}>{connected ? "Connected to eToro" : "Not connected"}</Badge>
      </div>

      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Which eToro account do you want to view?</div>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="eToro account type">
          {(["demo", "real"] as Account[]).map((a) => (
            <Button key={a} variant={account === a ? "default" : "outline"} onClick={() => setAccount(a)} className="h-12">
              {a === "demo" ? "Demo account" : "Real account"}
            </Button>
          ))}
        </div>
        {account === "real" ? (
          <p className="mt-2 flex items-start gap-2 text-sm text-amber-600 dark:text-amber-400">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            Real is <strong>read-only</strong> here too. This app cannot place, modify or close a Real
            order — a Real trade is always a manual ticket you place in eToro itself.
          </p>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">Demo is virtual money on eToro. Recommended while you learn the dashboard.</p>
        )}
      </div>

      {connected ? (
        <div className="space-y-2">
          <Button className="h-12 w-full text-base" asChild><Link href="/#portfolio">Go to my dashboard — balance &amp; trades</Link></Button>
          <Button variant="outline" className="w-full" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
            <LogOut /> Disconnect &amp; revoke token at eToro
          </Button>
        </div>
      ) : (
        <Button className="h-12 w-full text-base" disabled={connect.isPending || needsSetup} onClick={() => connect.mutate()}>
          <Lock /> {connect.isPending ? "Redirecting to eToro…" : `Sign in with eToro (${account === "demo" ? "Demo" : "Real"}, read-only)`}
        </Button>
      )}
      {connect.isError && <p className="text-sm text-destructive">Sign-in failed: {String(connect.error)}</p>}
      {needsSetup && (
        <p className="rounded-lg border border-amber-500/40 p-3 text-sm">
          Setup incomplete: the eToro app keys / app secret are not configured in Vercel yet, so
          sign-in cannot start. Add ETORO_CLIENT_ID, ETORO_CLIENT_SECRET, ETORO_REDIRECT_URI and
          APP_SECRET in Vercel → Settings → Environment Variables, then redeploy.
        </p>
      )}

      <div className="space-y-2 rounded-lg bg-secondary/60 p-4 text-sm">
        <div className="flex items-center gap-2 font-medium"><ShieldCheck className="size-4" /> What you are approving</div>
        <ul className="space-y-1.5 text-muted-foreground">
          {[
            "You sign in on eToro's own page — we never see or store your password.",
            "Permission requested: openid sign-in; portfolio reads are Demo first, Real read-only. No trading, withdrawal or account-creation permission is used by this app.",
            "The access token lives only in an encrypted, httpOnly cookie in your browser (1 hour). No token in a database, log or repo.",
            "Disconnect revokes the token at eToro and deletes the cookie. You can also revoke the app in eToro at any time.",
            "You granted this eToro app almost all scopes when creating it — we recommend narrowing them in the eToro Builders Portal to Demo read only. This app never uses write/trading scopes.",
          ].map((t) => (
            <li key={t} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-emerald-500" /><span>{t}</span></li>
          ))}
        </ul>
      </div>

      <p className="text-center text-xs text-muted-foreground">
        No eToro account yet? Open one at{" "}
        <a className="underline" href="https://www.etoro.com/" target="_blank" rel="noreferrer">etoro.com</a>{" "}
        — this app cannot create eToro accounts. You can also{" "}
        <Link className="underline" href="/">explore the dashboard without signing in</Link> (paper mode).
        <br />Not financial advice. You can lose money.
      </p>
    </div>
  );
}
