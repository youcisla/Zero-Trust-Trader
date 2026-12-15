// Client-side API helpers. All data comes from the Next.js Route Handlers;
// nothing is invented on the client. Errors are surfaced, not hidden.

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init });
  // A proxy/platform error page is HTML, not JSON — res.json() throwing
  // here would mask the real HTTP status behind a parse error.
  const json = (await res.json().catch(() => ({}))) as T & {
    error?: string; message?: string; account?: string;
    fallback_account?: string; fallback_note?: string;
  };
  if (!res.ok) {
    const err = new Error(json.message ?? json.error ?? `HTTP ${res.status}`) as Error & {
      status?: number; code?: string; account?: string;
      fallback_account?: string; fallback_note?: string;
    };
    err.status = res.status;
    err.code = json.error;
    err.account = json.account;
    err.fallback_account = json.fallback_account;
    err.fallback_note = json.fallback_note;
    throw err;
  }
  return json as T;
}

export type StatusResponse = {
  app: string;
  mode: string;
  account?: "real" | "demo" | null;
  connection_account?: "real" | "demo" | null;
  account_default?: string;
  account_label?: string | null;
  trading_mode: string;
  live_trading_enabled: boolean;
  connected: boolean;
  session_expires_at?: string | null;
  configured: Record<string, boolean>;
  ai: { main: string; premium: string; note: string };
  risk: {
    dailyLossLimitPct: number;
    maxPositionEur: number;
    maxPositionPct: number;
    killSwitch: boolean;
    killSwitchReason: string;
  };
  disclaimer: string;
  health?: { status: string; checked_at: string };
  readiness?: { ready: boolean; reasons: string[]; blockers: string[]; degraded: string[]; checks: Record<string, boolean>; note: string };
};

export type ScanResponse = {
  status: string;
  mode: string;
  top: import("./types").ScanRow[];
  bottom: import("./types").ScanRow[];
  rows: import("./types").ScanRow[];
  n: number;
  scanned?: number; requested?: number; universe_total?: number;
  counts?: Record<string, number>; source?: string;
  as_of: string;
  deepseek_configured: boolean;
  jev_configured: boolean;
};

export type StrategiesResponse = {
  strategies: import("./types").Strategy[];
  default_id: string;
  research: string;
};

export type NewsResponse = import("./types").NewsResult & { as_of: string; note: string; headlines_considered?: number; duplicates_removed?: number; stale_excluded?: number; undated_excluded?: number; future_dated_excluded?: number; max_headline_age_hours?: number };

export type HistoryResponse = {
  ticker: string;
  timeframe: string;
  points: import("./types").HistoryPoint[];
  candles: import("./types").OhlcPoint[];
  candles_error: string | null;
  n: number;
  scanned?: number; requested?: number; universe_total?: number;
  counts?: Record<string, number>; source?: string;
  as_of: string;
  price_as_of?: string | null;
  currency?: string | null;
  coverage?: {
    source: string; range: string; interval: string; bars: number;
    first_bar: string | null; last_bar: string | null;
    gaps_dropped: number; adjusted_close_available: boolean; note: string;
  };
  polling_note?: string;
};

export type PortfolioResponse = {
  mode: string;
  account: string;
  portfolio: unknown;
  summary: import("./portfolio").PortfolioSummary;
  fetched_at?: string;
  warnings?: string[];
  source?: string;
  note?: string;
  aggregate?: unknown;
  age_seconds?: number | null;
  stale?: boolean;
  stale_after_seconds?: number;
  snapshot_at?: string | null;
  snapshot_age_seconds?: number | null;
  snapshot_stale?: boolean | null;
};
export type UniverseResponse = {
  total: number; page: number; pages: number; scanned: number; scanned_of: number;
  universe_total: number; counts: Record<string, number>;
  items: import("./types").ScanRow[]; as_of: string; source: string; note: string;
};
