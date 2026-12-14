"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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
  const { data: status, error: statusError, refetch: refetchStatus } = useQuery({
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
  return { status, statusError, refetchStatus, connect, disconnect, connected: status ? status.connected : undefined };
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
  const { status, statusError, refetchStatus, connect, disconnect, connected } = useEtoroConnect(returnTo);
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
  // Retry only exists after a confirmed disconnect already failed, so
  // it re-runs that confirmed action rather than bypassing the confirm.
  const retryDisconnect = () =>
    disconnect.mutate(undefined, { onSuccess: disconnectConfirmed });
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
  const cancelDisconnectRef = useRef<HTMLButtonElement>(null);
  // The confirm panel replaces the Disconnect button, so closing it
  // must hand focus somewhere deliberate instead of dropping it on
  // <body>: back to Disconnect on cancel/Escape, and to the sign-in
  // button after a successful disconnect (the trigger is gone then,
  // and sign-in only renders once the status refetch lands).
  const disconnectTriggerRef = useRef<HTMLButtonElement>(null);
  const signInRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<"trigger" | "sign-in" | null>(null);
  function closeConfirm() {
    returnFocusRef.current = "trigger";
    setConfirmingDisconnect(false);
  }
  function disconnectConfirmed() {
    returnFocusRef.current = "sign-in";
    setConfirmingDisconnect(false);
  }
  useEffect(() => {
    if (confirmingDisconnect) {
      cancelDisconnectRef.current?.focus();
    } else if (returnFocusRef.current === "trigger") {
      returnFocusRef.current = null;
      disconnectTriggerRef.current?.focus();
    } else if (returnFocusRef.current === "sign-in" && !effectiveConnected) {
      returnFocusRef.current = null;
      signInRef.current?.focus();
    }
  }, [confirmingDisconnect, effectiveConnected]);
  const dismissUnfinished = () => {
    try { window.sessionStorage.removeItem(SIGN_IN_ATTEMPT_KEY); } catch { /* storage unavailable */ }
    setUnfinished(false);
  };

  return (
    <section aria-labelledby="login-portal-title" className="mx-auto w-full space-y-5 rounded-xl border bg-card p-5 shadow-sm sm:p-8">
      <div className="space-y-2 text-center">
        <div className="flex justify-center"><Logo /></div>
        <h2 id="login-portal-title" className="text-2xl font-semibold leading-tight tracking-tight text-balance">Sign in to Zero-Trust Trader</h2>
        <p className="mx-auto max-w-prose text-sm leading-6 text-muted-foreground">
          Connect eToro to see your Real balance, positions and trades here, read-only. Demo is optional. Trading in this app is paper only, so no real orders are placed.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
        <Badge variant="warn">{account === "real" ? "Real account · read-only" : "Demo account · optional"}</Badge>
        <Badge variant="secondary">Paper trading · no real orders</Badge>
        <Badge aria-live="polite" variant={effectiveConnected ? "up" : "secondary"}>{receipt.state === "checking" ? "Checking…" : receipt.state === "guest" ? "Not connected" : receipt.state === "expired" ? "Session expired" : receipt.state === "expiring-soon" ? "Session expiring soon" : receipt.state === "setup-incomplete" ? "Setup incomplete" : "Connected to eToro"}</Badge>
        </div>
      </div>

      <JourneySteps current={effectiveConnected ? 2 : 0} />
      {!status && statusError && (
        <ErrorBanner
          message={`Connection status could not be checked: ${friendlyError(statusError, "the status check failed.")} Sign-in stays disabled until it succeeds, so nothing is guessed.`}
          onRetry={() => refetchStatus()}
        />
      )}
      {unfinished && !effectiveConnected && (
        <div className="space-y-2">
          <ErrorBanner
            message="Sign-in did not finish. eToro did not send you back here, so nothing was connected and nothing was traded. This can happen when eToro refuses the sign-in request. Try again. If it keeps failing, the site operator may need to check the eToro app registration."
            onRetry={() => { dismissUnfinished(); connect.mutate(); }}
            retryLabel="Try signing in again"
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" className="min-h-11" onClick={dismissUnfinished}>
              Dismiss
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" asChild>
              <Link href="/markets">Explore markets without signing in</Link>
            </Button>
          </div>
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
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Step 1 — which eToro account do you want to view?</h3>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="eToro account type">
          {(["real", "demo"] as Account[]).map((a) => (
            <Button
              key={a}
              type="button"
              disabled={connect.isPending}
              aria-pressed={account === a}
              variant={account === a ? "default" : "outline"}
              onClick={() => setAccount(a)}
              className="h-auto min-h-14 flex-col items-start gap-0.5 whitespace-normal px-3 py-2.5 text-left"
            >
              <span className="flex w-full items-center justify-between gap-2 font-medium">
                {a === "real" ? "Real account" : "Demo · optional"}
                {account === a && <Check className="size-4 shrink-0" aria-hidden="true" />}
              </span>
              <span className={`text-xs font-normal ${account === a ? "opacity-80" : "text-muted-foreground"}`}>
                {a === "real" ? "Read-only · the default" : "Virtual money"}
              </span>
            </Button>
          ))}
        </div>
        <div aria-live="polite">
          {account === "real" ? (
            <p className="mt-2 flex items-start gap-2 text-sm leading-5 text-warn">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Your Real account is <strong>read-only</strong> here. This app cannot place, modify or close
                an order — a Real trade is always a manual ticket you place in eToro itself.
              </span>
            </p>
          ) : (
            <p className="mt-2 text-sm leading-5 text-muted-foreground">Demo uses virtual money on eToro. Use it if you would rather practise first. Your Real account stays the default.</p>
          )}
        </div>
      </div>

      {/* Consent before the action, not after it: the limits are part of
          the decision. Once connected, the receipt above carries the
          state and this summary steps aside. */}
      {!effectiveConnected && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Step 2 of 2 — check what connecting allows, then approve on eToro
          </h3>
          <CanCannot />
        </div>
      )}

      {effectiveConnected ? (
        <div className="space-y-2">
          <Button className="h-12 w-full text-base" asChild><Link href={returnTo}>Continue — balance &amp; trades</Link></Button>
          {confirmingDisconnect ? (
            <div
              className="space-y-2 rounded-lg border border-warn/50 p-3 text-sm"
              role="group"
              aria-label="Confirm disconnect"
              aria-describedby="disconnect-consequence"
              onKeyDown={(e) => {
                if (e.key === "Escape" && !disconnect.isPending) closeConfirm();
              }}
            >
              <p id="disconnect-consequence" className="leading-5">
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
                      onSuccess: disconnectConfirmed,
                    })
                  }
                >
                  <LogOut aria-hidden="true" /> {disconnect.isPending ? "Disconnecting…" : "Yes, disconnect & revoke"}
                </Button>
                <Button
                  ref={cancelDisconnectRef}
                  variant="ghost"
                  className="min-h-11"
                  disabled={disconnect.isPending}
                  onClick={closeConfirm}
                >
                  Cancel — stay connected
                </Button>
              </div>
            </div>
          ) : (
            <Button ref={disconnectTriggerRef} variant="outline" className="min-h-11 w-full" onClick={() => setConfirmingDisconnect(true)}>
              <LogOut aria-hidden="true" /> Disconnect &amp; revoke token at eToro
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <Button
            ref={signInRef}
            type="button"
            className="h-12 w-full text-base"
            aria-busy={connect.isPending}
            aria-describedby="sign-in-next"
            disabled={connect.isPending || needsSetup !== false}
            onClick={receipt.state === "expired" ? reconnect : () => connect.mutate()}
          >
            <Lock aria-hidden="true" /> {connect.isPending ? "Redirecting to eToro…" : needsSetup === undefined ? (statusError ? "Status unavailable" : "Checking…") : receipt.state === "expired" ? receipt.recovery.label : `Sign in with eToro (${account === "real" ? "Real" : "Demo"}, read-only)`}
          </Button>
          <p id="sign-in-next" className="text-center text-xs leading-5 text-muted-foreground">
            Next, eToro asks you to sign in and approve read-only access on its own page.
            Nothing is connected until you approve there.
          </p>
        </div>
      )}
      {connect.isError && (
        <ErrorBanner
          message={`Sign-in failed: ${friendlyError(connect.error, "eToro sign-in could not be started.")} Nothing was connected and nothing was traded.`}
          onRetry={() => connect.mutate()}
          retryLabel="Try signing in again"
        />
      )}
      {disconnect.isError && (
        <div className="space-y-2">
          <p className="text-sm leading-5 text-destructive" role="alert">
            Disconnect failed: {friendlyError(disconnect.error, "disconnecting did not complete. Please try again.")}{" "}
            Your eToro positions have not changed.
          </p>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={disconnect.isPending}
            onClick={retryDisconnect}
          >
            {disconnect.isPending ? "Disconnecting…" : "Try disconnecting again"}
          </Button>
        </div>
      )}
      {needsSetup && (
        <div className="space-y-2 rounded-lg border border-warn/40 p-3 text-sm">
          <p className="leading-5">
            Setup incomplete: eToro sign-in is not configured on this deployment yet, so it cannot start. The site owner needs to finish the eToro app setup first. You can still explore the dashboard in paper mode.
          </p>
          <Button type="button" variant="outline" className="min-h-11" asChild>
            <Link href="/">Explore in paper mode</Link>
          </Button>
        </div>
      )}

      <div className="space-y-2 rounded-lg bg-secondary/60 p-4 text-sm">
        <h3 className="flex items-center gap-2 font-medium"><ShieldCheck className="size-4 shrink-0" aria-hidden="true" /> The detail, in full</h3>
        <ul className="space-y-2 text-muted-foreground">
          {[
            "You sign in on eToro's own page. We never see or store your password.",
            "Sign-in asks eToro for your email and profile, and read-only access to your Real and Demo portfolios, balances and market data. eToro grants read access to both; this app shows Real first unless you switch to Demo. This app does not use any trading, withdrawal or account-creation permission. It does not store your email or profile.",
            "The access token lives only in an encrypted, httpOnly cookie in your browser (1 hour). No token in a database, log or repo.",
            "Session lasts about 1 hour. When it expires, reconnecting returns you to the page you were on; your positions do not change.",
            "Disconnect revokes the token at eToro and deletes the cookie. You can also revoke the app in eToro at any time.",
          ].map((t) => (
            <li key={t} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-up" aria-hidden="true" /><span className="leading-5">{t}</span></li>
          ))}
        </ul>
      </div>
      {/* Operator-only copy, gated: guests on a configured deployment never
          see Builders Portal instructions meant for whoever created the
          eToro app. Shown collapsed only during setup or once connected. */}
      {showOperatorScopeWarning({ connected, needsSetup }) && (
        <details className="rounded-lg border p-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center rounded-md font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            For the site operator who created the eToro app
          </summary>
          <p className="mt-2 leading-5 text-muted-foreground">{OPERATOR_SCOPE_WARNING}</p>
        </details>
      )}

      <p className="text-center text-xs leading-5 text-muted-foreground">
        No eToro account yet? Open one at{" "}
        <a className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href="https://www.etoro.com/" target="_blank" rel="noreferrer">etoro.com</a>{" "}
        — this app cannot create eToro accounts. You can also{" "}
        <Link className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href="/">explore the dashboard without signing in</Link> (paper mode).
      </p>
      <p className="text-center text-xs font-medium text-muted-foreground">
        Not financial advice. You can lose money.
      </p>
    </section>
  );
}
