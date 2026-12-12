import { create } from "zustand";

export type Account = "demo" | "real";
export type Timeframe = "1D" | "1W" | "1M" | "1Y" | "ALL";

const ACCOUNT_KEY = "ztt-account";

type UiState = {
  theme: "dark" | "light";
  setTheme: (t: "dark" | "light") => void;
  account: Account;
  setAccount: (a: Account) => void;
  /** Restore the persisted Demo/Real choice (call from an effect, post-hydration). */
  hydrateAccount: () => void;
  ticker: string;
  setTicker: (t: string) => void;
  timeframe: Timeframe;
  setTimeframe: (t: Timeframe) => void;
  strategyId: string | null;
  setStrategyId: (id: string | null) => void;
};

// The inline theme script in layout.tsx sets the .dark class before first
// paint (saved choice, else prefers-color-scheme); mirror it here so the
// store and the DOM agree. Server render defaults to dark.
function initialTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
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
  account: "demo",
  setAccount: (account) => {
    // Persist so the Demo/Real choice survives the eToro OAuth redirect.
    try {
      window.localStorage.setItem(ACCOUNT_KEY, account);
    } catch {
      /* storage unavailable — choice still applies for this session */
    }
    set({ account });
  },
  hydrateAccount: () => {
    try {
      const saved = window.localStorage.getItem(ACCOUNT_KEY);
      if (saved === "demo" || saved === "real") set({ account: saved });
    } catch {
      /* keep the Demo default */
    }
  },
  ticker: "USO",
  setTicker: (ticker) => set({ ticker }),
  timeframe: "1Y",
  setTimeframe: (timeframe) => set({ timeframe }),
  strategyId: null,
  setStrategyId: (strategyId) => set({ strategyId }),
}));
