"use client";

// OAuth error landing: callback redirects to /login?error=<code>.
// The portal itself is unchanged; this banner explains the failure in
// plain language above it. Read via window.location (no Suspense trap).
import { useEffect, useState } from "react";
import { CONNECT_ERRORS } from "@/components/connect-errors";
import { ErrorBanner } from "@/components/ui/states";

export function ConnectErrorBanner() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const error = q.get("error");
    if (!error) return;
    setMsg(CONNECT_ERRORS[error] ?? "Connecting to eToro failed. Please try again.");
    // Remove only the error code; returnTo/account must survive for the
    // portal's reconnect attempt.
    q.delete("error");
    const qs = q.toString();
    window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
  }, []);
  if (!msg) return null;
  return <ErrorBanner message={msg} className="mb-4 w-full" />;
}
