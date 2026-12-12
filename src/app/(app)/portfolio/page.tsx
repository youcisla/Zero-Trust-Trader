import type { Metadata } from "next";
import { PortfolioClient } from "./PortfolioClient";

export const metadata: Metadata = {
  title: "Portfolio — Zero-Trust Trader",
  description:
    "Your eToro Demo balance, positions and trades, read-only. Demo/paper only. Not financial advice. You can lose money.",
};

export default function PortfolioPage() {
  return <PortfolioClient />;
}
