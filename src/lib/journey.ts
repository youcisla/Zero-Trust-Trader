// User journey state (Sprint 7): what state am I in, what changed since
// my last visit, and what is the next safe action?
//
// Local only. The snapshot lives in this browser's localStorage and holds
// no balances, no positions, no secrets — only visit times, recently
// viewed symbols, and the last *known* connection / AI / emergency-stop
// booleans so a returning visit can show an honest delta.
//
// No false-zero rule: unknown is `null` end to end and renders as
// "Checking…" or "—", never as 0, "Not connected", or "OFF". An unknown
// value never overwrites a known one, and a delta is only claimed for
// fields that were known on both visits. Paper trading only; nothing
// here can place an order or enable live trading.

export const JOURNEY_STORAGE_KEY = "ztt-journey-v1";
export const MAX_RECENT_SYMBOLS = 8;

export type JourneyAccount = "real" | "demo";

/** Tri-state known state: true/false when the server said so, null when
 *  unknown (not loaded yet, or the status read failed). */
export type JourneyKnownState = {
  connected: boolean | null;
  account: JourneyAccount | null;
  killSwitch: boolean | null;
  aiReady: boolean | null;
  liveTradingEnabled: boolean | null;
};

export const UNKNOWN_KNOWN_STATE: JourneyKnownState = {
  connected: null,
  account: null,
  killSwitch: null,
  aiReady: null,
  liveTradingEnabled: null,
};

export type RecentSymbol = { symbol: string; at: number };

export type JourneySnapshot = {
  v: 1;
  firstSeenAt: number;
  lastSeenAt: number;
  visits: number;
  firstRunDismissedAt: number | null;
  recentSymbols: RecentSymbol[];
  lastKnown: JourneyKnownState | null;
  lastKnownAt: number | null;
};

// Yahoo-style symbols from the universe catalogue, incl. ^GSPC, AI.PA,
// BTC-USD and USDEUR=X. Anything else is not recorded or linked.
const SYMBOL_RE = /^\^?[A-Z0-9][A-Z0-9.\-=]{0,14}$/;

export function sanitizeSymbol(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const symbol = raw.trim().toUpperCase();
  if (!SYMBOL_RE.test(symbol) || symbol.includes("..")) return null;
  return symbol;
}

/** Symbol of a /decide/<symbol> path, else null. Nested or malformed
 *  paths record nothing. */
export function symbolFromPathname(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  const match = /^\/decide\/([^/]+)$/.exec(pathname);
  if (!match) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return sanitizeSymbol(decoded);
}

function validTime(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function sanitizeKnownState(raw: unknown): JourneyKnownState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
  return {
    connected: bool(r.connected),
    account: r.account === "real" || r.account === "demo" ? r.account : null,
    killSwitch: bool(r.killSwitch),
    aiReady: bool(r.aiReady),
    liveTradingEnabled: bool(r.liveTradingEnabled),
  };
}

/** Parse a stored snapshot. Corrupt, foreign-version or implausible data
 *  returns null (treated as a first run) rather than a fabricated
 *  returning state full of zeros. */
export function parseJourneySnapshot(raw: string | null | undefined): JourneySnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const r = parsed as Record<string, unknown>;
  const firstSeenAt = validTime(r.firstSeenAt);
  const lastSeenAt = validTime(r.lastSeenAt);
  const visits =
    typeof r.visits === "number" && Number.isInteger(r.visits) && r.visits >= 1
      ? Math.min(r.visits, 100_000)
      : null;
  if (r.v !== 1 || firstSeenAt === null || lastSeenAt === null || visits === null) return null;
  if (lastSeenAt < firstSeenAt) return null;

  const recentSymbols: RecentSymbol[] = [];
  if (Array.isArray(r.recentSymbols)) {
    for (const entry of r.recentSymbols) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      const symbol = sanitizeSymbol(e.symbol);
      const at = validTime(e.at);
      if (!symbol || at === null) continue;
      if (recentSymbols.some((s) => s.symbol === symbol)) continue;
      recentSymbols.push({ symbol, at });
      if (recentSymbols.length >= MAX_RECENT_SYMBOLS) break;
    }
  }

  return {
    v: 1,
    firstSeenAt,
    lastSeenAt,
    visits,
    firstRunDismissedAt: validTime(r.firstRunDismissedAt),
    recentSymbols,
    lastKnown: sanitizeKnownState(r.lastKnown),
    lastKnownAt: validTime(r.lastKnownAt),
  };
}

export function emptyJourneySnapshot(now: number): JourneySnapshot {
  return {
    v: 1,
    firstSeenAt: now,
    lastSeenAt: now,
    visits: 1,
    firstRunDismissedAt: null,
    recentSymbols: [],
    lastKnown: null,
    lastKnownAt: null,
  };
}

export type BeginVisitResult = {
  snapshot: JourneySnapshot;
  isFirstRun: boolean;
  /** Previous visit time, captured before this visit overwrites it. */
  previousLastSeenAt: number | null;
  /** Time away, or null on first run / clock skew (never negative). */
  awayMs: number | null;
};

/** Start a visit (once per full page load, from the persistent shell).
 *  The delta baseline is the pre-visit snapshot, so callers keep
 *  `previousLastSeenAt` and the old `lastKnown` for this session. */
export function beginVisit(prev: JourneySnapshot | null, now: number): BeginVisitResult {
  if (!prev) {
    return {
      snapshot: emptyJourneySnapshot(now),
      isFirstRun: true,
      previousLastSeenAt: null,
      awayMs: null,
    };
  }
  const awayMs = now >= prev.lastSeenAt ? now - prev.lastSeenAt : null;
  return {
    snapshot: {
      ...prev,
      // Clock skew must not move lastSeenAt backwards or inflate visits
      // with a negative gap; the visit still counts.
      lastSeenAt: Math.max(prev.lastSeenAt, now),
      visits: prev.visits + 1,
    },
    isFirstRun: false,
    previousLastSeenAt: prev.lastSeenAt,
    awayMs,
  };
}

/** Record a viewed symbol, most recent first, de-duplicated and capped.
 *  Returns the same snapshot when nothing changes (no write churn). */
export function recordRecentSymbol(
  snapshot: JourneySnapshot,
  rawSymbol: unknown,
  now: number,
): JourneySnapshot {
  const symbol = sanitizeSymbol(rawSymbol);
  if (!symbol) return snapshot;
  if (snapshot.recentSymbols[0]?.symbol === symbol) return snapshot;
  return {
    ...snapshot,
    recentSymbols: [
      { symbol, at: now },
      ...snapshot.recentSymbols.filter((s) => s.symbol !== symbol),
    ].slice(0, MAX_RECENT_SYMBOLS),
  };
}

export function dismissFirstRun(snapshot: JourneySnapshot, now: number): JourneySnapshot {
  if (snapshot.firstRunDismissedAt !== null) return snapshot;
  return { ...snapshot, firstRunDismissedAt: now };
}

/** Fold a fresh status read into the snapshot. Unknown (null) fields
 *  never overwrite known ones — a failed poll must not turn a known
 *  "connected" into a false "not connected". Returns the same snapshot
 *  when nothing new is known. */
export function mergeKnownState(
  snapshot: JourneySnapshot,
  known: JourneyKnownState,
  now: number,
): JourneySnapshot {
  const prev = snapshot.lastKnown ?? UNKNOWN_KNOWN_STATE;
  const merged: JourneyKnownState = {
    connected: known.connected ?? prev.connected,
    account: known.account ?? prev.account,
    killSwitch: known.killSwitch ?? prev.killSwitch,
    aiReady: known.aiReady ?? prev.aiReady,
    liveTradingEnabled: known.liveTradingEnabled ?? prev.liveTradingEnabled,
  };
  const anyKnown = Object.values(known).some((v) => v !== null);
  if (!anyKnown) return snapshot;
  const unchanged =
    snapshot.lastKnown !== null &&
    (Object.keys(merged) as (keyof JourneyKnownState)[]).every(
      (k) => merged[k] === snapshot.lastKnown?.[k],
    );
  if (unchanged) return snapshot;
  return { ...snapshot, lastKnown: merged, lastKnownAt: now };
}

/** A count that cannot legitimately be zero (catalogue size, scanned
 *  symbols): non-positive or non-finite input is unknown, not 0. */
export function sanitizeKnownCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : null;
}

/** Render a possibly-unknown number. Unknown is "—", never "0". A real
 *  measured 0 passed in as 0 still renders "0". */
export function formatKnownNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString();
}

export function formatAway(awayMs: number | null): string | null {
  if (awayMs === null || !Number.isFinite(awayMs) || awayMs < 0) return null;
  const minutes = Math.floor(awayMs / 60_000);
  if (minutes < 2) return "Last visit was just now";
  if (minutes < 90) return `Last visit was ${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `Last visit was ${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `Last visit was ${days} day${days === 1 ? "" : "s"} ago`;
}

export type JourneyAction = { label: string; href: string; reason: string };
export type JourneyStateLine = { label: string; value: string };
export type FirstRunStep = {
  id: string;
  title: string;
  body: string;
  href: string;
  /** true = done, false = not yet, null = cannot tell yet. */
  done: boolean | null;
};

export type JourneyView = {
  phase: "checking" | "first-run" | "returning";
  headline: string;
  stateLines: JourneyStateLine[];
  nextAction: JourneyAction;
  /** Returning-visit changes; empty on first run / while checking. */
  delta: string[];
  firstRunSteps: FirstRunStep[];
  recentSymbols: RecentSymbol[];
};

function accountLabel(account: JourneyAccount | null): string {
  return account === "demo" ? "Demo account · optional" : "Real account · read-only";
}

function connectionValue(known: JourneyKnownState): string {
  if (known.connected === null) return "Checking…";
  if (!known.connected) return "Not connected";
  return `Connected — ${accountLabel(known.account)}`;
}

function deltaLines(
  previous: JourneyKnownState | null,
  current: JourneyKnownState,
  awayMs: number | null,
): string[] {
  const lines: string[] = [];
  const away = formatAway(awayMs);
  if (away) lines.push(`${away} (this browser).`);
  if (!previous) {
    lines.push("No previous state was recorded, so no change can be claimed yet.");
    return lines;
  }
  // Only fields known on BOTH visits can support a change claim.
  if (previous.connected !== null && current.connected !== null && previous.connected !== current.connected) {
    lines.push(
      current.connected
        ? `eToro is connected now (${accountLabel(current.account)}); it was not connected at your last recorded state.`
        : "eToro is not connected now; it was connected at your last recorded state. Nothing was substituted.",
    );
  } else if (
    previous.connected === true &&
    current.connected === true &&
    previous.account !== null &&
    current.account !== null &&
    previous.account !== current.account
  ) {
    lines.push(
      `Account view changed from ${accountLabel(previous.account)} to ${accountLabel(current.account)}.`,
    );
  }
  if (previous.killSwitch !== null && current.killSwitch !== null && previous.killSwitch !== current.killSwitch) {
    lines.push(
      current.killSwitch
        ? "Emergency stop (kill-switch) is ON now; it was OFF at your last recorded state. No new paper trades."
        : "Emergency stop (kill-switch) is OFF now; it was ON at your last recorded state.",
    );
  }
  if (previous.aiReady !== null && current.aiReady !== null && previous.aiReady !== current.aiReady) {
    lines.push(
      current.aiReady
        ? "Both AI checkers are ready now; at least one was not ready before."
        : "An AI checker is not ready now, so AI decisions will say NO_TRADE until it is set up.",
    );
  }
  if (lines.length === (away ? 1 : 0)) {
    lines.push("No recorded state change since your last visit — only fields known both times are compared.");
  }
  return lines;
}

export type DeriveJourneyInput = {
  /** Current snapshot, or null before local state has loaded. */
  snapshot: JourneySnapshot | null;
  isFirstRun: boolean;
  /** Pre-visit baseline for the delta (null on first run). */
  previousKnown: JourneyKnownState | null;
  awayMs: number | null;
  /** Freshest server state; null fields are unknown, never false. */
  known: JourneyKnownState;
  pathname: string | null | undefined;
  statusError?: boolean;
};

/** Derive the persistent state + next-safe-action view. Priority is
 *  safety-first: unknown state and the emergency stop outrank every
 *  convenience action, and no action here places a real order. */
export function deriveJourney(input: DeriveJourneyInput): JourneyView {
  const { snapshot, known, pathname } = input;
  const recentSymbols = snapshot?.recentSymbols ?? [];
  // First-run steps persist until dismissed — leaving and returning
  // must not silently drop the path (the delta still shows alongside).
  const firstRunComplete = recentSymbols.length > 0 && known.connected === true;
  const showFirstRun =
    snapshot !== null && snapshot.firstRunDismissedAt === null && !firstRunComplete;
  const phase: JourneyView["phase"] =
    snapshot === null ? "checking" : showFirstRun ? "first-run" : "returning";

  const stateLines: JourneyStateLine[] = [
    { label: "Connection", value: input.statusError && known.connected === null ? "Unknown — status could not be loaded" : connectionValue(known) },
    {
      label: "Emergency stop",
      value: known.killSwitch === null ? "Checking…" : known.killSwitch ? "ON — no new paper trades" : "OFF",
    },
    {
      label: "AI checkers",
      value:
        known.aiReady === null
          ? "Checking…"
          : known.aiReady
            ? "Ready — votes only, safety checks decide"
            : "Not ready — decisions say NO_TRADE",
    },
    {
      label: "Live trading",
      value:
        known.liveTradingEnabled === null
          ? "Checking…"
          : known.liveTradingEnabled
            ? "Reported ON — do not trade; check Risk"
            : "OFF — paper trading, no real orders",
    },
    {
      label: "Recent symbols",
      value:
        snapshot === null
          ? "Checking…"
          : recentSymbols.length > 0
            ? recentSymbols.map((s) => s.symbol).join(", ")
            : "None recorded yet",
    },
  ];

  const currentSymbol = symbolFromPathname(pathname);
  const resume = recentSymbols.find((s) => s.symbol !== currentSymbol);
  const returnTo = pathname && pathname.startsWith("/") && !pathname.startsWith("//") ? pathname : "/";

  let nextAction: JourneyAction;
  if (known.liveTradingEnabled === true) {
    nextAction = {
      label: "Review risk controls",
      href: "/risk",
      reason: "Live trading is reported ON, which this app must never do. Do not trade; check the Risk page.",
    };
  } else if (known.killSwitch === true) {
    nextAction = {
      label: "Review the emergency stop",
      href: "/risk",
      reason: "The emergency stop is ON, so no new paper trades are allowed. Review why before anything else.",
    };
  } else if (snapshot === null || known.connected === null) {
    nextAction = {
      label: "Browse markets",
      href: "/markets",
      reason: input.statusError
        ? "Connection state is unknown right now, not assumed. Browsing markets is read-only exploration while status retries."
        : "Still checking your connection and saved state. Browsing markets is safe read-only exploration meanwhile.",
    };
  } else if (!known.connected && input.isFirstRun) {
    nextAction = {
      label: "Browse markets first",
      href: "/markets",
      reason: "No account is needed to explore. Signing in with eToro is optional and read-only when you are ready.",
    };
  } else if (!known.connected) {
    nextAction = {
      label: "Sign in with eToro",
      href: `/login?returnTo=${encodeURIComponent(returnTo)}`,
      reason: "See your Real balance and trades, read-only. Demo is optional, and paper exploration works without signing in.",
    };
  } else if (known.aiReady === false) {
    nextAction = {
      label: "Read the evidence page",
      href: "/evidence",
      reason: "An AI checker is not ready, so decisions fail closed to NO_TRADE. The evidence page shows what is and is not proven.",
    };
  } else if (input.isFirstRun) {
    nextAction = {
      label: "Check your portfolio snapshot",
      href: "/portfolio",
      reason: `Confirm the ${accountLabel(known.account)} snapshot matches eToro. Anything eToro did not return shows as —, never guessed.`,
    };
  } else if (resume) {
    nextAction = {
      label: `Resume ${resume.symbol}`,
      href: `/decide/${encodeURIComponent(resume.symbol)}`,
      reason: "Pick up the last symbol you viewed: safety checks, AI votes and the paper ticket. No real money moves.",
    };
  } else {
    nextAction = {
      label: "Browse markets",
      href: "/markets",
      reason: "Pick one symbol and ask the AI about it. Paper trading only — no real orders.",
    };
  }

  const headline =
    phase === "checking"
      ? "Checking your state"
      : phase === "first-run"
        ? "Start here — three safe steps"
        : "Your state and next safe step";

  const firstRunSteps: FirstRunStep[] = showFirstRun
    ? [
        {
          id: "browse",
          title: "Browse markets",
          body: "Explore the full catalogue. No account needed, nothing is bought or sold.",
          href: "/markets",
          done: recentSymbols.length > 0 ? true : false,
        },
        {
          id: "decide",
          title: "Ask the AI about one symbol",
          body: "Read every safety check first. AI checkers vote only; a paper trade is a practice record.",
          href: resume ? `/decide/${encodeURIComponent(resume.symbol)}` : "/markets",
          done: recentSymbols.length > 0 ? true : false,
        },
        {
          id: "connect",
          title: "Optional: sign in with eToro",
          body: "Real account by default, read-only. Demo is optional. This app cannot place orders.",
          href: `/login?returnTo=${encodeURIComponent(returnTo)}`,
          done: known.connected,
        },
      ]
    : [];

  return {
    phase,
    headline,
    stateLines,
    nextAction,
    delta: !input.isFirstRun && snapshot !== null
      ? deltaLines(input.previousKnown, known, input.awayMs)
      : [],
    firstRunSteps,
    recentSymbols,
  };
}
