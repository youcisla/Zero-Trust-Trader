"use client";

import { useQuery } from "@tanstack/react-query";
import { api, type HistoryResponse } from "./client";
import type { Timeframe } from "./store";

export function useHistory(ticker: string, timeframe: Timeframe, poll = true) {
  return useQuery({
    queryKey: ["history", ticker, timeframe],
    queryFn: ({ signal }) => api<HistoryResponse>(
      `/api/history?ticker=${encodeURIComponent(ticker)}&timeframe=${timeframe}`, { signal }
    ),
    // Only the chart schedules refreshes. Other observers share its cache.
    refetchInterval: !poll ? false : timeframe === "1D" || timeframe === "1W" ? 30_000 : 60_000,
  });
}
