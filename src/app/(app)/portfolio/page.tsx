import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { PortfolioClient } from "./PortfolioClient";

export const metadata: Metadata = pageMetadata({
  title: "Portfolio — Zero-Trust Trader",
  description:
    "Your eToro Real balance, positions and trades, read-only by default. Demo is optional. Paper trading — no real orders. Not financial advice. You can lose money.",
  path: "/portfolio",
});

export default function PortfolioPage() {
  return <PortfolioClient />;
}
