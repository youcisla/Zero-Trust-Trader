import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { EvidenceClient } from "./EvidenceClient";

export const metadata: Metadata = pageMetadata({
  title: "Evidence — Zero-Trust Trader",
  description:
    "Measured evidence for every AI decision, sample size first. Paper trading, no real orders. Not financial advice. You can lose money.",
  path: "/evidence",
});

export default function EvidencePage() {
  return <EvidenceClient />;
}
