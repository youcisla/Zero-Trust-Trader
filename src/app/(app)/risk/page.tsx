import type { Metadata } from "next";
import { RiskClient } from "./RiskClient";

export const metadata: Metadata = {
  title: "Risk & audit — Zero-Trust Trader",
  description:
    "Emergency stop (kill-switch), loss limits, activity audit log and setup checklist. Demo/paper only. Not financial advice. You can lose money.",
};

export default function RiskPage() {
  return <RiskClient />;
}
