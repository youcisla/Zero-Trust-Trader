"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Lock, LogOut, ShieldCheck } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { useUi } from "@/lib/store";
import { Logo } from "./Logo";
import { Badge } from "./ui/badge";
import { ErrorBanner } from "./ui/states";
import { Button } from "./ui/button";
import { friendlyError } from "./format";
import { AuthReceiptPanel, CONSENT_SCOPE, CanCannot } from "./AuthJourney";
// No circular import: JourneyBar imports only lib/* and ui/button,
// never LoginPortal, AuthJourney or PortfolioClient.
import { validatedConnectionAccount } from "@/lib/connection-account";
import {
  SIGN_IN_ATTEMPT_KEY,
  authReceipt,
  signInDidNotFinish,
  validateReturnTo,
} from "@/lib/auth-journey";

export function useEtoroConnect(returnTo = "/portfolio") {
  const qc = useQueryClient();
  const {
    data: status,
    error: statusError,
    refetch: refetchStatus,
    dataUpdatedAt: statusAt,
  } = useQuery({
    queryKey: ["status"], queryFn: () => api<StatusResponse>("/api/status"), refetchInterval: 30_000,
  });
  const { account: connectionAccount, mismatch: statusMismatch } =
    validatedConnectionAccount(status);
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
  // Tri-state: undefined while checking or on an account mismatch —
  // never claim "not connected" early and never guess Real/Demo.
  return {
    status,
    statusError,
    refetchStatus,
    statusAt,
    connectionAccount,
    statusMismatch,
    connect,
    disconnect,
    connected: status && !statusMismatch ? status.connected : undefined,
  };
}

/** Sign-in portal at /login — the single sign-in door, not a dashboard
 *  section or modal. Value first, one primary action, trust detail
 *  disclosed progressively below it. OAuth flow and account labels are
 *  unchanged; Real read-only is the default, Demo optional. */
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
  const {
    status,
    statusError,
    refetchStatus,
    statusAt,
    connectionAccount,
    statusMismatch,
    connect,
    disconnect,
    connected,
  } = useEtoroConnect(returnTo);
  const [now, setNow] = useState(() => Date.now());
  // Tick so the status can go stale honestly between polls.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);
  // Fresh means a recent successful read. A failed refetch makes the
  // retained status last-known/stale at once, not at the 90s mark.
  const statusFresh =
    Boolean(status) && !statusError && statusAt > 0 && now - statusAt < 90_000;
  const statusStale = Boolean(status) && !statusFresh;
  const stalePrefix = statusStale ? "Last known (stale): " : "";
  const paperConfirmed =
    typeof status?.live_trading_enabled === "boolean" &&
    status.live_trading_enabled === false &&
    status.trading_mode === "paper-only";
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const needsSetup: boolean | undefined = status
    ? !status.configured?.etoro_client || !status.configured?.app_secret
    : undefined;
  // One receipt derivation for badge, panel and primary action (UX-12):
  // the validated connection account is authoritative, expiry is a state
  // with recovery, and a toggle/session mismatch is shown rather than
  // silently reset. On a status mismatch `connected` is undefined, so
  // authReceipt cannot guess Real from a missing/contradictory account.
  const receipt = authReceipt({
    connected,
    connectionAccount,
    selectedAccount: account,
    sessionExpiresAt: statusMismatch ? null : (status?.session_expires_at ?? null),
    needsSetup,
    returnTo,
  });
  const effectiveConnected =
    !statusMismatch &&
    (receipt.state === "connected-real" ||
      receipt.state === "connected-demo" ||
      receipt.state === "expiring-soon");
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

  // Returning users should not be sold sign-in again: the heading names
  // where they are, and the one primary action takes them back in. A
  // mismatch names no account at all; stale state is qualified as
  // last-known everywhere it is presented as current.
  const heading = statusMismatch
    ? "We could not verify your account"
    : effectiveConnected
      ? `${stalePrefix}Welcome back — you're connected`
      : receipt.state === "expired"
        ? `${stalePrefix}Welcome back — sign in again`
        : "See your account, clearly";
  const subheading = statusMismatch
    ? `${stalePrefix}Account mismatch in status, so the connection state is unknown and no Real or Demo label is guessed. Check the status again, then sign in again if the mismatch persists.`
    : effectiveConnected
      ? `${stalePrefix}Your eToro account is connected, read-only. Pick up where you left off.`
      : paperConfirmed
        ? `${stalePrefix}Connect eToro to see your Real balance, positions and trades here, read-only. Demo is optional. Trading in this app is paper only, so no real orders are placed.`
        : `${stalePrefix}Connect eToro to see your Real balance, positions and trades here, read-only. Demo is optional. Trading mode is unknown until the status check confirms paper-only, so paper trading is not claimed as confirmed.`;
  const statusBadge = statusMismatch
    ? `${stalePrefix}Account mismatch — unknown`
    : !status
      ? statusError
        ? "Status unknown"
        : "Checking…"
      : `${stalePrefix}${
          receipt.state === "guest"
            ? "Not connected"
            : receipt.state === "expired"
              ? "Session expired"
              : receipt.state === "expiring-soon"
                ? "Session expiring soon"
                : receipt.state === "setup-incomplete"
                  ? "Setup incomplete"
                  : receipt.state === "checking"
                    ? "Checking…"
                    : "Connected to eToro"
        }`;
  // Account badge: the validated connected account, an explicit unknown
  // on mismatch/checking, or — only once status confirms disconnected —
  // the user's own sign-in selection, labelled as a selection.
  const accountBadge = statusMismatch
    ? `${stalePrefix}Account unknown — mismatch; no Real/Demo label guessed`
    : receipt.account
      ? `${stalePrefix}${receipt.account === "real" ? "Real account · read-only" : "Demo account · optional"}`
      : !status
        ? statusError
          ? "Account unknown — status unavailable"
          : "Account: checking…"
        : `Selected: ${account === "real" ? "Real account · read-only" : "Demo account · optional"}`;
  // Paper badge: confirmed only by an available status read that says
  // paper-only with live trading off; otherwise unknown, never assumed.
  const paperBadge = paperConfirmed
    ? `${stalePrefix}Paper trading · no real orders`
    : status?.live_trading_enabled === true
      ? `${stalePrefix}Live trading reported ON — do not trade`
      : status
        ? `${stalePrefix}Paper trading: unknown — status did not confirm it`
        : statusError
          ? "Paper trading: unknown — status unavailable"
          : "Paper trading: unknown — checking status";

  return (
    <section aria-labelledby="login-portal-title" className="mx-auto w-full space-y-6 rounded-lg border bg-card p-panel shadow-card sm:p-8">
      {/* One purpose, one column: current state and account labels, what
          connecting does, then the single primary action. */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Logo />
          <Badge
            aria-live="polite"
            className="min-w-0 max-w-full whitespace-normal"
            variant={effectiveConnected && !statusStale ? "up" : "secondary"}
          >
            {statusBadge}
          </Badge>
        </div>
        <div className="mx-auto max-w-prose space-y-2 text-center">
          <p className="text-caption font-medium uppercase tracking-label text-muted-foreground">
            Sign in to Zero-Trust Trader
          </p>
          <h2 id="login-portal-title" className="text-2xl font-semibold leading-tight tracking-tight text-balance">{heading}</h2>
          <p className="text-sm leading-6 text-muted-foreground">{subheading}</p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Badge variant="warn" className="min-w-0 max-w-full whitespace-normal">
            {accountBadge}
          </Badge>
          <Badge variant="secondary" className="min-w-0 max-w-full whitespace-normal">
            {paperBadge}
          </Badge>
        </div>
      </div>

      {!status && statusError && (
        <ErrorBanner
          message={`We could not check your connection: ${friendlyError(statusError, "the status check failed.")} Sign-in stays off until the check works, so nothing is guessed.`}
          onRetry={() => refetchStatus()}
        />
      )}
      {statusMismatch && (
        <ErrorBanner
          message={`${stalePrefix}Account mismatch: the status check did not return one consistent Real or Demo account, so the connection state is unknown and no account label is guessed. Check the status again, then sign in again if the mismatch persists.`}
          onRetry={() => refetchStatus()}
          retryLabel="Check status again"
        />
      )}
      {statusStale && !statusMismatch && (
        <p
          role="status"
          className="rounded-lg border border-warn/40 bg-warn/5 p-4 text-sm leading-6"
        >
          Last known (stale): the connection state on this page
          {statusError
            ? " is from the last successful check — the latest status check failed"
            : " is from a status check that is not fresh"}
          . It is not a current check.
        </p>
      )}
      {unfinished && !effectiveConnected && (
        <div className="space-y-2">
          <ErrorBanner
            message="Sign-in did not finish. eToro did not send you back here, so nothing was connected and nothing was traded. Please try again."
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
          statusMismatch={statusMismatch}
          statusStale={statusStale}
          paperConfirmed={paperConfirmed}
        />
      )}

      {/* Real is preselected and looks like it; Demo is a smaller,
          secondary choice. Hidden once connected — the receipt above
          already names the account, and a second chooser only invites
          a mismatch. */}
      {!effectiveConnected && (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="eToro account type">
            <Button
              type="button"
              disabled={connect.isPending}
              aria-pressed={account === "real"}
              variant={account === "real" ? "secondary" : "outline"}
              onClick={() => setAccount("real")}
              className="h-auto min-h-11 justify-between whitespace-normal px-3 py-2 text-left"
            >
              <span>
                <span className="font-medium">{"Real account"}</span>
                <span className="block text-xs font-normal text-muted-foreground">Read-only · the default</span>
              </span>
              {account === "real" && <Check className="size-4 shrink-0" aria-hidden="true" />}
            </Button>
            <Button
              type="button"
              disabled={connect.isPending}
              aria-pressed={account === "demo"}
              variant={account === "demo" ? "secondary" : "outline"}
              onClick={() => setAccount("demo")}
              className="h-auto min-h-11 justify-between whitespace-normal px-3 py-2 text-left text-muted-foreground"
            >
              <span>
                <span className="font-medium">{"Demo · optional"}</span>
                <span className="block text-xs font-normal">Virtual money</span>
              </span>
              {account === "demo" && <Check className="size-4 shrink-0" aria-hidden="true" />}
            </Button>
          </div>
          <div aria-live="polite">
            {account === "demo" && (
              <p className="text-sm leading-5 text-muted-foreground">Demo uses virtual money on eToro, so you can practise first. Your Real account stays the default.</p>
            )}
          </div>

          {/* Three trust facts before the button. The exact consent
              scope is visible above the CTA below; the full can/cannot
              list is collapsed under it. */}
          <ul className="space-y-3 rounded-lg border border-border bg-surface-sunken p-4 text-sm text-muted-foreground">
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-up" aria-hidden="true" />
              <span className="leading-5">
                Your Real account is <strong className="font-medium text-foreground">read-only</strong> here.
                This app cannot place, modify or close an order — a Real trade is always a manual ticket you place in eToro itself.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Lock className="mt-0.5 size-4 shrink-0 text-up" aria-hidden="true" />
              <span className="leading-5">{"You sign in on eToro's own page. We never see or store your password."}</span>
            </li>
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-up" aria-hidden="true" />
              <span className="leading-5">
                {paperConfirmed
                  ? `${stalePrefix}Paper trading only, so no real orders are placed.`
                  : "Trading mode is unknown until the status check confirms paper-only, so paper trading is not claimed as confirmed."}{" "}
                Disconnect any time and the token is revoked at eToro.
              </span>
            </li>
          </ul>
        </div>
      )}

      {/* Exact consent scope, visible above the primary CTA — never
          only in the collapsed disclosure below it. */}
      <p className="max-w-prose text-sm leading-6 text-muted-foreground">
        <strong className="font-medium text-foreground">
          {effectiveConnected ? "Access you approved:" : "Before you approve on eToro:"}
        </strong>{" "}
        {CONSENT_SCOPE}
      </p>

      {/* One big primary action. Connected users continue; everyone
          else signs in. Disconnect stays quiet underneath. */}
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
                Disconnecting revokes the token at eToro and deletes the session cookie.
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
            <Button ref={disconnectTriggerRef} variant="ghost" className="min-h-11 w-full text-muted-foreground" onClick={() => setConfirmingDisconnect(true)}>
              <LogOut aria-hidden="true" /> Disconnect &amp; revoke token at eToro
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-1">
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
          <p id="sign-in-next" className="pt-1 text-center text-xs leading-5 text-muted-foreground">
            You will approve read-only access on eToro&apos;s own page.
            Nothing is connected until you approve there.
          </p>
          <p className="text-center">
            <Button type="button" variant="ghost" className="min-h-11 text-muted-foreground" asChild>
              <Link href="/markets">Explore markets without signing in</Link>
            </Button>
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
            {stalePrefix}Sign-in is not available on this deployment yet, so it cannot start.{" "}
            {paperConfirmed
              ? "You can still explore everything in paper mode."
              : "Trading mode is unknown: status did not confirm paper-only."}
          </p>
          <Button type="button" variant="outline" className="min-h-11" asChild>
            <Link href="/">{paperConfirmed ? "Explore in paper mode" : "Explore markets"}</Link>
          </Button>
        </div>
      )}

      {/* Full detail, collapsed below the action: can/cannot plus token
          and session detail. The exact consent scope itself is already
          visible above the CTA, not only in here. */}
      <details className="rounded-lg border px-3 text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
          What connecting allows, and what it never allows
        </summary>
        <div className="space-y-4 pb-4 pt-1">
          <CanCannot />
          <ul className="space-y-2 text-muted-foreground">
            {[
              "Sign-in asks eToro for your email and profile, and read-only access to your Real and Demo portfolios, balances and market data. eToro grants read access to both; this app shows Real first unless you switch to Demo. This app does not use any trading, withdrawal or account-creation permission. It does not store your email or profile.",
              "The access token lives only in an encrypted, httpOnly cookie in your browser (1 hour). No token in a database, log or repo.",
              "Session lasts about 1 hour. When it expires, reconnecting returns you to the page you were on; your positions do not change.",
              "Disconnect revokes the token at eToro and deletes the cookie. You can also revoke the app in eToro at any time.",
            ].map((t) => (
              <li key={t} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-up" aria-hidden="true" /><span className="leading-5">{t}</span></li>
            ))}
          </ul>
        </div>
      </details>

      <p className="text-center text-xs leading-5 text-muted-foreground">
        No eToro account yet? Open one at{" "}
        <a className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href="https://www.etoro.com/" target="_blank" rel="noreferrer">etoro.com</a>{" "}
        — this app cannot create eToro accounts.
      </p>
      <p className="text-center text-xs font-medium text-muted-foreground">
        Not financial advice. You can lose money.
      </p>
    </section>
  );
}
