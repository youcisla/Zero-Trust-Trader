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
const decisionInFlight = new Map<string, Promise<Record<string, unknown> | null>>();
export const DECISION_DEDUPE_WINDOW_MS = 15 * 60_000;

/** Idempotency key. A client-supplied key is NEVER trusted on its own:
 *  it is always combined with ticker + amount + UTC date + the risk
 *  fingerprint, so reusing a key after the kill-switch (or a limit, or
 *  the amount) changes cannot replay a stale cached BUY (P1-1). */
export function decisionDedupeKey(input: {
  clientKey?: string | null;
  ticker: string;
  amountEur: number;
  riskFingerprint: string;
  now?: Date;
}): string {
  const day = (input.now ?? new Date()).toISOString().slice(0, 10);
  const scope = [input.ticker, String(input.amountEur), day, input.riskFingerprint]
    .map(encodeURIComponent).join(":");
  const client = input.clientKey?.trim();
  return client ? `client:${encodeURIComponent(client.slice(0, 128))}:${scope}` : `auto:${scope}`;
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

/** Cache a decision for dedupe. Callers must only cache a verdict that
 *  was actually recorded in the ledger — caching an unrecorded verdict
 *  would make the duplicate note ("recorded verdict returned") a lie
 *  and would suppress a retry that could record it (P1-1). */
export function putCachedDecision(key: string, body: Record<string, unknown>, now = Date.now()): void {
  if (decisionCache.size >= 500) {
    for (const [k, v] of decisionCache) {
      if (now - v.at > DECISION_DEDUPE_WINDOW_MS) decisionCache.delete(k);
    }
    if (decisionCache.size >= 500) decisionCache.clear();
  }
  decisionCache.set(key, { at: now, body });
}

export type DecisionClaim =
  | { leader: true; finish: (body: Record<string, unknown> | null) => void }
  | { leader: false; wait: Promise<Record<string, unknown> | null> };

/** In-flight lock (per instance): the first concurrent request for a
 *  dedupe key becomes leader; duplicates wait for its recorded body
 *  instead of double-spending AI / double-appending. finish(null)
 *  (leader failed or did not record) releases waiters to retry as a
 *  new leader. Cross-instance duplicates remain possible (labelled
 *  partial) — the ledger id set is the durable backstop. */
export function claimDecision(key: string): DecisionClaim {
  const existing = decisionInFlight.get(key);
  if (existing) return { leader: false, wait: existing };
  let resolve!: (body: Record<string, unknown> | null) => void;
  const wait = new Promise<Record<string, unknown> | null>((r) => { resolve = r; });
  decisionInFlight.set(key, wait);
  let done = false;
  return {
    leader: true,
    finish: (body) => {
      if (done) return;
      done = true;
      if (decisionInFlight.get(key) === wait) decisionInFlight.delete(key);
      resolve(body);
    },
  };
}

export function resetDecisionCacheForTests(): void {
  decisionCache.clear();
  decisionInFlight.clear();
  aiSpendDay = "";
  aiSpendCount = 0;
}

/** SEC-08 gate for the removed-stream snapshot: activity entries and
 *  kill-switch state are operator data. Only the operator (owner
 *  session when OWNER_ETORO_SUB is set — see requireOperator) sees
 *  them; anonymous and non-owner callers get a timestamp and an
 *  explanation only — never activity/kill-switch. */
export function gatedStreamSnapshot(
  isOperator: boolean,
  snap: { ts: string; killSwitch: boolean; paperTrades: number; activity: unknown[] },
): Record<string, unknown> {
  if (!isOperator)
    return { ts: snap.ts, note: "Snapshot details (activity, kill-switch) require the operator session." };
  return { ...snap };
}

// ---------------------------------------------------------- AI spend guard
let aiSpendDay = "";
let aiSpendCount = 0;

export type AiCapParse =
  | { ok: true; limit: number }
  | { ok: false; limit: 0; error: string };

/** Both votes are mandatory. Never spend on a partial jury. */
export function juryConfigured(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.DEEPSEEK_API_KEY?.trim() && env.OPENROUTER_API_KEY?.trim());
}

/** Parse AI_DAILY_CALL_CAP (P1-4). Unset = default 200. An explicit
 *  "0" means NO AI calls. Negative, fractional, blank or garbage
 *  values are a configuration error and fail closed (limit 0) —
 *  they must never silently become the default 200. */
export function parseAiDailyCallCap(env: NodeJS.ProcessEnv = process.env): AiCapParse {
  const raw = env.AI_DAILY_CALL_CAP;
  if (raw === undefined) return { ok: true, limit: 200 };
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(Number(trimmed)))
    return {
      ok: false, limit: 0,
      error: `AI_DAILY_CALL_CAP is set to an invalid value (${JSON.stringify(raw.slice(0, 32))}); expected a non-negative integer (0 = no AI calls). Failing closed: no AI votes until it is fixed.`,
    };
  return { ok: true, limit: Number(trimmed) };
}

/** Per-instance daily cap on paid AI calls (both providers count).
 *  Not a billing guarantee across instances — a brake, labelled as
 *  such; the provider-side budget alert remains the real cap.
 *  `needed` is the headroom the caller is about to spend (a decision
 *  spends 2: DeepSeek + Jev) — the cap is a hard ceiling, so a cap
 *  of 1 must not authorise a 2-call decision. */
export function aiSpendAllowed(env: NodeJS.ProcessEnv = process.env, now = new Date(), needed = 1): boolean {
  const cap = parseAiDailyCallCap(env);
  if (!cap.ok || cap.limit === 0) return false;
  if (!Number.isSafeInteger(needed) || needed < 1) return false;
  const day = now.toISOString().slice(0, 10);
  if (day !== aiSpendDay) {
    aiSpendDay = day;
    aiSpendCount = 0;
  }
  return aiSpendCount + needed <= cap.limit;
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
