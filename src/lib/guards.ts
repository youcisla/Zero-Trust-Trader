// Shared mutation / abuse guards (SEC-01/05/06, ARCH-02/18).
// Pure helpers so routes stay thin and every rule is unit-testable.
import { readSession, type SessionPayload } from "./crypto";

/** CSRF defence in depth: a browser mutation must be same-origin.
 *  No Origin header (curl / server-to-server) is allowed — the session
 *  cookie is SameSite=Lax, so a cross-site POST would not carry it;
 *  a present-but-foreign Origin is always rejected. */
export function originAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
}

export type OperatorCheck =
  | { ok: true; session: SessionPayload; ownerConfigured: boolean }
  | { ok: false; status: 401 | 403; error: string; message: string };

/** Operator authorization (SEC-01). A connected eToro session is
 *  necessary but, when OWNER_ETORO_SUB is set, not sufficient: the
 *  session subject must match the owner. When unset we keep the
 *  single-operator assumption explicit instead of pretending any
 *  connected account is the owner. */
export function requireOperator(
  sessionCookie: string | undefined | null,
  env: NodeJS.ProcessEnv = process.env,
): OperatorCheck {
  const session = readSession(sessionCookie);
  if (!session)
    return { ok: false, status: 401, error: "not_connected", message: "Sign in with eToro at /login first." };
  const owner = env.OWNER_ETORO_SUB?.trim();
  if (owner && session.u !== owner)
    return {
      ok: false, status: 403, error: "not_owner",
      message: "This action is limited to the configured owner account.",
    };
  return { ok: true, session, ownerConfigured: Boolean(owner) };
}

export const SINGLE_OPERATOR_NOTE =
  "OWNER_ETORO_SUB is not set: any connected eToro session is treated as the operator (single-operator assumption). Set OWNER_ETORO_SUB to restrict mutations to the owner.";

// ---------------------------------------------------------- decision dedupe
type CachedDecision = { at: number; body: Record<string, unknown> };
const decisionCache = new Map<string, CachedDecision>();
export const DECISION_DEDUPE_WINDOW_MS = 15 * 60_000;

/** Idempotency key: client header wins; otherwise symbol + amount +
 *  UTC date + risk fingerprint, so flipping the kill-switch or a limit
 *  always produces a fresh decision instead of a stale cached BUY. */
export function decisionDedupeKey(input: {
  clientKey?: string | null;
  ticker: string;
  amountEur: number;
  riskFingerprint: string;
  now?: Date;
}): string {
  const client = input.clientKey?.trim();
  if (client) return `client:${client.slice(0, 128)}:${input.ticker}`;
  const day = (input.now ?? new Date()).toISOString().slice(0, 10);
  return `auto:${input.ticker}:${input.amountEur}:${day}:${input.riskFingerprint}`;
}

export function getCachedDecision(key: string, now = Date.now()): Record<string, unknown> | null {
  const hit = decisionCache.get(key);
  if (!hit) return null;
  if (now - hit.at > DECISION_DEDUPE_WINDOW_MS) {
    decisionCache.delete(key);
    return null;
  }
  return hit.body;
}

export function putCachedDecision(key: string, body: Record<string, unknown>, now = Date.now()): void {
  if (decisionCache.size >= 500) {
    for (const [k, v] of decisionCache) {
      if (now - v.at > DECISION_DEDUPE_WINDOW_MS) decisionCache.delete(k);
    }
    if (decisionCache.size >= 500) decisionCache.clear();
  }
  decisionCache.set(key, { at: now, body });
}

export function resetDecisionCacheForTests(): void {
  decisionCache.clear();
  aiSpendDay = "";
  aiSpendCount = 0;
}

// ---------------------------------------------------------- AI spend guard
let aiSpendDay = "";
let aiSpendCount = 0;

/** Per-instance daily cap on paid AI calls (both providers count).
 *  Not a billing guarantee across instances — a brake, labelled as
 *  such; the provider-side budget alert remains the real cap. */
export function aiSpendAllowed(env: NodeJS.ProcessEnv = process.env, now = new Date()): boolean {
  const cap = Number(env.AI_DAILY_CALL_CAP ?? 200);
  const limit = Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : 200;
  const day = now.toISOString().slice(0, 10);
  if (day !== aiSpendDay) {
    aiSpendDay = day;
    aiSpendCount = 0;
  }
  return aiSpendCount < limit;
}

export function recordAiSpend(n = 1, now = new Date()): number {
  const day = now.toISOString().slice(0, 10);
  if (day !== aiSpendDay) {
    aiSpendDay = day;
    aiSpendCount = 0;
  }
  aiSpendCount += n;
  return aiSpendCount;
}
