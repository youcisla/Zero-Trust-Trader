"use client";

// Persistent state & next-safe-action bar (Sprint 7 journey slice).
// Mounted once by AppShell, so it is present on every app page (not the
// bare /login portal, not the legal pages) and survives client-side
// navigation. It reads the shell's shared ["status"] poll — no extra
// request — and keeps its own local snapshot (last visit, recent
// symbols, last known connection/AI/emergency-stop state) in this
// browser only. No balances, no secrets, no orders: unknown state
// renders as "Checking…"/"—", never as a false zero or false OFF.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Check, CircleDashed } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import {
  JOURNEY_STORAGE_KEY,
  UNKNOWN_KNOWN_STATE,
  beginVisit,
  deriveJourney,
  dismissFirstRun,
  mergeKnownState,
  parseJourneySnapshot,
  recordRecentSymbol,
  symbolFromPathname,
  type JourneyKnownState,
  type JourneySnapshot,
} from "@/lib/journey";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";

const HIDDEN_ON = ["/privacy", "/terms", "/mentions-legales"];

function persist(snapshot: JourneySnapshot) {
  try {
    window.localStorage.setItem(JOURNEY_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* storage unavailable — journey still works for this session */
  }
}

function knownFromStatus(status: StatusResponse | undefined): JourneyKnownState {
  if (!status) return UNKNOWN_KNOWN_STATE;
  const deepseek = status.configured?.deepseek;
  const jev = status.configured?.jev_openrouter;
  return {
    connected: typeof status.connected === "boolean" ? status.connected : null,
    account:
      status.connection_account === "real" || status.connection_account === "demo"
        ? status.connection_account
        : status.account === "real" || status.account === "demo"
          ? status.account
          : null,
    killSwitch: typeof status.risk?.killSwitch === "boolean" ? status.risk.killSwitch : null,
    aiReady:
      typeof deepseek === "boolean" && typeof jev === "boolean" ? deepseek && jev : null,
    liveTradingEnabled:
      typeof status.live_trading_enabled === "boolean" ? status.live_trading_enabled : null,
  };
}

type Session = {
  isFirstRun: boolean;
  previousKnown: JourneyKnownState | null;
  awayMs: number | null;
};

export function JourneyBar() {
  const pathname = usePathname() ?? "/";
  const { data: status, error: statusError } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
  });
  const [snapshot, setSnapshot] = useState<JourneySnapshot | null>(null);
  const [session, setSession] = useState<Session>({
    isFirstRun: false,
    previousKnown: null,
    awayMs: null,
  });
  const begunRef = useRef(false);
  // Ref mirror so effects/handlers never need side effects inside a
  // state updater (StrictMode may invoke updaters twice).
  const snapshotRef = useRef<JourneySnapshot | null>(null);
  const apply = (next: JourneySnapshot) => {
    if (next === snapshotRef.current) return;
    snapshotRef.current = next;
    setSnapshot(next);
    persist(next);
  };

  // Begin the visit once per full page load: capture the pre-visit
  // baseline for the returning delta before lastSeenAt/lastKnown move.
  useEffect(() => {
    if (begunRef.current) return;
    begunRef.current = true;
    let prev: JourneySnapshot | null = null;
    try {
      prev = parseJourneySnapshot(window.localStorage.getItem(JOURNEY_STORAGE_KEY));
    } catch {
      prev = null;
    }
    const begun = beginVisit(prev, Date.now());
    setSession({
      isFirstRun: begun.isFirstRun,
      previousKnown: prev?.lastKnown ?? null,
      awayMs: begun.awayMs,
    });
    snapshotRef.current = begun.snapshot;
    setSnapshot(begun.snapshot);
    persist(begun.snapshot);
  }, []);

  // A /decide/<symbol> visit is a genuine symbol view — record it.
  // The store's default ticker is never recorded: only real visits.
  // Declared after the begin effect, so the snapshot exists by now.
  useEffect(() => {
    const symbol = symbolFromPathname(pathname);
    const current = snapshotRef.current;
    if (!symbol || !current) return;
    const next = recordRecentSymbol(current, symbol, Date.now());
    if (next !== current) {
      snapshotRef.current = next;
      setSnapshot(next);
      persist(next);
    }
  }, [pathname]);

  // Fold each status read into the snapshot; unknown fields never
  // overwrite known ones (mergeKnownState enforces that).
  const known = knownFromStatus(status);
  const knownKey = JSON.stringify(known);
  useEffect(() => {
    const current = snapshotRef.current;
    if (!current) return;
    const next = mergeKnownState(current, JSON.parse(knownKey) as JourneyKnownState, Date.now());
    if (next !== current) {
      snapshotRef.current = next;
      setSnapshot(next);
      persist(next);
    }
  }, [knownKey]);

  if (HIDDEN_ON.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;

  const view = deriveJourney({
    snapshot,
    isFirstRun: session.isFirstRun,
    previousKnown: session.previousKnown,
    awayMs: session.awayMs,
    known,
    pathname,
    statusError: Boolean(statusError),
  });

  const onDismissFirstRun = () => {
    const current = snapshotRef.current;
    if (current) apply(dismissFirstRun(current, Date.now()));
  };

  const onClear = () => {
    try {
      window.localStorage.removeItem(JOURNEY_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    const fresh = {
      snapshot: mergeKnownState(beginVisit(null, Date.now()).snapshot, known, Date.now()),
    };
    setSession({ isFirstRun: true, previousKnown: null, awayMs: null });
    snapshotRef.current = fresh.snapshot;
    setSnapshot(fresh.snapshot);
    persist(fresh.snapshot);
  };

  return (
    <section aria-label="Your state and next safe step">
      <Card className="overflow-hidden">
        {/* Accent rule marks this as the orientation strip, not a data panel. */}
        <div aria-hidden="true" className="h-1 bg-accent" />
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Your state
              </p>
              <p className="mt-1 text-lg font-semibold leading-snug tracking-tight">{view.headline}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Paper trading · no real orders. Not financial advice. You can lose money.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" className="min-h-11 px-4 text-sm font-semibold" asChild>
                <Link href={view.nextAction.href}>{view.nextAction.label}</Link>
              </Button>
              {view.phase === "first-run" && (
                <Button size="sm" variant="outline" className="min-h-11 px-4 text-sm" onClick={onDismissFirstRun}>
                  Hide first-run steps
                </Button>
              )}
            </div>
          </div>

          <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 rounded-lg border bg-muted/50 px-3.5 py-3 text-sm leading-relaxed">
            <span className="shrink-0 rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold">
              Next safe step
            </span>
            <span className="min-w-0">{view.nextAction.reason}</span>
          </p>

          <dl className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 lg:grid-cols-5">
            {view.stateLines.map((line) => (
              <div key={line.label} className="rounded-lg border bg-background/50 px-3 py-2.5">
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {line.label}
                </dt>
                <dd className="tnum mt-1 break-words text-sm font-semibold leading-snug">{line.value}</dd>
              </div>
            ))}
          </dl>

          {view.delta.length > 0 && (
            <div className="rounded-lg border border-dashed px-3.5 py-3 text-sm">
              <p className="font-semibold">Since your last visit</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 leading-relaxed text-muted-foreground marker:text-accent">
                {view.delta.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {view.firstRunSteps.length > 0 && (
            <ol className="space-y-2 text-sm">
              {view.firstRunSteps.map((step, i) => (
                <li key={step.id} className="flex items-start gap-3 rounded-lg border px-3.5 py-2.5">
                  <span
                    className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border ${
                      step.done === true
                        ? "border-transparent bg-up/15 text-up"
                        : "text-muted-foreground"
                    }`}
                  >
                    {step.done === true ? (
                      <Check className="size-3.5" aria-label="done" />
                    ) : (
                      <CircleDashed
                        className="size-3.5"
                        aria-label={step.done === null ? "checking" : "not done yet"}
                      />
                    )}
                  </span>
                  <span className="min-w-0 leading-relaxed">
                    <Link
                      href={step.href}
                      className="rounded-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    >
                      {i + 1}. {step.title}
                    </Link>
                    <span className="mt-0.5 block text-muted-foreground">
                      <span className="sr-only">
                        {step.done === true ? "Done. " : step.done === null ? "Checking. " : "Not done yet. "}
                      </span>
                      {step.done === null ? "Checking… " : ""}
                      {step.body}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}

          {view.recentSymbols.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Recent symbols
              </span>
              {view.recentSymbols.map((entry) => (
                <Button key={entry.symbol} size="sm" variant="outline" className="tnum min-h-11 px-3.5 font-mono text-xs font-semibold tracking-wide" asChild>
                  <Link
                    href={`/decide/${encodeURIComponent(entry.symbol)}`}
                    aria-label={`Open the ${entry.symbol} decision page`}
                  >
                    {entry.symbol}
                  </Link>
                </Button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-2 text-xs leading-relaxed text-muted-foreground">
            <p className="min-w-0 py-1.5">
              Saved only in this browser: last visit, recent symbols, and the last known connection,
              AI and emergency-stop state. No balances and no secrets.
            </p>
            <button
              type="button"
              className="min-h-11 shrink-0 rounded-md px-2 font-medium underline underline-offset-4 hover:text-foreground hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              onClick={onClear}
            >
              Clear saved journey
            </button>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
