"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useUi } from "@/lib/store";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
  },
});

export function Providers({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const theme = useUi((s) => s.theme);
  useEffect(() => {
    setMounted(true);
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
    if (!mounted) return;
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      window.localStorage.setItem("ztt-theme", theme);
    } catch {
      /* storage unavailable — theme still applies for this session */
    }
  }, [theme, mounted]);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
