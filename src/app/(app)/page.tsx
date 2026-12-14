import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import Dashboard from "@/components/Dashboard";

export const metadata: Metadata = pageMetadata({
  title: "Overview — Zero-Trust Trader",
  description:
    "What changed, what needs attention, and what you can safely do next. Paper trading, no real orders. Not financial advice. You can lose money.",
  path: "/",
});

export default function OverviewPage() {
  return <Dashboard />;
}
