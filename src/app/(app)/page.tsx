import type { Metadata } from "next";
import Dashboard from "@/components/Dashboard";

export const metadata: Metadata = {
  title: "Overview — Zero-Trust Trader",
  description:
    "What changed, what needs attention, and what you can safely do next. Paper trading, no real orders. Not financial advice. You can lose money.",
};

export default function OverviewPage() {
  return <Dashboard />;
}
