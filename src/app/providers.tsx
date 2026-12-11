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
    const saved = typeof window !== "undefined" ? window.localStorage.getItem("ztt-theme") : null;
    if (saved === "light" || saved === "dark") useUi.getState().setTheme(saved);
  }, []);
  useEffect(() => {
    if (!mounted) return;
    document.documentElement.classList.toggle("dark", theme === "dark");
    window.localStorage.setItem("ztt-theme", theme);
  }, [theme, mounted]);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
