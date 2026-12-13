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

export function firstRunChecklist(account: Account) {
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
      body: "Balance, cash, positions and fetched-at time come straight from eToro. Anything eToro did not return shows as —, never guessed.",
    },
    {
      id: "next",
      title: "Pick one next step",
      body: "Browse markets, ask the AI about a symbol, or read the evidence page. Paper trades are practice records, separate from eToro.",
    },
  ] as const;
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
