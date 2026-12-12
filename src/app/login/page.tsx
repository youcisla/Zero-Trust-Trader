import type { Metadata } from "next";
import { LoginPortal } from "@/components/LoginPortal";
import { ConnectErrorBanner } from "./ConnectErrorBanner";

export const metadata: Metadata = {
  title: "Sign in — Zero-Trust Trader",
  description:
    "Sign in with eToro to see your Demo balance, positions and trades. Read-only, Demo/paper only. Not financial advice — you can lose money.",
};

export default function LoginPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <ConnectErrorBanner />
      <LoginPortal />
    </main>
  );
}
