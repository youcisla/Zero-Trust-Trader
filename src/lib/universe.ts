// Searchable instrument catalogue — generated lists, not a hard-coded handful.
// Sources/labels: symbols are Yahoo Finance symbols (the price source used
// by /api/scan, /api/history and /api/universe). eToro market-data search
// enriches portfolio instruments when a token is present; it does not
// replace this catalogue. A symbol listed here is NOT a promise that
// Yahoo/eToro returns a live price for it — unavailable symbols are
// shown as unavailable, never with an invented price.

export type Category = "forex" | "crypto" | "companies" | "etfs" | "indices" | "commodities" | "bonds";
export type Instrument = {
  symbol: string; name: string; category: Category; tags: string[]; risk: string | null;
};
export const CATEGORIES: { id: Category | "all"; label: string }[] = [
  { id: "all", label: "All" }, { id: "forex", label: "Forex" },
  { id: "crypto", label: "Crypto" }, { id: "companies", label: "Companies / shares" },
  { id: "etfs", label: "ETFs" }, { id: "indices", label: "Indices" },
  { id: "commodities", label: "Commodities" }, { id: "bonds", label: "Bonds / rates" },
];
import data from "./universe.json";

export const UNIVERSE = data as Instrument[];

export const UNIVERSE_COUNTS: Record<string, number> = UNIVERSE.reduce(
  (acc, i) => { acc[i.category] = (acc[i.category] ?? 0) + 1; acc.all = (acc.all ?? 0) + 1; return acc; },
  {} as Record<string, number>,
);

export function searchUniverse(q = "", category = "all"): Instrument[] {
  const needle = q.trim().toLowerCase();
  return UNIVERSE.filter((i) =>
    (category === "all" || i.category === category) &&
    (!needle || i.symbol.toLowerCase().includes(needle) ||
      i.name.toLowerCase().includes(needle) ||
      i.tags.some((t) => t.toLowerCase().includes(needle))));
}

export function findInstrument(symbol: string): Instrument | null {
  return UNIVERSE.find((i) => i.symbol.toUpperCase() === symbol.toUpperCase()) ?? null;
}
