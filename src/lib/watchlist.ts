"use client";

import { useSyncExternalStore } from "react";

const defaults = ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "BTC-USD"];
const key = "ztt-watchlist-v1";
const listeners = new Set<() => void>();
let symbols = defaults;
let initialized = false;

function hydrate() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(saved) && saved.every(s => typeof s === "string" && /^[A-Z0-9.^=-]{1,24}$/.test(s))) {
      symbols = [...new Set<string>(saved)].slice(0, 10);
    } else symbols = defaults;
  } catch { /* Keep the in-memory list when storage is disabled. */ }
}

function subscribe(listener: () => void) {
  if (!initialized) { hydrate(); initialized = true; }
  listeners.add(listener);
  const sync = (event: StorageEvent) => {
    if (event.key === key) { hydrate(); listener(); }
  };
  window.addEventListener("storage", sync);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", sync);
  };
}

function toggle(symbol: string) {
  if (symbols.includes(symbol)) symbols = symbols.filter(s => s !== symbol);
  else if (symbols.length < 10) symbols = [...symbols, symbol];
  else return;
  try { localStorage.setItem(key, JSON.stringify(symbols)); } catch { /* Session only. */ }
  for (const notify of listeners) notify();
}

export function useWatchlist() {
  return { symbols: useSyncExternalStore(subscribe, () => symbols, () => defaults), toggle };
}
