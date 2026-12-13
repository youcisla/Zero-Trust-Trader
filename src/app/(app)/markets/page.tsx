import type { Metadata } from "next";
import { MarketsClient } from "./MarketsClient";

export const metadata: Metadata = {
  title: "Markets — Zero-Trust Trader",
  description:
    "Search the full catalogue: forex, crypto, companies, ETFs, indices, commodities and bonds. Paper trading, no real orders. Not financial advice. You can lose money.",
};

export default function MarketsPage() {
  return <MarketsClient />;
}
