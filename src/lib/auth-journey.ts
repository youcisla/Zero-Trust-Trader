// Auth journey contract (2026-12-13 redesign).
// Research synthesis: guest value first, one primary connect action,
// pre-consent can/cannot, provider-hosted login, callback landing that
// confirms mode, first-run checklist, expiry/disconnect recovery.
// Real is the default read-only account; Demo is optional; paper trading
// places no real orders. Nothing here enables live trading.
import type { Account } from "./account";

export const AUTH_STEPS = [
  {
    id: "choose",
    title: "Choose the account to view",
    body: "Real account by default, read-only. Demo is optional virtual money.",
  },
  {
    id: "approve",
    title: "Approve on eToro",
    body: "You sign in on eToro's own page. This app never sees your password.",
  },
  {
    id: "land",
    title: "Land on your portfolio",
    body: "Balance, positions and trades, labelled Real or Demo. No orders are placed.",
  },
] as const;

export const CONNECT_CAN = [
  "Read your Real balance, positions and trades (Demo only if you choose it)",
  "Show paper-trading decisions beside your account, clearly separated",
  "Disconnect and revoke the token at eToro from this app",
] as const;

export const CONNECT_CANNOT = [
  "Place, modify or close a Real order",
  "Withdraw money or create an eToro account",
  "See or store your eToro password",
] as const;

const RETURN_PREFIXES = ["/markets", "/decide/", "/portfolio", "/evidence", "/risk"];

/** Validate an internal return path. Anything else falls back to the
 *  portfolio landing — never an open redirect, never /login or /api. */
export function validateReturnTo(raw: string | null | undefined): string {
  if (!raw) return "/portfolio";
  let path = raw.trim();
  try {
    path = decodeURIComponent(path);
  } catch {
    return "/portfolio";
  }
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    path.includes("://") ||
    /[\u0000-\u001f]/.test(path)
  ) {
    return "/portfolio";
  }
  // Normalise dot-segments BEFORE validating: /decide/../api/... must
  // be judged as /api/..., not by its un-normalised prefix.
  let url: URL;
  try {
    url = new URL(path, "https://ztt.invalid");
  } catch {
    return "/portfolio";
  }
  const pathname = url.pathname;
  const allowed =
    pathname === "/" ||
    (pathname.startsWith("/decide/") && pathname.length > "/decide/".length) ||
    RETURN_PREFIXES.some(
      (prefix) =>
        pathname === prefix.replace(/\/$/, "") ||
        pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`),
    );
  if (!allowed) return "/portfolio";
  const params = new URLSearchParams(url.search);
  params.delete("connected");
  params.delete("account");
  params.delete("error");
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function connectedLanding(account: Account, returnTo?: string | null): string {
  const target = validateReturnTo(returnTo);
  const sep = target.includes("?") ? "&" : "?";
  return `${target}${sep}connected=1&account=${account}`;
}

export type JourneyState =
  | "guest"
  | "checking"
  | "connected-real"
  | "connected-demo"
  | "expired-or-error";

export function journeyState(
  connected: boolean | undefined,
  account: Account | null | undefined,
): JourneyState {
  if (connected === undefined) return "checking";
  if (!connected) return "guest";
  return account === "demo" ? "connected-demo" : "connected-real";
}

export function firstRunChecklist(
  account: Account,
  opts?: { expiresLabel?: string | null },
) {
  return [
    {
      id: "mode",
      title:
        account === "real"
          ? "You are viewing your Real account, read-only"
          : "You are viewing the optional Demo account",
      body:
        account === "real"
          ? "This app cannot place orders. A Real trade is always a manual ticket in eToro itself."
          : "Virtual money on eToro. Your Real account is the default in the toggle.",
    },
    {
      id: "snapshot",
      title: "Check the snapshot matches eToro",
      body: "Balance, cash, positions and fetched-at time come straight from eToro. Anything eToro did not return shows as —. The app does not guess it.",
    },
    {
      id: "next",
      title: "Pick one next step",
      body: "Browse markets, ask the AI about a symbol, or read the evidence page. Paper trades are practice records, separate from eToro.",
    },
    {
      id: "session",
      title: opts?.expiresLabel
        ? `Session expires ${opts.expiresLabel}`
        : "Session lasts about 1 hour",
      body: "Expiry only ends this read-only view. Your eToro positions do not change and nothing is traded. Reconnecting returns you to the page you were on. Disconnect revokes the token at eToro.",
    },
  ] as const;
}

// ---------------------------------------------------------------------------
// Auth receipt state machine (Sprint 7, UX-12 slice).
//
// One pure derivation for every login/auth surface, so the portal, the
// first-run checklist and any future header agree on what state the
// session is in. The server session (connectionAccount) is authoritative;
// the UI toggle (selectedAccount) is only a view choice and a mismatch is
// surfaced, never silently reset or relabelled. Expiry is a state with a
// recovery action, not just a clock time. Nothing here enables trading.

export const EXPIRING_SOON_MS = 5 * 60_000;

export type AuthReceiptState =
  | "checking"
  | "setup-incomplete"
  | "guest"
  | "connect-failed"
  | "connected-real"
  | "connected-demo"
  | "expiring-soon"
  | "expired";

export type AuthReceiptInput = {
  /** undefined while the status check is still in flight. */
  connected?: boolean;
  /** Account stored in the server session — authoritative when present. */
  connectionAccount?: Account | null;
  /** Account chosen in the UI toggle — a view choice, not the session. */
  selectedAccount?: Account | null;
  sessionExpiresAt?: string | null;
  needsSetup?: boolean;
  /** Stable connect error code (e.g. etoro_token_expired), never raw text. */
  errorCode?: string | null;
  returnTo?: string | null;
};

export type AuthReceipt = {
  state: AuthReceiptState;
  headline: string;
  detail: string;
  /** Authoritative connected account, or null when there is no session. */
  account: Account | null;
  selectedAccount: Account | null;
  /** Connected account and UI toggle disagree — must be shown, not hidden. */
  accountMismatch: boolean;
  /** Valid expiry instant, or null when unknown (never invented). */
  expiresAtIso: string | null;
  minutesRemaining: number | null;
  recovery: {
    action: "wait" | "finish-setup" | "connect" | "reconnect" | "none";
    label: string;
    /** Internal, returnTo-validated href, or null when no link applies. */
    href: string | null;
  };
};

function recoveryHref(account: Account, returnTo?: string | null): string {
  return `/login?account=${account}&returnTo=${encodeURIComponent(validateReturnTo(returnTo))}`;
}

export function authReceipt(input: AuthReceiptInput, nowMs = Date.now()): AuthReceipt {
  const selectedAccount = input.selectedAccount ?? null;
  const expiresMs = input.sessionExpiresAt ? Date.parse(input.sessionExpiresAt) : NaN;
  const expiresAtIso = Number.isFinite(expiresMs) ? new Date(expiresMs).toISOString() : null;
  const minutesRemaining =
    expiresAtIso && expiresMs > nowMs ? Math.ceil((expiresMs - nowMs) / 60_000) : null;
  const base = { selectedAccount, expiresAtIso, minutesRemaining };

  if (input.connected === undefined) {
    return {
      ...base, state: "checking", account: null, accountMismatch: false,
      headline: "Checking your eToro connection…",
      detail: "No claim is made about your account until the check returns.",
      recovery: { action: "wait", label: "Checking…", href: null },
    };
  }

  const account: Account | null = input.connected
    ? (input.connectionAccount ?? "real")
    : null;
  const accountMismatch = Boolean(
    account && selectedAccount && account !== selectedAccount,
  );
  const mismatchNote = accountMismatch
    ? ` You are connected as ${account === "real" ? "Real" : "Demo"} but the view toggle says ${selectedAccount === "real" ? "Real" : "Demo"} — align the toggle before trusting any label.`
    : "";

  // Expiry beats a stale "connected" poll and a token-expired error code:
  // both mean the read-only view has ended and reconnecting is the fix.
  const expiredByClock = expiresAtIso !== null && expiresMs <= nowMs;
  if (expiredByClock || input.errorCode === "etoro_token_expired") {
    const recoveryAccount = account ?? input.connectionAccount ?? selectedAccount ?? "real";
    return {
      ...base, state: "expired", account, accountMismatch,
      minutesRemaining: null,
      headline: "Your eToro session has expired",
      detail:
        "Expiry only ends this read-only view. Your eToro positions do not change and nothing was traded. Reconnect to return to the page you were on." +
        mismatchNote,
      recovery: {
        action: "reconnect",
        label: `Reconnect ${recoveryAccount === "real" ? "Real" : "Demo"}, read-only`,
        href: recoveryHref(recoveryAccount, input.returnTo),
      },
    };
  }

  if (input.connected && account) {
    const label = account === "real" ? "Real account · read-only" : "Demo account · optional";
    if (expiresAtIso && expiresMs - nowMs <= EXPIRING_SOON_MS) {
      return {
        ...base, state: "expiring-soon", account, accountMismatch,
        headline: `Connected — ${label}, expiring soon`,
        detail:
          `This session ends in about ${minutesRemaining} minute${minutesRemaining === 1 ? "" : "s"}. Reconnect now to keep the read-only view, or let it expire. Positions do not change either way and nothing is traded.` +
          mismatchNote,
        recovery: {
          action: "reconnect",
          label: `Reconnect ${account === "real" ? "Real" : "Demo"} now, read-only`,
          href: recoveryHref(account, input.returnTo),
        },
      };
    }
    return {
      ...base,
      state: account === "real" ? "connected-real" : "connected-demo",
      account, accountMismatch,
      headline: `Connected — ${label}`,
      detail:
        (expiresAtIso
          ? "Paper trading in this app places no real orders."
          : "Session expiry time is unknown, so none is shown. Paper trading in this app places no real orders.") +
        mismatchNote,
      recovery: { action: "none", label: "Continue", href: validateReturnTo(input.returnTo) },
    };
  }

  if (input.needsSetup) {
    return {
      ...base, state: "setup-incomplete", account: null, accountMismatch: false,
      headline: "eToro sign-in is not configured yet",
      detail:
        "The site owner needs to finish the eToro app setup before sign-in can start. You can still explore the dashboard in paper mode. No real orders are placed.",
      recovery: { action: "finish-setup", label: "Explore in paper mode", href: "/" },
    };
  }

  if (input.errorCode) {
    const recoveryAccount = selectedAccount ?? "real";
    return {
      ...base, state: "connect-failed", account: null, accountMismatch: false,
      headline: "Connecting to eToro did not complete",
      detail: "Nothing was connected and nothing was traded. You can try connecting again.",
      recovery: {
        action: "connect",
        label: `Try connecting ${recoveryAccount === "real" ? "Real" : "Demo"} again, read-only`,
        href: recoveryHref(recoveryAccount, input.returnTo),
      },
    };
  }

  const guestAccount = selectedAccount ?? "real";
  return {
    ...base, state: "guest", account: null, accountMismatch: false,
    headline: "Not connected",
    detail:
      "Connect eToro to see your Real balance, positions and trades here, read-only. Demo is optional. Paper trading in this app places no real orders.",
    recovery: {
      action: "connect",
      label: `Sign in with eToro (${guestAccount === "real" ? "Real" : "Demo"}, read-only)`,
      href: recoveryHref(guestAccount, input.returnTo),
    },
  };
}

/** Operator-only scope warning. It is instructions for whoever created the
 *  eToro app behind this deployment, not for a guest deciding whether to
 *  connect — showing it to every visitor is confusing copy at the exact
 *  trust moment. Gate: only once setup is incomplete (the operator is
 *  configuring the deployment) or a session is connected (the labelled
 *  single-operator assumption in guards.ts). Guests on a configured
 *  deployment never see it. */
export const OPERATOR_SCOPE_WARNING =
  "If you created the eToro app behind this deployment: sign-in currently requests openid only. Asking for the exact read scopes broke sign-in when the registration did not contain those names, so do not narrow the registration yet. First add or confirm these exact names in the Builders Portal: openid, etoro-public:trade.real:read, etoro-public:trade.demo:read and etoro-public:market-data:read. Keep proof of that. A later code change can then request them. After a live sign-in passes, remove every other scope (write, trading, withdrawal, money) and rotate the client secret. This app never uses those scopes.";

export function showOperatorScopeWarning(input: {
  connected?: boolean;
  needsSetup?: boolean;
}): boolean {
  return input.needsSetup === true || input.connected === true;
}

/** Honest freshness label: polling is not streaming, delayed is not live. */
export function freshnessLabel(asOfIso: string | null | undefined, nowMs = Date.now()): string {
  if (!asOfIso) return "Freshness unknown";
  const t = Date.parse(asOfIso);
  if (!Number.isFinite(t)) return "Freshness unknown";
  const ageSec = Math.max(0, Math.round((nowMs - t) / 1000));
  if (ageSec < 5) return "Updated just now · polling";
  if (ageSec < 90) return `Updated ${ageSec}s ago · polling`;
  const ageMin = Math.round(ageSec / 60);
  if (ageMin < 90) return `Updated ${ageMin}m ago · delayed/cached`;
  return `Updated ${Math.round(ageMin / 60)}h ago · stale`;
}

/** Session-storage marker set just before redirecting to eToro. If the
 *  user lands back on /login still unconnected, sign-in did not finish.
 *  That covers the silent case where eToro refuses the authorize
 *  request and never calls back, so no error code ever reaches us. */
export const SIGN_IN_ATTEMPT_KEY = "ztt-signin-started-at";
export const SIGN_IN_ATTEMPT_WINDOW_MS = 30 * 60 * 1000;

export function signInDidNotFinish(input: {
  startedAtMs: number | null | undefined;
  nowMs: number;
  connected: boolean | undefined;
}): boolean {
  if (input.connected !== false) return false;
  const started = input.startedAtMs;
  if (typeof started !== "number" || !Number.isFinite(started)) return false;
  const age = input.nowMs - started;
  return age >= 0 && age <= SIGN_IN_ATTEMPT_WINDOW_MS;
}
