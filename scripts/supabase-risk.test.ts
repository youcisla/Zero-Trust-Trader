import assert from "node:assert/strict";
import { test } from "node:test";
import type { PoolClient } from "pg";
import { loadRiskState, saveRiskState, riskRecheckVeto } from "../src/lib/risk-store.ts";

const env = { VERCEL_ENV: "production", ZTT_PRACTICE_DATABASE_URL: "stub" } as NodeJS.ProcessEnv;
const row = { dailyLossLimitPct: 3, maxPositionEur: 50, maxPositionPct: 5,
  killSwitch: true, killSwitchReason: "stop", revision: "7" };
const mock = (rows: unknown[]) => ({ query: async (sql: string) => {
  assert.match(sql, /FROM public.ztt_risk_state WHERE singleton FOR SHARE/);
  return { rows };
} }) as unknown as PoolClient;

test("risk recheck locks the SQL row even when a separate ledger exists", async () => {
  const snapshot = await loadRiskState({ ...env, KV_REST_API_URL: "unused", KV_REST_API_TOKEN: "unused" },
    fetch, mock([row]));
  assert.equal(snapshot.durability, "durable");
  assert.equal(snapshot.revision, "7");
  assert.equal(riskRecheckVeto(1, snapshot).vetoed, true);
  const open = await loadRiskState(env, fetch, mock([{ ...row, killSwitch: false }]));
  assert.equal(riskRecheckVeto(51, open).vetoed, true);
  assert.equal(riskRecheckVeto(50, open).vetoed, false);
  assert.equal((await saveRiskState(open.risk, env)).ok, false);
});

test("production never fails over to memory or Redis when PostgreSQL is unavailable", async () => {
  for (const rows of [[], [row, row], [{...row, maxPositionEur: 501}], [{...row, revision: null}],
    [{...row, killSwitch: "false"}]]) {
    const snapshot = await loadRiskState(env, fetch, mock(rows));
    assert.equal(snapshot.durability, "unavailable");
    assert.equal(snapshot.risk.killSwitch, true);
    assert.equal(snapshot.buyAllowed, false);
  }
  const missing = { VERCEL_ENV: "production", ALLOW_EPHEMERAL_PAPER_RESEARCH: "1",
    KV_REST_API_URL: "unused", KV_REST_API_TOKEN: "unused" } as NodeJS.ProcessEnv;
  assert.equal((await loadRiskState(missing)).durability, "unavailable");
  assert.equal((await saveRiskState(row, missing)).ok, false);
});
