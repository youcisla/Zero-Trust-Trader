import type { Metadata } from "next";
import { EvidenceClient } from "./EvidenceClient";

export const metadata: Metadata = {
  title: "Evidence — Zero-Trust Trader",
  description:
    "Measured evidence for every AI decision, sample size first. Paper trading, no real orders. Not financial advice. You can lose money.",
};

export default function EvidencePage() {
  return <EvidenceClient />;
}
