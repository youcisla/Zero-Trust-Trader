// Production always uses PostgreSQL. Redis is a legacy development option
// only when PostgreSQL is absent. Never seed a missing SQL row.
import { database } from "./database";
import type { PoolClient } from "pg";
import { resolveLedgerStoreConfig } from "./ledger";
import { state } from "./state";
import type { RiskState } from "./types";

export const RISK_KEY = "ztt:risk:v1";

export type RiskLoad = {
  revision?: string;
  risk: RiskState;
  durability: "durable" | "ephemeral" | "unavailable";
  /** True when a BUY may be issued on this risk state. */
  buyAllowed: boolean;
  note: string;
};

export function validateRiskState(v: unknown): RiskState | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const num = (x: unknown, lo: number, hi: number) =>
    typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi ? x : null;
  const daily = num(r.dailyLossLimitPct, 0.5, 20);
  const maxEur = num(r.maxPositionEur, 1, 500);
  const maxPct = num(r.maxPositionPct, 0.1, 100);
  if (daily === null || maxEur === null || maxPct === null) return null;
  if (typeof r.killSwitch !== "boolean") return null;
  return {
    dailyLossLimitPct: daily,
    maxPositionEur: maxEur,
    maxPositionPct: maxPct,
    killSwitch: r.killSwitch,
    killSwitchReason: typeof r.killSwitchReason === "string" ? r.killSwitchReason.slice(0, 200) : "",
  };
}

export function ephemeralResearchAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ALLOW_EPHEMERAL_PAPER_RESEARCH === "1";
}

type FetchFn = typeof fetch;

async function redisCmd(
  url: string, token: string, args: (string | number)[], fetchFn: FetchFn,
): Promise<unknown> {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
  const j = (await res.json().catch(() => null)) as { result?: unknown; error?: string } | null;
  if (!j || j.error) throw new Error("Upstash error");
  return j.result;
}

/** P1-2 TOCTOU recheck: a BUY computed over seconds of provider/AI
 *  calls must be vetoed if risk state turned adverse meanwhile. */
export function riskRecheckVeto(
  amountEur: number,
  fresh: RiskLoad,
  assessed?: RiskLoad["risk"],
): { vetoed: boolean; detail: string } {
  if (fresh.risk.killSwitch)
    return { vetoed: true, detail: "Kill-switch was enabled while this decision was computing — BUY vetoed on recheck." };
  if (!fresh.buyAllowed)
    return { vetoed: true, detail: `Risk state no longer permits BUY on recheck (${fresh.durability}) — BUY vetoed.` };
  if (!Number.isFinite(amountEur) || amountEur <= 0 || !Number.isFinite(fresh.risk.maxPositionEur) || amountEur > fresh.risk.maxPositionEur)
    return { vetoed: true, detail: "Max position limit was lowered below this amount while computing — BUY vetoed on recheck." };
  // The concentration calculation includes prior holdings. Comparing
  // just the new amount against the EUR limit cannot revalidate it.
  if (assessed && (fresh.risk.maxPositionPct !== assessed.maxPositionPct ||
      fresh.risk.dailyLossLimitPct !== assessed.dailyLossLimitPct))
    return { vetoed: true, detail: "Risk percentages changed during assessment. BUY vetoed pending a new decision." };
  return { vetoed: false, detail: "Risk recheck passed." };
}

function stopped(): RiskLoad {
  return {
    risk: { ...state.risk, killSwitch: true, killSwitchReason: "Risk storage unavailable" },
    durability: "unavailable", buyAllowed: false,
    note: "Could not verify risk settings. Trading is blocked until storage recovers.",
  };
}

export async function loadRiskState(
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: FetchFn = fetch,
  transaction?: PoolClient,
): Promise<RiskLoad> {
  const config = resolveLedgerStoreConfig(env);
  if (env.ZTT_PRACTICE_DATABASE_URL) {
    try {
      // Hold the shared row lock through the practice journal commit.
      const sql = `SELECT revision::text, daily_loss_limit_pct::float8 AS "dailyLossLimitPct",
        max_position_eur::float8 AS "maxPositionEur", max_position_pct::float8 AS "maxPositionPct",
        kill_switch AS "killSwitch", reason AS "killSwitchReason"
        FROM public.ztt_risk_state WHERE singleton` + (transaction ? " FOR SHARE" : "");
      const { rows } = await (transaction ?? database()).query(sql);
      const risk = validateRiskState(rows[0]);
      if (rows.length !== 1 || !risk || typeof rows[0].killSwitchReason !== "string" ||
          !/^[1-9][0-9]*$/.test(rows[0].revision)) return stopped();
      return { risk, revision: rows[0].revision, durability: "durable", buyAllowed: true,
        note: "Risk settings verified in PostgreSQL. The kill-switch persists across restarts." };
    } catch { return stopped(); }
  }
  if (env.VERCEL_ENV === "production" || (config.kind === "ephemeral" && config.config_error)) return stopped();
  if (config.kind !== "durable") {
    const allowed = ephemeralResearchAllowed(env);
    return {
      risk: state.risk,
      durability: "ephemeral",
      buyAllowed: allowed,
      note: allowed
        ? "Risk state is per-instance memory (non-durable) and ALLOW_EPHEMERAL_PAPER_RESEARCH=1 explicitly permits paper BUY research on it. The kill-switch resets on cold start."
        : "Risk state is per-instance memory (non-durable): the kill-switch resets on cold start, so BUY verdicts are blocked (risk_state_not_durable) until durable storage is provisioned or ALLOW_EPHEMERAL_PAPER_RESEARCH=1 is set for paper research.",
    };
  }
  try {
    let raw = await redisCmd(config.url, config.token, ["GET", RISK_KEY], fetchFn);
    if (raw == null) {
      // Nothing stored yet: seed ATOMICALLY with SET NX, then re-GET.
      // A plain SET could overwrite a kill-switch another instance
      // just wrote (race), and a swallowed seed error must never be
      // reported as durable/buyAllowed (P1-2): any seed failure falls
      // into the catch below = unavailable, fail closed.
      const seed = validateRiskState(state.risk) ?? {
        dailyLossLimitPct: 3, maxPositionEur: 50, maxPositionPct: 5,
        killSwitch: false, killSwitchReason: "",
      };
      await redisCmd(config.url, config.token, ["SET", RISK_KEY, JSON.stringify(seed), "NX"], fetchFn);
      raw = await redisCmd(config.url, config.token, ["GET", RISK_KEY], fetchFn);
      if (raw == null) throw new Error("risk seed did not persist");
    }
    const parsed = validateRiskState(JSON.parse(String(raw)));
    if (!parsed) throw new Error("stored risk state invalid");
    state.risk = parsed; // keep the in-memory mirror in sync
    return {
      risk: parsed, durability: "durable", buyAllowed: true,
      note: "Risk state loaded from durable storage (Upstash/KV); kill-switch survives cold starts.",
    };
  } catch {
    // Fail closed: unknown kill-switch state = trading stopped.
    return {
      risk: { ...state.risk, killSwitch: true, killSwitchReason: "risk state unavailable (durable store unreachable) — fail closed" },
      durability: "unavailable",
      buyAllowed: false,
      note: "Durable risk store is configured but unreachable or invalid — kill-switch treated as ON (fail closed).",
    };
  }
}

export async function saveRiskState(
  risk: RiskState,
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: FetchFn = fetch,
  revision?: string,
): Promise<{ durability: "durable" | "ephemeral"; ok: boolean; error?: string }> {
  const config = resolveLedgerStoreConfig(env);
  if (env.ZTT_PRACTICE_DATABASE_URL) {
    const failure = { durability: "durable" as const, ok: false };
    if (!revision || !validateRiskState(risk)) return failure;
    try {
      const result = await database().query(`UPDATE public.ztt_risk_state SET
        daily_loss_limit_pct=$1, max_position_eur=$2, max_position_pct=$3,
        kill_switch=$4, reason=$5, revision=revision+1, updated_at=now()
        WHERE singleton AND revision=$6`,
        [risk.dailyLossLimitPct, risk.maxPositionEur, risk.maxPositionPct,
          risk.killSwitch, risk.killSwitchReason, revision]);
      return { durability: "durable", ok: result.rowCount === 1 };
    } catch { return failure; }
  }
  if (env.VERCEL_ENV === "production" || (config.kind === "ephemeral" && config.config_error))
    return { durability: "durable", ok: false };
  if (config.kind !== "durable") {
    state.risk = risk; // ephemeral: memory IS the store
    return { durability: "ephemeral", ok: true };
  }
  try {
    await redisCmd(config.url, config.token, ["SET", RISK_KEY, JSON.stringify(risk)], fetchFn);
    // Mirror only AFTER the durable write succeeds (P1-2): mutating
    // first would let a failed write (e.g. kill-switch ON) appear
    // applied on this instance while durable state says otherwise.
    state.risk = risk;
    return { durability: "durable", ok: true };
  } catch (e) {
    void e; return { durability: "durable", ok: false, error: "durable risk write failed (raw error not exposed)" };
  }
}

/** Strict risk-update validation (RISK-04): unknown fields, wrong
 *  types, NaN and out-of-range values are a 400, never silently
 *  ignored with a 200. Returns the patch or an error message. */
export function validateRiskUpdate(
  body: unknown,
): { ok: true; patch: Partial<RiskState> } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return { ok: false, error: "body must be a JSON object" };
  const b = body as Record<string, unknown>;
  const allowed = new Set(["kill_switch", "reason", "daily_loss_limit_pct", "max_position_eur", "max_position_pct"]);
  for (const k of Object.keys(b))
    if (!allowed.has(k)) return { ok: false, error: `unknown field: ${k}` };
  if (Object.keys(b).length === 0) return { ok: false, error: "no fields to update" };
  const patch: Partial<RiskState> = {};
  if ("kill_switch" in b) {
    if (typeof b.kill_switch !== "boolean") return { ok: false, error: "kill_switch must be a boolean" };
    patch.killSwitch = b.kill_switch;
    if (b.reason !== undefined && typeof b.reason !== "string")
      return { ok: false, error: "reason must be a string" };
    patch.killSwitchReason = b.kill_switch ? String(b.reason ?? "").slice(0, 200) : "";
  } else if ("reason" in b) {
    return { ok: false, error: "reason is only accepted with kill_switch" };
  }
  const numField = (key: string, lo: number, hi: number, apply: (n: number) => void) => {
    if (!(key in b)) return null;
    const v = b[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi)
      return `${key} must be a finite number between ${lo} and ${hi}`;
    apply(v);
    return null;
  };
  const err =
    numField("daily_loss_limit_pct", 0.5, 20, (n) => (patch.dailyLossLimitPct = n)) ??
    numField("max_position_eur", 1, 500, (n) => (patch.maxPositionEur = n)) ??
    numField("max_position_pct", 0.1, 100, (n) => (patch.maxPositionPct = n));
  if (err) return { ok: false, error: err };
  return { ok: true, patch };
}
