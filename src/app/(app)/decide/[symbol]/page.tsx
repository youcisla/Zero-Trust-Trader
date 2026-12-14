import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { DecideClient } from "./DecideClient";
import { DEFAULT_SYMBOL, normalizeSymbolInput } from "@/lib/chart-defaults";

// Symbols like EURUSD=X and ^FCHI arrive percent-encoded; Next decodes the
// param once. Unknown symbols still render — chart/AI fail closed with
// their existing empty states instead of a 404 for a typed ticker.
function cleanSymbol(raw: string): string {
  let s = raw;
  try {
    s = decodeURIComponent(raw);
  } catch {
    /* keep the raw segment */
  }
  return normalizeSymbolInput(s.slice(0, 32)) || DEFAULT_SYMBOL;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ symbol: string }>;
}): Promise<Metadata> {
  const { symbol } = await params;
  const clean = cleanSymbol(symbol);
  return pageMetadata({
    title: `Decide ${clean} — Zero-Trust Trader`,
    description: `Chart, safety checks, DeepSeek + Jev AI votes, news and a paper ticket for ${clean}. Paper trading, no real orders. Not financial advice. You can lose money.`,
    path: `/decide/${encodeURIComponent(clean)}`,
  });
}

export default async function DecidePage({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const { symbol } = await params;
  return <DecideClient symbol={cleanSymbol(symbol)} />;
}
