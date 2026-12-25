// Shared types for Zero-Trust Trader (Next.js rewrite, v6).
// Every number shown in the UI comes from one of these shapes, or is
// honestly labelled "not configured" / "stale" / "unknown".

export type GateStatus = "pass" | "fail" | "not_applicable" | "not_run" | "unknown";

/** `name/passed/detail` are the original UI contract (unchanged).
 *  The structured fields are additive: N/A is distinct from fail in
 *  `status` even though `passed` stays true for not-applicable gates
 *  so existing rendering keeps working. */
export type Gate = {
  name: string;
  passed: boolean;
  detail: string;
  id?: string;
  applicable?: boolean;
  status?: GateStatus;
  value?: number | null;
  threshold?: number | null;
  plain?: string;
};

export type ScanRow = {
  ticker: string;
  label: string;
  category?: string;
  tags?: string[];
  risk?: string | null;
  source?: string;
  available?: boolean;
  error?: string | null;
  price: number | null;
  ret12mPct: number | null;
  ret1mPct: number | null;
  momentumPct: number | null;
  above200d: boolean | null;
};

export type HistoryPoint = { t: string; v: number };

export type NewsItem = {
  title: string;
  link: string;
  pubDate: string;
  via: string;
};

export type NewsResult = {
  query: string;
  items: NewsItem[];
  total: number;
  sentimentScore: number;
  sentiment_score?: number; // API snake_case alias — accept both
  pos: number;
  neg: number;
  sources: { source: string; n: number; error: string | null }[];
};

export type Fundamentals = {
  ticker: string;
  source: string;
  status: "pass" | "fail" | "unknown";
  reason?: string;
  roePct?: number | null;
  profitMarginPct?: number | null;
  debtEquity?: number | null;
  pass: boolean;
};

export type StrategyScore = { key: string; label: string; score: number };

export type Strategy = {
  id: string;
  name: string;
  family: string;
  universe: string;
  description: string;
  total: number;
  breakdown: StrategyScore[];
  evidence: string;
  failureModes: string;
  costNote: string;
};

export type AgentTraceStep = {
  agent: string;
  verdict: string;
  detail: string;
  evidence?: Record<string, unknown>;
  ts: string;
};

export type Decision = {
  ticker: string;
  decision: "BUY" | "NO_TRADE";
  decisionPlain?: string;
  decision_plain?: string; // API snake_case — accept both
  gates: Gate[];
  reasons: string[];
  deepseek: Record<string, unknown>;
  jev: Record<string, unknown>;
  trace: AgentTraceStep[];
  ts: string;
  researchNote: string;
  note: string;
  // Additive ledger fields (measurement ledger core). Optional so older
  // payloads / fixtures still type-check.
  category?: string;
  amount_eur?: number;
  plain_reasons?: string[];
  counterfactuals?: {
    gates_only: "BUY" | "NO_TRADE";
    gates_deepseek: "BUY" | "NO_TRADE";
    gates_jev: "BUY" | "NO_TRADE";
  };
  cost?: unknown;
  ledger?: {
    id: string | null;
    status: "recorded" | "failed" | "duplicate";
    durability: "durable" | "ephemeral";
    instance_id?: string;
    note: string;
  };
};

export type PaperTrade = {
  id: string;
  ts: string;
  mode: "paper";
  ticker: string;
  side: "buy" | "sell";
  amountEur: number;
  price?: number | null;
  /** Last market price when recorded, from the price source and never from the
   *  request: in the instrument's currency, and in EUR. */
  marketPrice?: number | null;
  marketPriceEur?: number | null;
  /** Sells only: the buys this closes, at entry value, and the net result
   *  after estimated costs. Absent on sells recorded before 2026-12-25. */
  closes?: { id: string; eur: number }[];
  realizedEur?: number | null;
  stopPct?: number | null;
  targetPct?: number | null;
  estimatedRoundTripCostEur: number | null;
  costLabel?: string;
  anonymous?: boolean;
  idempotencyKey?: string;
  note?: string;
};

export type RiskState = {
  dailyLossLimitPct: number;
  maxPositionEur: number;
  maxPositionPct: number;
  killSwitch: boolean;
  killSwitchReason: string;
};

export type ActivityEntry = {
  ts: string;
  kind: string;
  message: string;
  detail?: unknown;
};

export type OhlcPoint = {
  time: number; // unix seconds, ascending, unique
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  /** Split/dividend-adjusted close when the source returns it, else null. */
  adjustedClose?: number | null;
};
