// Which eToro account the app views. Real is the default on connection
// (read-only portfolio view); Demo stays an explicit, optional choice.
// Neither choice enables orders: this app places no real orders.

export type Account = "real" | "demo";

export const DEFAULT_ACCOUNT: Account = "real";

export function isAccount(value: unknown): value is Account {
  return value === "real" || value === "demo";
}

/** Parse an untrusted account value. Anything unrecognised falls back to
 *  the Real default — never silently to Demo data labelled as Real, and
 *  never the other way round: the returned value is what gets fetched
 *  and what the UI labels. */
export function parseAccount(value: unknown): Account {
  return isAccount(value) ? value : DEFAULT_ACCOUNT;
}

export function accountLabel(account: Account): string {
  return account === "real" ? "Real account · read-only" : "Demo account · optional";
}

export function accountShortLabel(account: Account): string {
  return account === "real" ? "Real" : "Demo";
}

/** The other account, offered as an explicit fallback when a read fails. */
export function fallbackAccount(account: Account): Account {
  return account === "real" ? "demo" : "real";
}
