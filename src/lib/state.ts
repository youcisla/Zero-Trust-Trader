// In-memory app state (server). Vercel serverless is NOT durable storage:
// this resets between deployments / cold starts, and the paper ledger is
// the durable record. Nothing here holds real money or a live order.

import type { ActivityEntry, PaperTrade, RiskState } from "./types";
import { defaultStrategy } from "./strategies";

const g = globalThis as unknown as {
  __ztt?: {
    risk: RiskState;
    paperTrades: PaperTrade[];
    activity: ActivityEntry[];
    selectedStrategyId: string | null;
    etoroLastFetch: { ts: string; account: string; ok: boolean; detail: string } | null;
  };
};

if (!g.__ztt) {
  g.__ztt = {
    risk: {
      dailyLossLimitPct: 3.0,
      maxPositionEur: 50.0,
      maxPositionPct: 5.0,
      killSwitch: false,
      killSwitchReason: "",
    },
    paperTrades: [],
    activity: [],
    selectedStrategyId: null,
    etoroLastFetch: null,
  };
}

export const state = g.__ztt;

export function selectedStrategyId(): string {
  return state.selectedStrategyId ?? defaultStrategy().id;
}

export function logActivity(kind: string, message: string, detail?: unknown): ActivityEntry {
  const entry: ActivityEntry = { ts: new Date().toISOString(), kind, message, detail };
  state.activity.push(entry);
  if (state.activity.length > 200) state.activity.splice(0, state.activity.length - 200);
  return entry;
}
