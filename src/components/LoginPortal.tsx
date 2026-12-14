"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Lock, LogOut, ShieldCheck, TriangleAlert } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { useUi, type Account } from "@/lib/store";
import { Logo } from "./Logo";
import { Badge } from "./ui/badge";
import { ErrorBanner } from "./ui/states";
import { Button } from "./ui/button";
import { friendlyError } from "./format";
import { AuthReceiptPanel, CanCannot, JourneySteps } from "./AuthJourney";
import {
  OPERATOR_SCOPE_WARNING,
  SIGN_IN_ATTEMPT_KEY,
  authReceipt,
  showOperatorScopeWarning,
  signInDidNotFinish,
  validateReturnTo,
} from "@/lib/auth-journey";

export function useEtoroConnect(returnTo = "/portfolio") {
  const qc = useQueryClient();
  const { data: status } = useQuery({
    queryKey: ["status"], queryFn: () => api<StatusResponse>("/api/status"), refetchInterval: 30_000,
  });
  const connect = useMutation({
    mutationFn: async () => {
      // Pass the chosen account so the server knows which portfolio to read
      // after the OAuth redirect; the choice also persists in localStorage.
      // Read the store fresh: reconnect-after-align sets the account in the
      // same tick, and a render-captured value would reconnect the wrong one.
      const account = useUi.getState().account;
      const r = await api<{ redirect_to?: string }>(`/api/connect?action=start&account=${account}&returnTo=${encodeURIComponent(validateReturnTo(returnTo))}`);
      if (r.redirect_to) {
        // Remember the attempt. If eToro refuses sign-in without
        // calling back, /login can still say so and offer a retry
        // instead of looking like nothing happened.
        try { window.sessionStorage.setItem(SIGN_IN_ATTEMPT_KEY, String(Date.now())); } catch { /* storage unavailable */ }
        window.location.href = r.redirect_to;
      }
      else throw new Error("Could not start eToro sign-in. Please try again.");
    },
  });
  const disconnect = useMutation({
    // State-changing: POST, never a GET.
    mutationFn: () => api("/api/connect?action=disconnect", { method: "POST" }),
    onSuccess: () => {
      try { window.localStorage.removeItem("ztt-journey-v1"); } catch { /* storage unavailable */ }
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
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const needsSetup: boolean | undefined = status
    ? !status.configured.etoro_client || !status.configured.app_secret
    : undefined;
  // One receipt derivation for badge, panel and primary action (UX-12):
  // connected account is authoritative, expiry is a state with recovery,
  // and a toggle/session mismatch is shown rather than silently reset.
  const receipt = authReceipt({
    connected,
    connectionAccount: status?.connection_account ?? status?.account ?? null,
    selectedAccount: account,
    sessionExpiresAt: status?.session_expires_at ?? null,
    needsSetup,
    returnTo,
  });
  const effectiveConnected =
    receipt.state === "connected-real" ||
    receipt.state === "connected-demo" ||
    receipt.state === "expiring-soon";
  const reconnect = () => {
    if (receipt.account) setAccount(receipt.account);
    connect.mutate();
  };
  const [unfinished, setUnfinished] = useState(false);
  useEffect(() => {
    const check = () => {
      let startedAt: number | null = null;
      try {
        const raw = window.sessionStorage.getItem(SIGN_IN_ATTEMPT_KEY);
        startedAt = raw ? Number(raw) : null;
        if (connected === true || new URLSearchParams(window.location.search).has("error")) {
          window.sessionStorage.removeItem(SIGN_IN_ATTEMPT_KEY);
          setUnfinished(false);
          return;
        }
      } catch { /* storage unavailable */ }
      setUnfinished(signInDidNotFinish({ startedAtMs: startedAt, nowMs: Date.now(), connected }));
    };
    check();
    // Back-button returns can restore this page from cache without a
    // remount. pageshow is the moment to re-check the marker.
    window.addEventListener("pageshow", check);
    return () => window.removeEventListener("pageshow", check);
  }, [connected]);
  const dismissUnfinished = () => {
    try { window.sessionStorage.removeItem(SIGN_IN_ATTEMPT_KEY); } catch { /* storage unavailable */ }
    setUnfinished(false);
  };

  return (
    <div className="mx-auto w-full space-y-5 rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="space-y-2 text-center">
        <div className="flex justify-center"><Logo /></div>
        <h2 className="text-2xl font-semibold tracking-tight">Sign in to Zero-Trust Trader</h2>
        <p className="text-sm text-muted-foreground">
          Connect eToro to see your Real balance, positions and trades here, read-only. Demo is optional. Trading in this app is paper only, so no real orders are placed.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
        <Badge variant="warn">{account === "real" ? "Real account · read-only" : "Demo account · optional"}</Badge>
        <Badge variant="secondary">Paper trading · no real orders</Badge>
        <Badge variant={effectiveConnected ? "up" : "secondary"}>{receipt.state === "checking" ? "Checking…" : receipt.state === "guest" ? "Not connected" : receipt.state === "expired" ? "Session expired" : receipt.state === "expiring-soon" ? "Session expiring soon" : receipt.state === "setup-incomplete" ? "Setup incomplete" : "Connected to eToro"}</Badge>
        </div>
      </div>

      <JourneySteps current={effectiveConnected ? 2 : 0} />
      {unfinished && !effectiveConnected && (
        <div className="space-y-2">
          <ErrorBanner
            message="Sign-in did not finish. eToro did not send you back here, so nothing was connected and nothing was traded. This can happen when eToro refuses the sign-in request. Try again. If it keeps failing, the site operator may need to check the eToro app registration."
            onRetry={() => { dismissUnfinished(); connect.mutate(); }}
            retryLabel="Try signing in again"
          />
          <Button type="button" variant="ghost" className="min-h-11" onClick={dismissUnfinished}>
            Dismiss
          </Button>
        </div>
      )}
      {(effectiveConnected || receipt.state === "expired") && (
        <AuthReceiptPanel
          receipt={receipt}
          onReconnect={receipt.state === "expired" || receipt.state === "expiring-soon" ? reconnect : undefined}
          onAlignAccount={setAccount}
        />
      )}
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
          <p className="mt-2 text-sm text-muted-foreground">Demo uses virtual money on eToro. Use it if you would rather practise first. Your Real account stays the default.</p>
        )}
      </div>

      {effectiveConnected ? (
        <div className="space-y-2">
          <Button className="h-12 w-full text-base" asChild><Link href={returnTo}>Continue — balance &amp; trades</Link></Button>
          {confirmingDisconnect ? (
            <div className="space-y-2 rounded-lg border border-warn/50 p-3 text-sm" role="group" aria-label="Confirm disconnect">
              <p>
                Disconnect revokes the token at eToro and deletes the session cookie.
                Your eToro positions do not change, nothing is traded, and paper
                records stay separate. You can reconnect at any time.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={disconnect.isPending}
                  onClick={() =>
                    disconnect.mutate(undefined, {
                      onSuccess: () => setConfirmingDisconnect(false),
                    })
                  }
                >
                  <LogOut /> {disconnect.isPending ? "Disconnecting…" : "Yes, disconnect & revoke"}
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-11"
                  disabled={disconnect.isPending}
                  onClick={() => setConfirmingDisconnect(false)}
                >
                  Cancel — stay connected
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="outline" className="min-h-11 w-full" onClick={() => setConfirmingDisconnect(true)}>
              <LogOut /> Disconnect &amp; revoke token at eToro
            </Button>
          )}
        </div>
      ) : (
        <Button className="h-12 w-full text-base" disabled={connect.isPending || needsSetup !== false} onClick={receipt.state === "expired" ? reconnect : () => connect.mutate()}>
          <Lock /> {connect.isPending ? "Redirecting to eToro…" : needsSetup === undefined ? "Checking…" : receipt.state === "expired" ? receipt.recovery.label : `Sign in with eToro (${account === "real" ? "Real" : "Demo"}, read-only)`}
        </Button>
      )}
      {connect.isError && (
        <ErrorBanner
          message={`Sign-in failed: ${friendlyError(connect.error, "eToro sign-in could not be started.")} Nothing was connected and nothing was traded.`}
          onRetry={() => connect.mutate()}
          retryLabel="Try signing in again"
        />
      )}
      {disconnect.isError && <p className="text-sm text-destructive" role="alert">Disconnect failed: {friendlyError(disconnect.error, "disconnecting did not complete. Please try again.")}</p>}
      {needsSetup && (
        <p className="rounded-lg border border-warn/40 p-3 text-sm">
          Setup incomplete: eToro sign-in is not configured on this deployment yet, so it cannot start. The site owner needs to finish the eToro app setup first. You can still explore the dashboard in paper mode.
        </p>
      )}

      <CanCannot />
      <div className="space-y-2 rounded-lg bg-secondary/60 p-4 text-sm">
        <div className="flex items-center gap-2 font-medium"><ShieldCheck className="size-4" /> What you are approving</div>
        <ul className="space-y-1.5 text-muted-foreground">
          {[
            "You sign in on eToro's own page. We never see or store your password.",
            "Sign-in asks eToro for your email and profile, and read-only access to your Real and Demo portfolios, balances and market data. eToro grants read access to both; this app shows Real first unless you switch to Demo. This app does not use any trading, withdrawal or account-creation permission. It does not store your email or profile.",
            "The access token lives only in an encrypted, httpOnly cookie in your browser (1 hour). No token in a database, log or repo.",
            "Session lasts about 1 hour. When it expires, reconnecting returns you to the page you were on; your positions do not change.",
            "Disconnect revokes the token at eToro and deletes the cookie. You can also revoke the app in eToro at any time.",
          ].map((t) => (
            <li key={t} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-up" /><span>{t}</span></li>
          ))}
        </ul>
      </div>
      {/* Operator-only copy, gated: guests on a configured deployment never
          see Builders Portal instructions meant for whoever created the
          eToro app. Shown collapsed only during setup or once connected. */}
      {showOperatorScopeWarning({ connected, needsSetup }) && (
        <details className="rounded-lg border p-3 text-sm">
          <summary className="min-h-11 cursor-pointer font-medium">
            For the site operator who created the eToro app
          </summary>
          <p className="mt-2 text-muted-foreground">{OPERATOR_SCOPE_WARNING}</p>
        </details>
      )}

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
