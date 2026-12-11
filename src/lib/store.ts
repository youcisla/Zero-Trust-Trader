import { create } from "zustand";

export type Account = "demo" | "real";
export type Timeframe = "1D" | "1W" | "1M" | "1Y" | "ALL";

type UiState = {
  theme: "dark" | "light";
  setTheme: (t: "dark" | "light") => void;
  account: Account;
  setAccount: (a: Account) => void;
  ticker: string;
  setTicker: (t: string) => void;
  timeframe: Timeframe;
  setTimeframe: (t: Timeframe) => void;
  strategyId: string | null;
  setStrategyId: (id: string | null) => void;
  liveFeed: { ts: string; killSwitch: boolean; paperTrades: number } | null;
  setLiveFeed: (f: UiState["liveFeed"]) => void;
};

export const useUi = create<UiState>()((set) => ({
  theme: "dark",
  setTheme: (theme) => set({ theme }),
  account: "demo",
  setAccount: (account) => set({ account }),
  ticker: "USO",
  setTicker: (ticker) => set({ ticker }),
  timeframe: "1Y",
  setTimeframe: (timeframe) => set({ timeframe }),
  strategyId: null,
  setStrategyId: (strategyId) => set({ strategyId }),
  liveFeed: null,
  setLiveFeed: (liveFeed) => set({ liveFeed }),
}));
