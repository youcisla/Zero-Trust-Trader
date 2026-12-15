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
import { validatedConnectionAccount } from "@/lib/connection-account";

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
              {receipt.state === "expired" ? "Session ended — reconnect" : receipt.recovery.label}
            </Button>
          ) : receipt.recovery.href ? (
            <Button size="sm" className="min-h-11 w-full sm:w-auto" asChild>
              <Link href={receipt.recovery.href}>
                {receipt.state === "expired" ? "Session ended — reconnect" : receipt.recovery.label}
              </Link>
            </Button>
          ) : null)}
      </div>
    </div>
  );
}

