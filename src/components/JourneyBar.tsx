"use client";

// Compact state & next-safe-action strip (Sprint 7 journey slice,
// slimmed so the page hero leads): headline, next step and recent
// symbols up front; state lines, delta, first-run steps and the
// privacy note sit in a details disclosure. Abnormal state is
// promoted into the strip itself, never left behind the click.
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
import { Check, ChevronDown, CircleDashed, TriangleAlert } from "lucide-react";
import { api, type StatusResponse } from "@/lib/client";
import { isAccount, type Account } from "@/lib/account";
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
import { EXPIRING_SOON_MS } from "@/lib/auth-journey";

const HIDDEN_ON = ["/privacy", "/terms", "/mentions-legales"];

function persist(snapshot: JourneySnapshot) {
  try {
    window.localStorage.setItem(JOURNEY_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* storage unavailable — journey still works for this session */
  }
}

/** The one validated source for the connection account, shared by the
 *  shell badges, dashboard, portfolio and risk page (all import this):
 *  `connection_account` is authoritative and `account` must agree with
 *  it. Anything else — a value that is not "real"/"demo", the two
 *  fields disagreeing, a connected session with no account, or an
 *  account while disconnected — is a mismatch. A mismatch is an error
 *  state; no Real/Demo label is ever guessed from the other field, the
 *  view toggle, or a default. */
export function validatedConnectionAccount(
  status: StatusResponse | undefined,
): { account: Account | null; mismatch: boolean } {
  if (!status) return { account: null, mismatch: false };
  const primary: unknown = status.connection_account;
  const crossCheck: unknown = status.account;
  if (typeof status.connected !== "boolean") return { account: null, mismatch: true };
  if (primary !== undefined && primary !== null && !isAccount(primary)) {
    return { account: null, mismatch: true };
  }
  if (crossCheck !== undefined && crossCheck !== null && !isAccount(crossCheck)) {
    return { account: null, mismatch: true };
  }
  if (isAccount(primary) && isAccount(crossCheck) && primary !== crossCheck) {
    return { account: null, mismatch: true };
  }
  if (!status.connected) {
    return isAccount(primary) || isAccount(crossCheck)
      ? { account: null, mismatch: true }
      : { account: null, mismatch: false };
  }
  // Connected: the authoritative field must name the account, and the
  // cross-check field, when the server sends it, must not contradict it
  // (an explicit null next to a named account is a contradiction).
  if (!isAccount(primary)) return { account: null, mismatch: true };
  if (crossCheck === null) return { account: null, mismatch: true };
  return { account: primary, mismatch: false };
}

function knownFromStatus(status: StatusResponse | undefined): JourneyKnownState {
  if (!status) return UNKNOWN_KNOWN_STATE;
  const deepseek = status.configured?.deepseek;
  const jev = status.configured?.jev_openrouter;
  const { account, mismatch } = validatedConnectionAccount(status);
  return {
    // A mismatched account makes the connection itself untrusted:
    // unknown, never "connected" under a guessed Real/Demo label.
    connected: mismatch
      ? null
      : typeof status.connected === "boolean"
        ? status.connected
        : null,
    account,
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
  const {
    data: status,
    error: statusError,
    dataUpdatedAt: statusAt,
  } = useQuery({
    queryKey: ["status"],
    queryFn: () => api<StatusResponse>("/api/status"),
  });
  const [now, setNow] = useState(() => Date.now());
  // Tick so the state lines can go stale honestly between polls.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);
  const { mismatch: statusMismatch } = validatedConnectionAccount(status);
  // Fresh means a recent successful read. A failed refetch makes the
  // retained status last-known/stale at once, not at the 90s mark.
  const statusFresh = Boolean(status) && !statusError && statusAt > 0 && now - statusAt < 90_000;
  const statusStale = Boolean(status) && !statusFresh;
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

  // Fold each fresh status read into the snapshot; unknown fields never
  // overwrite known ones (mergeKnownState enforces that). A stale or
  // account-mismatched read is not folded in: it must not refresh the
  // last-known timestamp or overwrite a known account with a guess.
  const known = knownFromStatus(status);
  const knownKey = JSON.stringify(known);
  const mergeable = statusFresh && !statusMismatch;
  useEffect(() => {
    if (!mergeable) return;
    const current = snapshotRef.current;
    if (!current) return;
    const next = mergeKnownState(current, JSON.parse(knownKey) as JourneyKnownState, Date.now());
    if (next !== current) {
      snapshotRef.current = next;
      setSnapshot(next);
      persist(next);
    }
  }, [knownKey, mergeable]);

  if (HIDDEN_ON.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;

  const derived = deriveJourney({
    snapshot,
    isFirstRun: session.isFirstRun,
    previousKnown: session.previousKnown,
    awayMs: session.awayMs,
    known,
    pathname,
    statusError: Boolean(statusError) || statusMismatch,
  });
  // Paper is only asserted when the status check confirms both halves:
  // live trading OFF and trading_mode paper-only. Anything else gets
  // unknown wording, including copy derived in lib/journey.ts.
  const paperConfirmed =
    known.liveTradingEnabled === false && status?.trading_mode === "paper-only";
  const paperUnknownNote =
    !status && !statusError
      ? "Paper trading: checking…"
      : "Paper trading: unknown — status did not confirm it.";
  const qualifyPaper = (text: string) =>
    paperConfirmed
      ? text
      : text
          .replace("Paper trading only — no real orders.", paperUnknownNote)
          .replace("paper exploration works without signing in", "exploration works without signing in")
          .replace("This app cannot place orders.", paperUnknownNote)
          .replace("No new paper trades", "No new trades should be placed")
          .replace("no new paper trades are allowed", "no new trades should be placed")
          .replace("no new paper trades", "no new trades should be placed");
  // Session/setup/AI state only when the payload reports it.
  const sessionExpiresMs = status?.session_expires_at
    ? Date.parse(status.session_expires_at)
    : NaN;
  const sessionExpired =
    Boolean(status?.connected) && Number.isFinite(sessionExpiresMs) && sessionExpiresMs <= now;
  const sessionExpiringSoon =
    Boolean(status?.connected) &&
    Number.isFinite(sessionExpiresMs) &&
    sessionExpiresMs > now &&
    sessionExpiresMs - now <= EXPIRING_SOON_MS;
  const sessionMinutesLeft = sessionExpiringSoon
    ? Math.max(1, Math.ceil((sessionExpiresMs - now) / 60_000))
    : null;
  const setupIncomplete =
    Boolean(status) &&
    (status?.configured?.etoro_client === false || status?.configured?.app_secret === false);
  const aiDeepseek =
    typeof status?.configured?.deepseek === "boolean" ? status.configured.deepseek : null;
  const aiJev =
    typeof status?.configured?.jev_openrouter === "boolean"
      ? status.configured.jev_openrouter
      : null;
  const aiNotConfigured = aiDeepseek === false || aiJev === false;
  const missingAi =
    aiDeepseek === false && aiJev === false
      ? "DeepSeek and Jev are"
      : aiDeepseek === false
        ? "DeepSeek is"
        : "Jev is";
  // A session about to end, or sign-in that cannot start, changes the
  // next safe step itself — unless a safety state already outranks it.
  const safetyOutranks =
    known.liveTradingEnabled === true || known.killSwitch === true || statusMismatch;
  const nextAction =
    !safetyOutranks && (sessionExpired || sessionExpiringSoon)
      ? {
          label: "Reconnect eToro",
          href: `/login?returnTo=${encodeURIComponent(pathname)}`,
          reason: sessionExpired
            ? "Your eToro session has expired. Reconnect to restore the read-only view; your positions do not change and nothing is traded."
            : `Your eToro session expires in about ${sessionMinutesLeft} minute${sessionMinutesLeft === 1 ? "" : "s"}. Reconnect now to keep the read-only view, or let it expire; your positions do not change either way.`,
        }
      : !safetyOutranks && setupIncomplete && !status?.connected
        ? {
            label: "Browse markets",
            href: "/markets",
            reason:
              "Setup incomplete — eToro sign-in is not configured yet and cannot start until the site owner finishes setup. Browsing markets is read-only exploration meanwhile.",
          }
        : derived.nextAction;
  // Qualify every status-derived line with its freshness. Last-known
  // state is labelled stale, a failed first read is unknown (never
  // "Checking…" forever, never a false OFF), and an account mismatch
  // is named as an error with no Real/Demo label guessed.
  const view = {
    ...derived,
    stateLines: derived.stateLines.map((line) => {
      if (line.label === "Recent symbols") return line;
      if (line.label === "Connection" && statusMismatch) {
        return {
          ...line,
          value: "Unknown — account mismatch in status; no Real/Demo label guessed",
        };
      }
      // Derived lines assert paper from live-OFF alone and say
      // "Checking…" for fields a returned status simply did not
      // report; both are corrected here, in this slice.
      let value = qualifyPaper(line.value);
      if (line.label === "Live trading" && status && !paperConfirmed) {
        value =
          known.liveTradingEnabled === true
            ? line.value
            : known.liveTradingEnabled === false
              ? "OFF — paper trading: unknown, status did not confirm it"
              : "Unknown — status did not report it; not assumed OFF";
      }
      if (line.label === "Emergency stop" && status && known.killSwitch === null) {
        value = "Unknown — status did not report it";
      }
      if (line.label === "AI checkers" && status && known.aiReady === null) {
        value = "Unknown — status did not report both AI checkers";
      }
      if (line.label === "Connection" && (sessionExpired || sessionExpiringSoon)) {
        value = `${value} · session ${sessionExpired ? "expired" : `expiring soon, ends in about ${sessionMinutesLeft} minute${sessionMinutesLeft === 1 ? "" : "s"}`}`;
      }
      if (line.label === "Connection" && setupIncomplete && !status?.connected) {
        value = `${value} · setup incomplete — sign-in not configured yet`;
      }
      line = { ...line, value };
      if (statusStale) return { ...line, value: `Last known (stale): ${line.value}` };
      if (!status && statusError && line.value === "Checking…") {
        return { ...line, value: "Unknown — status could not be loaded" };
      }
      return line;
    }),
    nextAction: {
      ...nextAction,
      reason: qualifyPaper(
        statusMismatch
          ? `Status returned a mismatched account, so the connection state is unknown and no Real/Demo label is guessed. ${nextAction.reason}`
          : statusStale
            ? `Status is stale, so this step is based on the last known state, not a current check. ${nextAction.reason}`
            : nextAction.reason,
      ),
    },
    delta: (statusStale && derived.delta.length > 0
      ? [
          "Current status is stale; the changes below compare your last visit with the last known state.",
          ...derived.delta,
        ]
      : derived.delta
    ).map(qualifyPaper),
    firstRunSteps: derived.firstRunSteps.map((step) => ({
      ...step,
      body: qualifyPaper(step.body),
    })),
  };

  // One safety line, in the same words as before. Normal state stays
  // quiet and small; abnormal state turns the whole strip into the
  // warning, with the mismatch / emergency-stop lines named outright.
  const liveOn = known.liveTradingEnabled === true;
  const abnormal =
    liveOn ||
    statusMismatch ||
    statusStale ||
    known.killSwitch === true ||
    known.liveTradingEnabled === null ||
    (Boolean(status) && !paperConfirmed && !liveOn) ||
    sessionExpired ||
    sessionExpiringSoon ||
    setupIncomplete ||
    aiNotConfigured ||
    (!status && Boolean(statusError));
  const safetyLine = !status
    ? statusError
      ? "Live trading status unknown — not assumed OFF. Paper trading: unknown — status unavailable."
      : "Checking trading status…"
    : liveOn
      ? `${statusStale ? "Last known (stale): " : ""}Live trading reported ON — do not trade.`
      : paperConfirmed && statusStale
        ? "Last known (stale): paper trading · no real orders."
        : paperConfirmed
          ? "Paper trading · no real orders."
          : known.liveTradingEnabled === false
            ? `${statusStale ? "Last known (stale): " : ""}Live trading OFF, but paper trading: unknown — status did not confirm it.`
            : `${statusStale ? "Last known (stale): " : ""}Live trading status unknown — not assumed OFF. Paper trading: unknown — status did not confirm it.`;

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
      snapshot: mergeKnownState(
        beginVisit(null, Date.now()).snapshot,
        mergeable ? known : UNKNOWN_KNOWN_STATE,
        Date.now(),
      ),
    };
    setSession({ isFirstRun: true, previousKnown: null, awayMs: null });
    snapshotRef.current = fresh.snapshot;
    setSnapshot(fresh.snapshot);
    persist(fresh.snapshot);
  };

  return (
    <section
      aria-label="Your state and next safe step"
      className={`relative rounded-xl border bg-card px-4 py-3 ${
        liveOn || known.killSwitch === true
          ? "border-down/50"
          : abnormal
            ? "border-warn/50"
            : ""
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="text-base font-semibold leading-snug tracking-tight sm:text-lg">
            {view.headline}
          </p>
          <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
            <span className="font-semibold text-foreground">Next safe step:</span>{" "}
            {view.nextAction.reason}
          </p>
          <p
            className={`mt-1 flex items-start gap-1.5 text-xs leading-relaxed ${
              abnormal ? "font-semibold text-warn" : "text-muted-foreground"
            } ${liveOn ? "text-down" : ""}`}
          >
            {abnormal && (
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {safetyLine} Not financial advice. You can lose money.
            </span>
          </p>
          {aiNotConfigured && (
            <p className="mt-1 flex items-start gap-1.5 text-xs font-semibold leading-relaxed text-warn">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {statusStale ? "Last known (stale): " : ""}AI not configured — {missingAi} not
                set up, so AI decisions say NO_TRADE (no trade suggested) until setup is finished.
              </span>
            </p>
          )}
          {statusMismatch && (
            <p role="alert" className="mt-1 text-xs font-semibold leading-relaxed text-warn">
              {statusStale ? "Last known (stale): " : ""}Unknown — account mismatch in
              status; no Real/Demo label guessed.
            </p>
          )}
          {known.killSwitch === true && (
            <p role="alert" className="mt-1 text-xs font-semibold leading-relaxed text-down">
              {statusStale ? "Last known (stale): " : ""}Emergency stop (kill-switch): ON
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {view.recentSymbols.length > 0 && (
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption font-medium text-muted-foreground">Recent</span>
              {view.recentSymbols.map((entry) => (
                <Button
                  key={entry.symbol}
                  size="sm"
                  variant="outline"
                  className="tnum min-h-11 px-3 font-mono text-xs font-semibold tracking-wide"
                  asChild
                >
                  <Link
                    href={`/decide/${encodeURIComponent(entry.symbol)}`}
                    aria-label={`Open the ${entry.symbol} decision page`}
                  >
                    {entry.symbol}
                  </Link>
                </Button>
              ))}
            </span>
          )}
          <Button size="sm" className="min-h-11 px-4 text-sm font-semibold" asChild>
            <Link href={view.nextAction.href}>{view.nextAction.label}</Link>
          </Button>
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground motion-safe:transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background [&::-webkit-details-marker]:hidden">
              Details
              <ChevronDown
                className="size-4 motion-safe:transition-transform motion-safe:duration-150 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="absolute right-3 top-[calc(100%+0.5rem)] z-40 max-h-[70dvh] w-[min(94vw,42rem)] space-y-4 overflow-y-auto rounded-xl border bg-card p-4 shadow-xl sm:right-4">
              <div>
                <p className="text-sm font-semibold">State details</p>
                <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-3 min-[480px]:grid-cols-2 sm:grid-cols-3">
                  {view.stateLines.map((line) => (
                    <div key={line.label} className="border-t pt-2">
                      <dt className="text-caption font-medium text-muted-foreground">
                        {line.label}
                      </dt>
                      <dd className="tnum mt-0.5 break-words text-sm font-semibold leading-snug">
                        {line.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              {view.delta.length > 0 && (
                <div className="border-t pt-3 text-sm">
                  <p className="font-semibold">Since your last visit</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 leading-relaxed text-muted-foreground marker:text-accent">
                    {view.delta.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}

              {view.firstRunSteps.length > 0 && (
                <div className="border-t pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">First steps</p>
                    {view.phase === "first-run" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11 px-3 text-sm"
                        onClick={onDismissFirstRun}
                      >
                        Hide first-run steps
                      </Button>
                    )}
                  </div>
                  <ol className="mt-1 divide-y text-sm">
                    {view.firstRunSteps.map((step, i) => (
                      <li key={step.id} className="flex items-start gap-3 py-2.5">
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
                            className="-my-2 inline-flex min-h-11 items-center rounded-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                          >
                            {i + 1}. {step.title}
                          </Link>
                          <span className="mt-0.5 block text-muted-foreground">
                            <span className="sr-only">
                              {step.done === true
                                ? "Done. "
                                : step.done === null
                                  ? "Checking. "
                                  : "Not done yet. "}
                            </span>
                            {step.done === null ? "Checking… " : ""}
                            {step.body}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-2 text-xs leading-relaxed text-muted-foreground">
                <p className="min-w-0 py-1.5">
                  Saved only in this browser: last visit, recent symbols, and the last known
                  connection, AI and emergency-stop state. No balances and no secrets.
                </p>
                <button
                  type="button"
                  className="min-h-11 shrink-0 rounded-md px-2 font-medium underline underline-offset-4 hover:text-foreground hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  onClick={onClear}
                >
                  Clear saved journey
                </button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
