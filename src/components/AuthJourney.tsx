"use client";

// Auth journey surfaces (2026-12-13 redesign, unslop passes applied):
// guest-first value, one primary connect action, can/cannot before
// consent, step indicator, after-auth first-run checklist. Real is the
// default read-only account, Demo optional, paper trading only.
import Link from "next/link";
import { useId } from "react";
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

/** Journey stepper: completed steps get a check, the current step is
 *  named for assistive tech, upcoming steps stay quiet. Vertical on
 *  phones so titles never squeeze; three columns once there is room. */
export function JourneySteps({ current = 0 }: { current?: number }) {
  return (
    <ol className="grid gap-2 sm:grid-cols-3" aria-label="How connecting works">
      {AUTH_STEPS.map((step, i) => {
        const done = i < current;
        const isCurrent = i === current;
        return (
          <li
            key={step.id}
            aria-current={isCurrent ? "step" : undefined}
            className={`rounded-lg border p-3 text-sm ${
              isCurrent ? "border-accent bg-secondary/60" : done ? "bg-secondary/30" : ""
            }`}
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

/** Consent summary shown before the connect action: what connecting
 *  allows, and the hard limits, in the same visual weight. */
export function CanCannot() {
  const uid = useId();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <section aria-labelledby={`${uid}-can`} className="rounded-lg bg-secondary/60 p-4 text-sm">
        <h4 id={`${uid}-can`} className="flex items-center gap-2 font-medium">
          <ShieldCheck className="size-4 shrink-0" aria-hidden="true" /> Connecting lets this app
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
      <section aria-labelledby={`${uid}-cannot`} className="rounded-lg border border-warn/40 p-4 text-sm">
        <h4 id={`${uid}-cannot`} className="flex items-center gap-2 font-medium">
          <Lock className="size-4 shrink-0" aria-hidden="true" /> It can never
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
  );
}

/** Before-auth home panel: value first, no dead dashboard of dashes. */
export function BeforeAuthPanel({ universeTotal }: { universeTotal?: number }) {
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="max-w-3xl space-y-2">
          <h2 className="text-xl font-semibold leading-tight tracking-tight text-balance">
            See your eToro account with the evidence, read-only
          </h2>
          <p className="text-sm leading-6 text-muted-foreground">
            Explore {universeTotal ? `${universeTotal.toLocaleString()} catalogued markets` : "the full market catalogue"},
            charts with maximum available history, sourced news and AI votes checked by
            deterministic safety gates — no account needed. Connect eToro only when you want
            your own Real balance and trades here. Demo is optional. Paper trading in this
            app places no real orders.
          </p>
        </div>
        <JourneySteps current={0} />
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button className="min-h-11 w-full sm:w-auto" asChild>
            <Link href="/login">
              <Lock aria-hidden="true" /> Connect eToro — Real, read-only
            </Link>
          </Button>
          <Button variant="outline" className="min-h-11 w-full sm:w-auto" asChild>
            <Link href="/markets">
              <Globe aria-hidden="true" /> Explore markets without signing in
            </Link>
          </Button>
          <Button variant="ghost" className="min-h-11 w-full sm:w-auto" asChild>
            <Link href="/login?account=demo">Use optional Demo instead</Link>
          </Button>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          You sign in on eToro&apos;s own page; this app never sees your password. Session
          lasts about 1 hour, then reconnecting returns you to the page you were on.
          Not financial advice. You can lose money.
        </p>
      </CardContent>
    </Card>
  );
}

/** Auth receipt: the state-machine verdict for the session, shown as a
 *  receipt (state, authoritative account, expiry, recovery) rather than a
 *  bare badge. Mismatch and expiry are explicit, with the recovery action
 *  beside them. Callbacks are optional; without them recovery is a link. */
export function AuthReceiptPanel({
  receipt,
  onReconnect,
  onAlignAccount,
}: {
  receipt: AuthReceipt;
  onReconnect?: () => void;
  onAlignAccount?: (account: Account) => void;
}) {
  const warn =
    receipt.state === "expired" ||
    receipt.state === "expiring-soon" ||
    receipt.accountMismatch;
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
        {receipt.headline}
      </div>
      <dl className="grid gap-3 text-muted-foreground sm:grid-cols-3">
        <div>
          <dt className="text-xs font-medium uppercase tracking-widest">Connected account</dt>
          <dd className="mt-0.5 font-medium text-foreground">
            {receipt.account
              ? receipt.account === "real"
                ? "Real account · read-only"
                : "Demo account · optional"
              : "None"}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-widest">Session expires</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-foreground">
            {receipt.expiresAtIso
              ? `${new Date(receipt.expiresAtIso).toLocaleTimeString()}${
                  receipt.minutesRemaining !== null
                    ? ` (in about ${receipt.minutesRemaining} min)`
                    : ""
                }`
              : "Unknown — not shown"}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-widest">Trading</dt>
          <dd className="mt-0.5 font-medium text-foreground">Paper only · no real orders</dd>
        </div>
      </dl>
      <p className="leading-5 text-muted-foreground">{receipt.detail}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {receipt.accountMismatch && receipt.account && onAlignAccount && (
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            onClick={() => onAlignAccount(receipt.account as Account)}
          >
            Align view to connected {receipt.account === "real" ? "Real" : "Demo"}
          </Button>
        )}
        {(receipt.recovery.action === "reconnect" || receipt.recovery.action === "connect") &&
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
  const { data: status } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
    refetchInterval: 30_000,
  });
  const receipt = status
    ? authReceipt({
        connected: status.connected,
        connectionAccount: status.connection_account ?? status.account ?? null,
        selectedAccount: account,
        sessionExpiresAt: status.session_expires_at ?? null,
        returnTo: "/portfolio",
      })
    : null;
  const authoritative: Account = receipt?.account ?? account;
  const expiresLabel = receipt?.expiresAtIso
    ? `at ${new Date(receipt.expiresAtIso).toLocaleTimeString()}`
    : null;

  if (receipt && (receipt.state === "expired" || !receipt.account)) {
    return (
      <Card>
        <CardContent className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ListChecks className="size-5" aria-hidden="true" /> Session ended — reconnect
          </h2>
          <AuthReceiptPanel receipt={receipt} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <ListChecks className="size-5" aria-hidden="true" /> You&apos;re connected — start here
        </h2>
        {receipt && (receipt.accountMismatch || receipt.state === "expiring-soon") && (
          <AuthReceiptPanel receipt={receipt} />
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
          <Button size="sm" variant="outline" className="min-h-11 w-full sm:w-auto" asChild>
            <Link href="/evidence">Read the evidence record</Link>
          </Button>
          <Button size="sm" variant="ghost" className="min-h-11 w-full sm:w-auto" asChild>
            <Link href="/login">Connection settings / disconnect</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
