import { create } from "zustand";

import { DEFAULT_ACCOUNT, isAccount, type Account } from "./account";
import { DEFAULT_SYMBOL, DEFAULT_TIMEFRAME } from "./chart-defaults";

export type { Account };
export type Timeframe = "1D" | "1W" | "1M" | "1Y" | "5Y" | "MAX";

// v2 key: the old key stored the former Demo default, so it is ignored.
// A fresh connection defaults to Real (read-only); Demo is opt-in.
const ACCOUNT_KEY = "ztt-account-v2";

type UiState = {
  theme: "dark" | "light";
  setTheme: (t: "dark" | "light") => void;
  account: Account;
  setAccount: (a: Account) => void;
  /** Restore the persisted Real/Demo choice (call from an effect, post-hydration). */
  hydrateAccount: () => void;
  seedAccountFromSession: (a: Account | null | undefined) => void;
  resetAccountToDefault: () => void;
  ticker: string;
  setTicker: (t: string) => void;
  timeframe: Timeframe;
  setTimeframe: (t: Timeframe) => void;
  strategyId: string | null;
  setStrategyId: (id: string | null) => void;
};

// The inline theme script in layout.tsx sets the .dark class before first
// paint (saved choice, else prefers-color-scheme). The store must still
// start as "dark" on BOTH server and first client render: reading the
// DOM class here made light-mode clients hydrate against dark-mode
// server HTML (orb colours, legend swatches), a hydration mismatch that
// can surface as a client-side application error. Providers syncs the
// store to the real theme in an effect, after hydration.
function initialTheme(): "dark" | "light" {
  return "dark";
}

export const useUi = create<UiState>()((set) => ({
  theme: initialTheme(),
  setTheme: (theme) => {
    try {
      window.localStorage.setItem("ztt-theme", theme);
    } catch {
      /* storage unavailable — theme still applies for this session */
    }
    set({ theme });
  },
  account: DEFAULT_ACCOUNT,
  setAccount: (account) => {
    // Persist so the Real/Demo choice survives the eToro OAuth redirect.
    try {
      window.localStorage.setItem(ACCOUNT_KEY, account);
    } catch {
      /* storage unavailable — choice still applies for this session */
    }
    set({ account });
  },
  seedAccountFromSession: (a) => {
    // A persisted toggle wins; otherwise the connection account seeds the
    // view so clearing localStorage cannot silently flip a Demo session
    // to Real (or the reverse).
    if (!isAccount(a)) return;
    try {
      if (window.localStorage.getItem(ACCOUNT_KEY)) return;
    } catch { /* ignore */ }
    set({ account: a });
  },
  resetAccountToDefault: () => {
    // Disconnect ends the choice: the next fresh connection defaults Real.
    try { window.localStorage.removeItem(ACCOUNT_KEY); } catch { /* ignore */ }
    set({ account: DEFAULT_ACCOUNT });
  },
  hydrateAccount: () => {
    try {
      const saved = window.localStorage.getItem(ACCOUNT_KEY);
      if (isAccount(saved)) set({ account: saved });
    } catch {
      /* keep the Real default */
    }
  },
  ticker: DEFAULT_SYMBOL,
  setTicker: (ticker) => set((s)=> s.ticker===ticker ? {ticker} : {ticker, timeframe: DEFAULT_TIMEFRAME}),
  timeframe: DEFAULT_TIMEFRAME,
  setTimeframe: (timeframe) => set({ timeframe }),
  strategyId: null,
  setStrategyId: (strategyId) => set({ strategyId }),
}));
