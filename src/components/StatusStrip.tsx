"use client";

import { ChevronDown, Radio, ShieldCheck, TriangleAlert } from "lucide-react";
import type { StatusResponse } from "@/lib/client";
import type { Account } from "@/lib/account";
import { Badge } from "./ui/badge";

export interface StatusStripProps {
  status?: StatusResponse;
  statusError: boolean;
  statusAt: number;
  fresh: boolean;
  stalePrefix: string;
  mounted: boolean;
  account: Account;
  connectionAccount: Account | null;
  statusMismatch: boolean;
  killSwitch: boolean | null;
  liveTrading: boolean | null;
  paperConfirmed: boolean;
  aiDeepseek: boolean | null;
  aiJev: boolean | null;
  setupIncomplete: boolean;
  setupReady: boolean;
  sessionExpiresMs: number;
  sessionExpired: boolean;
  sessionExpiringSoon: boolean;
  sessionMinutesLeft: number | null;
  warnings: { text: string; severe: boolean }[];
}

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** Persistent operational strip: account mode, paper status, warnings and
 *  the full status disclosure. Replaces the old journey bar. */
export function StatusStrip({
  status,
  statusError,
  statusAt,
  fresh,
  stalePrefix,
  mounted,
  account,
  connectionAccount,
  statusMismatch,
  killSwitch,
  liveTrading,
  paperConfirmed,
  aiDeepseek,
  aiJev,
  setupIncomplete,
  setupReady,
  sessionExpiresMs,
  sessionExpired,
  sessionExpiringSoon,
  sessionMinutesLeft,
  warnings,
}: StatusStripProps) {
  const pillTone =
    liveTrading === true || killSwitch === true
      ? "border-down/40 bg-down/10 text-down"
      : warnings.length > 0
        ? "border-warn/40 bg-warn/10 text-warn"
        : "border-border-strong bg-surface-sunken text-muted-foreground";

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 sm:px-6 lg:px-8">
        <span
          className={`inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 rounded-full border px-2.5 py-1 text-xs font-medium leading-snug ${pillTone}`}
        >
          <span
            aria-hidden="true"
            className={`size-1.5 shrink-0 rounded-full ${
              status?.connected && !statusMismatch && warnings.length === 0 ? "bg-up" : "bg-muted-foreground"
            }`}
          />
          {statusMismatch
            ? "Account unknown — no label guessed"
            : status && !status.connected
              ? "Not connected"
              : !status
                ? statusError
                  ? "Connection unknown"
                  : "Checking connection…"
                : !mounted
                  ? "Checking account view"
                  : account === "real"
                    ? "Real account · read-only"
                    : "Demo account · optional"}{" "}
          ·{" "}
          {paperConfirmed
            ? `${stalePrefix}Paper trading · no real orders`
            : liveTrading === true
              ? `${stalePrefix}Live trading reported ON — do not trade`
              : !status
                ? statusError
                  ? "Paper trading: unknown — status unavailable"
                  : "Checking trading status…"
                : `${stalePrefix}Paper trading: unknown — status did not confirm it`}
        </span>
        <details className="group relative ml-auto">
          <summary
            className={`flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground motion-safe:transition-colors hover:bg-secondary hover:text-foreground [&::-webkit-details-marker]:hidden ${focusRing} ${
              warnings.length > 0 ? "text-warn hover:text-warn" : ""
            }`}
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            <span>Full status</span>
            {warnings.length > 0 && <TriangleAlert className="size-4" aria-hidden="true" />}
            <ChevronDown
              className="size-4 motion-safe:transition-transform motion-safe:duration-150 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex max-h-[min(70dvh,calc(100dvh-10rem))] flex-wrap items-center gap-1.5 overflow-y-auto overscroll-contain rounded-xl border bg-card p-3 shadow-raised [&>*]:max-w-full sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-[calc(100%+0.5rem)] sm:max-h-[calc(100dvh-8rem)] sm:w-[min(92vw,24rem)]">
            <p className="w-full text-xs leading-relaxed text-muted-foreground">
              Checked every 30 seconds. If anything is wrong, it shows in the strip without opening this.
            </p>
            <Badge variant="secondary" className="tnum gap-1.5">
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${mounted && account === "real" ? "bg-accent" : "bg-muted-foreground"}`}
              />
              {!mounted
                ? "Account view: checking…"
                : account === "real"
                  ? "Viewing: Real account · read-only"
                  : "Viewing: Demo account · optional"}
            </Badge>
            <Badge variant="secondary" className="tnum gap-1.5">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground" />
              {!status
                ? statusError
                  ? "Paper trading: unknown — status unavailable"
                  : "Paper trading: checking…"
                : liveTrading === true
                  ? `${stalePrefix}Live trading reported ON — do not trade`
                  : paperConfirmed
                    ? `${stalePrefix}Paper trading · no real orders`
                    : `${stalePrefix}Paper trading: unknown — status did not confirm it`}
            </Badge>
            <Badge variant={liveTrading === true ? "down" : "secondary"} className="tnum gap-1.5">
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${liveTrading === true ? "bg-down" : "bg-muted-foreground"}`}
              />
              {!status
                ? statusError
                  ? "Live trading: unknown"
                  : "Live trading: checking…"
                : liveTrading === null
                  ? `${stalePrefix}Live trading: unknown`
                  : `${stalePrefix}Live trading: ${liveTrading ? "reported ON — do not trade" : "OFF"}`}
            </Badge>
            <Badge
              variant={!status || statusMismatch ? "secondary" : status.connected ? "up" : "secondary"}
              className="tnum gap-1.5"
            >
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${status?.connected && !statusMismatch ? "bg-up" : "bg-muted-foreground"}`}
              />
              {!status
                ? statusError
                  ? "Connection unknown"
                  : "Checking…"
                : statusMismatch
                  ? `${stalePrefix}Connection account mismatch — unknown, no label guessed`
                  : status.connected
                    ? `${stalePrefix}Connected · ${connectionAccount === "demo" ? "Demo account · optional" : connectionAccount === "real" ? "Real account · read-only" : "account unknown"}${sessionExpired ? " · session expired" : sessionExpiringSoon ? ` · session expiring soon, ends in about ${sessionMinutesLeft} minute${sessionMinutesLeft === 1 ? "" : "s"}` : Number.isFinite(sessionExpiresMs) ? ` · until ${new Date(sessionExpiresMs).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}` : ""}`
                    : `${stalePrefix}Not connected`}
            </Badge>
            <Badge
              variant={aiDeepseek === false || aiJev === false ? "warn" : "secondary"}
              className="tnum gap-1.5 rounded-2xl text-left"
            >
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${aiDeepseek && aiJev ? "bg-up" : "bg-muted-foreground"}`}
              />
              {!status
                ? statusError
                  ? "AI checkers: unknown — status unavailable"
                  : "AI checkers: checking…"
                : aiDeepseek === null || aiJev === null
                  ? `${stalePrefix}AI checkers: unknown — status did not report both`
                  : aiDeepseek && aiJev
                    ? `${stalePrefix}AI checkers: Ready — both AIs`
                    : `${stalePrefix}AI not configured — ${!aiDeepseek && !aiJev ? "DeepSeek and Jev are" : !aiDeepseek ? "DeepSeek is" : "Jev is"} not set up, so AI decisions say NO_TRADE`}
            </Badge>
            <Badge variant={setupIncomplete ? "warn" : "secondary"} className="tnum gap-1.5 rounded-2xl text-left">
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${setupReady ? "bg-up" : "bg-muted-foreground"}`}
              />
              {!status
                ? statusError
                  ? "Setup: unknown — status unavailable"
                  : "Setup: checking…"
                : setupIncomplete
                  ? `${stalePrefix}Setup incomplete — eToro sign-in is not configured yet`
                  : setupReady
                    ? `${stalePrefix}eToro sign-in setup: Ready`
                    : `${stalePrefix}Setup: unknown — status did not report it`}
            </Badge>
            <Badge variant={killSwitch ? "down" : "secondary"} className="tnum gap-1.5">
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${killSwitch ? "bg-down" : "bg-muted-foreground"}`}
              />
              {status && killSwitch === null ? (
                "Emergency stop (kill-switch): Unknown"
              ) : (
                <>
                  {stalePrefix}Emergency stop (kill-switch):{" "}
                  {!status ? (statusError ? "Unknown" : "Checking…") : status.risk.killSwitch ? "ON" : "OFF"}
                </>
              )}
            </Badge>
            <Badge
              variant="outline"
              className="tnum gap-1.5"
              title="Status refreshes by polling every 30 seconds"
            >
              <Radio className={`size-3 ${fresh ? "text-up" : "text-warn"}`} aria-hidden="true" />
              {statusAt === 0
                ? statusError
                  ? "Status unavailable"
                  : "Checking…"
                : fresh
                  ? `Updated · ${new Date(statusAt).toLocaleTimeString()}`
                  : `Stale · last known ${new Date(statusAt).toLocaleTimeString()}${statusError ? " · status check failed" : ""}`}
            </Badge>
          </div>
        </details>
      </div>
      {warnings.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-4 pb-2 sm:px-6 lg:px-8">
          {warnings.map((warning) => (
            <span
              key={warning.text}
              role={warning.severe ? "alert" : "status"}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold leading-snug ${
                warning.severe
                  ? "border-down/40 bg-down/10 text-down"
                  : "border-warn/40 bg-warn/10 text-warn"
              }`}
            >
              <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
              {warning.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
