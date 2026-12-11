import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function fmtPct(v: number, digits = 1): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export function fmtEur(v: number): string {
  return `€${v.toFixed(2)}`;
}

const TICKER_RE = /^[A-Z0-9.\-^=]{1,12}$/;
export function validTicker(t: string): boolean {
  return TICKER_RE.test(t.trim().toUpperCase());
}
