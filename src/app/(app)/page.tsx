import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import Dashboard from "@/components/Dashboard";

export const metadata: Metadata = pageMetadata({
  title: "Trading workspace — Zero-Trust Trader",
  description:
    "Follow a watchlist, inspect market history and open a practice replay. Paper trading, no real orders. Not financial advice. You can lose money.",
  path: "/",
});

export default function OverviewPage() {
  return <Dashboard />;
}
