"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useUi } from "@/lib/store";

export const readKeys = new Set(["history", "quotes", "status", "portfolio", "universe", "scan", "news", "risk", "activity", "paper-trades", "ledger-evidence"]);

function createClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
    },
  });

  // Revalidate active read models on entry, focus and network recovery.
  // Never replay decisions, tickets or other commands on lifecycle events.
  for (const key of readKeys) {
    client.setQueryDefaults([key], {
      refetchOnMount: "always", refetchOnWindowFocus: "always", refetchOnReconnect: "always",
      refetchIntervalInBackground: false,
    });
  }
  return client;
}

const subscribeHydration = () => () => {};
export function useHydrated() {
  return useSyncExternalStore(subscribeHydration, () => true, () => false);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(createClient);
  const mounted = useHydrated();
  const theme = useUi((s) => s.theme);
  useEffect(() => {
    // Storage can throw (Safari private mode, blocked cookies, in-app
    // webviews) — an unguarded throw here crashed the whole app with a
    // client-side exception. Theme is cosmetic; never let it take the
    // dashboard down.
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem("ztt-theme");
    } catch {
      /* storage unavailable — fall through to the DOM class below */
    }
    if (saved === "light" || saved === "dark") {
      useUi.getState().setTheme(saved);
    } else {
      // No saved choice: the inline script already applied the OS
      // preference to <html>; sync the store to it after hydration.
      const domTheme = document.documentElement.classList.contains("dark")
        ? "dark"
        : "light";
      if (useUi.getState().theme !== domTheme) useUi.setState({ theme: domTheme });
    }
  }, []);
  useEffect(() => {
    if (!mounted || theme !== useUi.getState().theme) return;
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      window.localStorage.setItem("ztt-theme", theme);
    } catch {
      /* storage unavailable — theme still applies for this session */
    }
  }, [theme, mounted]);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
