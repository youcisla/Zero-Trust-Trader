import type { Metadata } from "next";
import { PortfolioClient } from "./PortfolioClient";

export const metadata: Metadata = {
  title: "Portfolio — Zero-Trust Trader",
  description:
    "Your eToro Real balance, positions and trades, read-only by default. Demo is optional. Paper trading — no real orders. Not financial advice. You can lose money.",
};

export default function PortfolioPage() {
  return <PortfolioClient />;
}
