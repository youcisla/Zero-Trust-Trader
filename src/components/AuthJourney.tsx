"use client";

// Auth journey surfaces: value first, one primary connect action, trust
// in layers (short version up front, full can/cannot when asked for),
// a plain receipt once connected. Real is the default read-only
// account, Demo optional, paper trading only.
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, Globe, ListChecks, Lock, ShieldCheck, TriangleAlert, X } from "lucide-react";
import {
  AUTH_STEPS,
  CONNECT_CAN,
  CONNECT_CANNOT,
  authReceipt,
  firstRunChecklist,
  type AuthReceipt,
} from "@/lib/auth-journey";
import { api, type StatusResponse } from "@/lib/client";
import type { Account } from "@/lib/store";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Skeleton } from "./ui/skeleton";
// No circular import: JourneyBar imports only lib/* and ui/button,
// never AuthJourney, LoginPortal or PortfolioClient.
import { validatedConnectionAccount } from "./JourneyBar";

/** Exact consent scope, shown above every connect CTA (not only in a
 *  collapsed disclosure below it). */
export const CONSENT_SCOPE =
  "Sign-in asks eToro for your email and profile, and read-only access to your Real and Demo portfolios, balances and market data. No trading permission is requested or used, so this app cannot place, modify or close an order.";

/** Shared status freshness/paper derivation for the auth surfaces.
 *  Fresh means a recent successful read; a failed refetch makes the
 *  retained status last-known/stale at once, not at the 90s mark. */
function useAuthStatus() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);
  const {
    data: status,
    error: statusError,
    refetch: refetchStatus,
    dataUpdatedAt: statusAt,
  } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });
  const { account: connectionAccount, mismatch: statusMismatch } =
    validatedConnectionAccount(status);
  const statusFresh =
    Boolean(status) && !statusError && statusAt > 0 && now - statusAt < 90_000;
  const statusStale = Boolean(status) && !statusFresh;
  const paperConfirmed =
    typeof status?.live_trading_enabled === "boolean" &&
    status.live_trading_enabled === false &&
    status.trading_mode === "paper-only";
  return {
    status,
    statusError,
    refetchStatus,
    connectionAccount,
    statusMismatch,
    statusStale,
    stalePrefix: statusStale ? "Last known (stale): " : "",
    paperConfirmed,
  };
}

/** How connecting works, as a quiet numbered list rather than three
 *  competing cards. The current step is named for assistive tech. */
export function JourneySteps({ current = 0 }: { current?: number }) {
  return (
    <ol className="grid gap-3 border-t pt-4 sm:grid-cols-3" aria-label="How connecting works">
      {AUTH_STEPS.map((step, i) => {
        const done = i < current;
        const isCurrent = i === current;
        return (
          <li
            key={step.id}
            aria-current={isCurrent ? "step" : undefined}
            className="text-sm"
          >
            <div className="flex items-center gap-2 font-medium">
              <span
                aria-hidden="true"
                className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums ${
                  done ? "border-up/50 text-up" : isCurrent ? "border-accent" : "text-muted-foreground"
                }`}
              >
                {done ? <Check className="size-3.5" /> : i + 1}
              </span>
              {step.title}
              <span className="sr-only">
                {done ? " (completed)" : isCurrent ? " (current step)" : " (upcoming)"}
              </span>
            </div>
            <p className="mt-1 leading-5 text-muted-foreground">{step.body}</p>
          </li>
        );
      })}
    </ol>
  );
}

/** The full consent summary: what connecting allows and the hard
 *  limits, side by side, in the same visual weight. The exact scope
 *  sentence is also visible above the sign-in CTA on /login; this is
 *  the fuller version for anyone who opens the disclosure. */
export function CanCannot() {
  const uid = useId();
  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-muted-foreground">{CONSENT_SCOPE}</p>
      <div className="grid gap-4 sm:grid-cols-2">
      <section aria-labelledby={`${uid}-can`} className="text-sm">
        <h4 id={`${uid}-can`} className="flex items-center gap-2 font-medium">
          <ShieldCheck className="size-4 shrink-0" aria-hidden="true" /> This app can
        </h4>
        <ul className="mt-2 space-y-1.5 text-muted-foreground">
          {CONNECT_CAN.map((t) => (
            <li key={t} className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-up" aria-hidden="true" />
              <span className="leading-5">{t}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby={`${uid}-cannot`} className="text-sm">
        <h4 id={`${uid}-cannot`} className="flex items-center gap-2 font-medium">
          <Lock className="size-4 shrink-0" aria-hidden="true" /> This app cannot
        </h4>
        <ul className="mt-2 space-y-1.5 text-muted-foreground">
          {CONNECT_CANNOT.map((t) => (
            <li key={t} className="flex items-start gap-2">
              <X className="mt-0.5 size-4 shrink-0 text-down" aria-hidden="true" />
              <span className="leading-5">{t}</span>
            </li>
          ))}
        </ul>
      </section>
      </div>
    </div>
  );
}

/** Before-auth panel: the value and the one connect action first.
 *  Exploring without an account is the quiet alternative; Demo is a
 *  text link, not a third competing button. */
export function BeforeAuthPanel({ universeTotal }: { universeTotal?: number }) {
  const { status, statusMismatch, statusStale, stalePrefix, paperConfirmed } =
    useAuthStatus();
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="max-w-3xl space-y-2">
          <h2 className="text-xl font-semibold leading-tight tracking-tight text-balance">
            {statusMismatch
              ? "Your account could not be verified"
              : "See your eToro account with the evidence, read-only"}
          </h2>
          {statusMismatch ? (
            <p role="alert" className="text-sm leading-6 text-muted-foreground">
              {stalePrefix}Account mismatch in status, so the connection state is
              unknown and no Real or Demo label is guessed. Check the status again,
              then sign in again if the mismatch persists.
            </p>
          ) : (
            <p className="text-sm leading-6 text-muted-foreground">
              {stalePrefix}Explore {universeTotal ? `${universeTotal.toLocaleString()} catalogued markets` : "the full market catalogue"},
              charts with maximum available history, sourced news and AI votes checked by
              deterministic safety gates — no account needed. Connect eToro only when you want
              your own Real balance and trades here. Demo is optional.{" "}
              {paperConfirmed
                ? `${stalePrefix}Paper trading in this app places no real orders.`
                : status
                  ? "Trading mode is unknown: status did not confirm paper-only, so paper trading is not claimed as confirmed."
                  : "Trading mode is unknown until the status check confirms paper-only."}
            </p>
          )}
          {statusStale && !statusMismatch && (
            <p role="status" className="text-sm leading-6 text-warn">
              Last known (stale): the connection state behind this panel is not a
              current check.
            </p>
          )}
        </div>
        {/* Exact consent scope, visible above the connect CTA. */}
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          <strong className="font-medium text-foreground">Before you approve on eToro:</strong>{" "}
          {CONSENT_SCOPE}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Button className="min-h-11 w-full sm:w-auto" asChild>
            <Link href="/login">
              <Lock aria-hidden="true" />{" "}
              {statusMismatch
                ? "Sign in again — account unknown"
                : "Connect eToro — Real, read-only"}
            </Link>
          </Button>
          <Button variant="ghost" className="min-h-11 w-full text-muted-foreground sm:w-auto" asChild>
            <Link href="/markets">
              <Globe aria-hidden="true" /> Explore markets without signing in
            </Link>
          </Button>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          You sign in on eToro&apos;s own page; this app never sees your password. Session
          lasts about 1 hour, then reconnecting returns you to the page you were on.{" "}
          {!statusMismatch && (
            <>
              <Link
                className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                href="/login?account=demo"
              >
                Use optional Demo instead
              </Link>
              .{" "}
            </>
          )}
          Not financial advice. You can lose money.
        </p>
        <JourneySteps current={0} />
      </CardContent>
    </Card>
  );
}

/** Connected receipt: which account, when the session ends, and what
 *  happens next, in plain words. A mismatch between the connected
 *  account and the view toggle, or a session about to expire, is
 *  stated with its fix beside it. Callbacks are optional; without
 *  them recovery is a link. */
export function AuthReceiptPanel({
  receipt,
  onReconnect,
  onAlignAccount,
  statusMismatch = false,
  statusStale = false,
  paperConfirmed = false,
}: {
  receipt: AuthReceipt;
  onReconnect?: () => void;
  onAlignAccount?: (account: Account) => void;
  /** Status fields disagreed: account is unknown, never guessed. */
  statusMismatch?: boolean;
  /** Retained status is last-known, not a current check. */
  statusStale?: boolean;
  /** Only a status read confirming paper-only may claim paper. */
  paperConfirmed?: boolean;
}) {
  const stalePrefix = statusStale ? "Last known (stale): " : "";
  const warn =
    statusMismatch ||
    statusStale ||
    !paperConfirmed ||
    receipt.state === "expired" ||
    receipt.state === "expiring-soon" ||
    receipt.accountMismatch;
  const headline = statusMismatch
    ? `${stalePrefix}Account unknown — status mismatch; no Real/Demo label guessed`
    : `${stalePrefix}${receipt.headline}`;
  const detail = statusMismatch
    ? `${stalePrefix}The status check did not return one consistent Real or Demo account, so the connection state is unknown. Check the status again, then sign in again if the mismatch persists. Nothing is shown under a guessed label.`
    : `${stalePrefix}${receipt.detail}${
        paperConfirmed
          ? ""
          : " Status has not confirmed paper-only trading, so do not treat any paper-only wording as confirmed."
      }`;
  return (
    <div
      aria-live="polite"
      className={`space-y-2 rounded-lg border p-4 text-sm ${warn ? "border-warn/50" : "bg-secondary/40"}`}
    >
      <div className="flex items-center gap-2 font-medium">
        {warn ? (
          <TriangleAlert className="size-4 shrink-0 text-warn" aria-hidden="true" />
        ) : (
          <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
        )}
        {headline}
      </div>
      <dl className="grid gap-3 text-muted-foreground sm:grid-cols-3">
        <div>
          <dt className="text-xs font-medium uppercase tracking-widest">Account</dt>
          <dd className="mt-0.5 font-medium text-foreground">
            {statusMismatch
              ? `${stalePrefix}Unknown — mismatch`
              : receipt.account
                ? `${stalePrefix}${receipt.account === "real" ? "Real account · read-only" : "Demo account · optional"}`
                : `${stalePrefix}None`}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-widest">Session ends</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-foreground">
            {statusMismatch
              ? "Unknown"
              : receipt.expiresAtIso
                ? `${stalePrefix}${new Date(receipt.expiresAtIso).toLocaleTimeString()}${
                    receipt.minutesRemaining !== null
                      ? ` (in about ${receipt.minutesRemaining} min)`
                      : ""
                  }`
                : "Not shown"}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-widest">Trading</dt>
          <dd className="mt-0.5 font-medium text-foreground">
            {paperConfirmed
              ? `${stalePrefix}Paper only · no real orders`
              : `${stalePrefix}Unknown — paper-only not confirmed by status`}
          </dd>
        </div>
      </dl>
      <p className="leading-5 text-muted-foreground">{detail}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {statusMismatch && (
          <Button size="sm" className="min-h-11 w-full sm:w-auto" asChild>
            <Link href="/login">Sign in again — account unknown</Link>
          </Button>
        )}
        {!statusMismatch && receipt.accountMismatch && receipt.account && onAlignAccount && (
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            onClick={() => onAlignAccount(receipt.account as Account)}
          >
            Show the connected {receipt.account === "real" ? "Real" : "Demo"} account
          </Button>
        )}
        {!statusMismatch &&
          (receipt.recovery.action === "reconnect" || receipt.recovery.action === "connect") &&
          (onReconnect ? (
            <Button size="sm" className="min-h-11 w-full sm:w-auto" onClick={onReconnect}>
              {receipt.recovery.label}
            </Button>
          ) : receipt.recovery.href ? (
            <Button size="sm" className="min-h-11 w-full sm:w-auto" asChild>
              <Link href={receipt.recovery.href}>{receipt.recovery.label}</Link>
            </Button>
          ) : null)}
      </div>
    </div>
  );
}

/** After-auth first run: confirm mode, snapshot, one next step, session.
 *  The server session account is authoritative (UX-12): the `account`
 *  prop is only the UI toggle, so a mismatch is receipted, not hidden,
 *  and an expired session gets recovery instead of a stale checklist. */
export function AfterAuthChecklist({ account }: { account: Account }) {
  const {
    status,
    statusError,
    refetchStatus,
    connectionAccount,
    statusMismatch,
    statusStale,
    stalePrefix,
    paperConfirmed,
  } = useAuthStatus();
  // Validated account only: authReceipt would otherwise guess Real for a
  // connected session with no account, and the toggle is never authority.
  const receipt =
    status && !statusMismatch
      ? authReceipt({
          connected: status.connected,
          connectionAccount,
          selectedAccount: account,
          sessionExpiresAt: status.session_expires_at ?? null,
          returnTo: "/portfolio",
        })
      : null;
  const expiresLabel = receipt?.expiresAtIso
    ? `at ${new Date(receipt.expiresAtIso).toLocaleTimeString()}`
    : null;
  const receiptProps = { statusMismatch, statusStale, paperConfirmed };

  if (!status) {
    return (
      <Card>
        <CardContent className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ListChecks className="size-5 shrink-0" aria-hidden="true" />{" "}
            {statusError
              ? "Connection status unknown"
              : "Checking your connection…"}
          </h2>
          {statusError ? (
            <>
              <p role="alert" className="text-sm leading-6 text-muted-foreground">
                The status check failed, so no Real or Demo label is guessed and
                paper-only trading is not claimed as confirmed.
              </p>
              <Button
                size="sm"
                variant="outline"
                className="min-h-11 w-full sm:w-auto"
                onClick={() => refetchStatus()}
              >
                Check status again
              </Button>
            </>
          ) : (
            <div role="status" aria-busy="true" className="space-y-2">
              <span className="sr-only">Checking whether eToro is connected…</span>
              <Skeleton className="h-5 w-64 max-w-full" />
              <Skeleton className="h-4 w-full max-w-prose" />
              <Skeleton className="h-4 w-2/3 max-w-full" />
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  if (statusMismatch || !receipt || receipt.state === "expired" || !receipt.account) {
    const shownReceipt =
      receipt ??
      authReceipt({
        connected: undefined,
        connectionAccount: null,
        selectedAccount: account,
        returnTo: "/portfolio",
      });
    return (
      <Card>
        <CardContent className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ListChecks className="size-5 shrink-0" aria-hidden="true" />{" "}
            {statusMismatch
              ? `${stalePrefix}Account unknown — mismatch`
              : receipt?.state === "guest"
                ? `${stalePrefix}Not connected`
                : `${stalePrefix}Session ended — reconnect`}
          </h2>
          <AuthReceiptPanel receipt={shownReceipt} {...receiptProps} />
          {statusMismatch && (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11 w-full sm:w-auto"
              onClick={() => refetchStatus()}
            >
              Check status again
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  const authoritative: Account = receipt.account;
  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <ListChecks className="size-5 shrink-0" aria-hidden="true" />{" "}
          {stalePrefix}You&apos;re connected — start here
        </h2>
        {statusStale && (
          <p role="status" className="text-sm leading-6 text-warn">
            Last known (stale): this checklist is based on the last known
            connection state, not a current check.
          </p>
        )}
        {!paperConfirmed && (
          <p role="status" className="text-sm leading-6 text-warn">
            {stalePrefix}Trading mode is unknown: status did not confirm
            paper-only, so paper trading is not claimed as confirmed.
          </p>
        )}
        {(receipt.accountMismatch || receipt.state === "expiring-soon") && (
          <AuthReceiptPanel receipt={receipt} {...receiptProps} />
        )}
        <ol className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
          {firstRunChecklist(authoritative, { expiresLabel }).map((item, i) => (
            <li key={item.id} className="rounded-lg border p-3 text-sm">
              <div className="font-medium">
                <span className="tabular-nums text-muted-foreground">{i + 1}. </span>
                {item.title}
              </div>
              <p className="mt-1 leading-5 text-muted-foreground">{item.body}</p>
            </li>
          ))}
        </ol>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button size="sm" className="min-h-11 w-full sm:w-auto" asChild>
            <Link href="/markets">
              Browse markets <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          <Button size="sm" variant="ghost" className="min-h-11 w-full text-muted-foreground sm:w-auto" asChild>
            <Link href="/evidence">Read the evidence record</Link>
          </Button>
          <Button size="sm" variant="ghost" className="min-h-11 w-full text-muted-foreground sm:w-auto" asChild>
            <Link href="/login">Connection settings / disconnect</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
