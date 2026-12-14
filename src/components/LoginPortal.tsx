"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Lock, LogOut, ShieldCheck, TriangleAlert } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { useUi, type Account } from "@/lib/store";
import { Logo } from "./Logo";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { friendlyError } from "./format";
import { CanCannot, JourneySteps } from "./AuthJourney";
import { validateReturnTo } from "@/lib/auth-journey";

export function useEtoroConnect(returnTo = "/portfolio") {
  const qc = useQueryClient();
  const account = useUi((s) => s.account);
  const { data: status } = useQuery({
    queryKey: ["status"], queryFn: () => api<StatusResponse>("/api/status"), refetchInterval: 30_000,
  });
  const connect = useMutation({
    mutationFn: async () => {
      // Pass the chosen account so the server knows which portfolio to read
      // after the OAuth redirect; the choice also persists in localStorage.
      const r = await api<{ redirect_to?: string }>(`/api/connect?action=start&account=${account}&returnTo=${encodeURIComponent(validateReturnTo(returnTo))}`);
      if (r.redirect_to) window.location.href = r.redirect_to;
      else throw new Error("Could not start eToro sign-in. Please try again.");
    },
  });
  const disconnect = useMutation({
    // State-changing: POST, never a GET.
    mutationFn: () => api("/api/connect?action=disconnect", { method: "POST" }),
    onSuccess: () => {
      useUi.getState().resetAccountToDefault();
      qc.invalidateQueries({ queryKey: ["status"] });
      qc.invalidateQueries({ queryKey: ["portfolio"] });
      qc.invalidateQueries({ queryKey: ["etoro-health"] });
    },
  });
  // Tri-state: undefined while checking — never claim "not connected" early.
  return { status, connect, disconnect, connected: status ? status.connected : undefined };
}

/** Professional sign-in portal — the single sign-in door, at /login.
 *  Login is a portal, not a dashboard section or modal. */
export function LoginPortal() {
  const account = useUi((s) => s.account);
  const setAccount = useUi((s) => s.setAccount);
  const hydrateAccount = useUi((s) => s.hydrateAccount);
  const [returnTo, setReturnTo] = useState("/portfolio");
  useEffect(() => {
    hydrateAccount();
    const q = new URLSearchParams(window.location.search);
    const wanted = q.get("account");
    if (wanted === "real" || wanted === "demo") setAccount(wanted);
    setReturnTo(validateReturnTo(q.get("returnTo")));
  }, [hydrateAccount, setAccount]);
  const { status, connect, disconnect, connected } = useEtoroConnect(returnTo);
  const needsSetup: boolean | undefined = status
    ? !status.configured.etoro_client || !status.configured.app_secret
    : undefined;

  return (
    <div className="mx-auto w-full w-full space-y-5 rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="space-y-2 text-center">
        <div className="flex justify-center"><Logo /></div>
        <h2 className="text-2xl font-semibold tracking-tight">Sign in to Zero-Trust Trader</h2>
        <p className="text-sm text-muted-foreground">
          Connect eToro to see your Real balance, positions and trades here, read-only.
          Demo is optional. Paper trading in this app — no real orders are placed.
        </p>
        <Badge variant="warn">{account === "real" ? "Real account · read-only" : "Demo account · optional"}</Badge>
        <Badge variant="secondary">Paper trading · no real orders</Badge>{" "}
        <Badge variant={connected ? "up" : "secondary"}>{connected === undefined ? "Checking…" : connected ? "Connected to eToro" : "Not connected"}</Badge>
      </div>

      <JourneySteps current={connected ? 2 : 0} />
      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Step 1 — which eToro account do you want to view?</div>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="eToro account type">
          {(["real", "demo"] as Account[]).map((a) => (
            <Button key={a} aria-pressed={account === a} variant={account === a ? "default" : "outline"} onClick={() => setAccount(a)} className="h-12">
              {a === "real" ? "Real account" : "Demo · optional"}
            </Button>
          ))}
        </div>
        {account === "real" ? (
          <p className="mt-2 flex items-start gap-2 text-sm text-warn">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            Your Real account is <strong>read-only</strong> here. This app cannot place, modify or close
            an order — a Real trade is always a manual ticket you place in eToro itself.
          </p>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">Demo is optional virtual money on eToro, if you would rather practise first. Your Real account stays the default.</p>
        )}
      </div>

      {connected ? (
        <div className="space-y-2">
          <Button className="h-12 w-full text-base" asChild><Link href={returnTo}>Continue — balance &amp; trades</Link></Button>
          <Button variant="outline" className="w-full" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
            <LogOut /> Disconnect &amp; revoke token at eToro
          </Button>
        </div>
      ) : (
        <Button className="h-12 w-full text-base" disabled={connect.isPending || needsSetup !== false} onClick={() => connect.mutate()}>
          <Lock /> {connect.isPending ? "Redirecting to eToro…" : needsSetup === undefined ? "Checking…" : `Sign in with eToro (${account === "real" ? "Real" : "Demo"}, read-only)`}
        </Button>
      )}
      {connect.isError && <p className="text-sm text-destructive" role="alert">Sign-in failed: {friendlyError(connect.error, "eToro sign-in could not be started. Please try again.")}</p>}
      {disconnect.isError && <p className="text-sm text-destructive" role="alert">Disconnect failed: {friendlyError(disconnect.error, "disconnecting did not complete. Please try again.")}</p>}
      {needsSetup && (
        <p className="rounded-lg border border-warn/40 p-3 text-sm">
          Setup incomplete: eToro sign-in is not configured on this deployment yet, so it cannot
          start. The site owner needs to finish the eToro app setup first. You can still explore
          the dashboard in paper mode.
        </p>
      )}

      <CanCannot />
      <div className="space-y-2 rounded-lg bg-secondary/60 p-4 text-sm">
        <div className="flex items-center gap-2 font-medium"><ShieldCheck className="size-4" /> What you are approving</div>
        <ul className="space-y-1.5 text-muted-foreground">
          {[
            "You sign in on eToro's own page — we never see or store your password.",
            "Permission requested: openid sign-in; your Real portfolio is read by default, Demo only if you choose it. No trading, withdrawal or account-creation permission is used by this app.",
            "The access token lives only in an encrypted, httpOnly cookie in your browser (1 hour). No token in a database, log or repo.",
            "Session lasts about 1 hour. When it expires, reconnecting returns you to the page you were on; your positions do not change.",
            "Disconnect revokes the token at eToro and deletes the cookie. You can also revoke the app in eToro at any time.",
            "If you created the eToro app behind this deployment, narrow its scopes in the eToro Builders Portal to real:read + demo:read (verify whether money.balance:read is also required for balances before removing it). Remove write, trading and withdrawal scopes — this app never uses them.",
          ].map((t) => (
            <li key={t} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-up" /><span>{t}</span></li>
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
