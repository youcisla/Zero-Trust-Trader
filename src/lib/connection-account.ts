import type { StatusResponse } from "./client";
import { isAccount, type Account } from "./account";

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
