import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { RiskClient } from "./RiskClient";

export const metadata: Metadata = pageMetadata({
  title: "Risk & audit — Zero-Trust Trader",
  description:
    "Emergency stop (kill-switch), loss limits, activity audit log and setup checklist. Paper trading, no real orders. Not financial advice. You can lose money.",
  path: "/risk",
});

export default function RiskPage() {
  return <RiskClient />;
}
