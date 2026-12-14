import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { MarketsClient } from "./MarketsClient";

export const metadata: Metadata = pageMetadata({
  title: "Markets — Zero-Trust Trader",
  description:
    "Search the full catalogue: forex, crypto, companies, ETFs, indices, commodities and bonds. Paper trading, no real orders. Not financial advice. You can lose money.",
  path: "/markets",
});

export default function MarketsPage() {
  return <MarketsClient />;
}
