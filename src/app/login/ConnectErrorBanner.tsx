"use client";

// OAuth error landing: callback redirects to /login?error=<code>.
// The banner explains the failure in plain language above the portal
// and offers a real retry, keeping the account and returnTo the user
// originally chose. Read via window.location (no Suspense trap).
import { useEffect, useState } from "react";
import { CONNECT_ERRORS } from "@/components/connect-errors";
import { useEtoroConnect } from "@/components/LoginPortal";
import { friendlyError } from "@/components/format";
import { ErrorBanner } from "@/components/ui/states";
import { validateReturnTo } from "@/lib/auth-journey";
import { useUi } from "@/lib/store";

export function ConnectErrorBanner() {
  const [msg, setMsg] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState("/portfolio");
  const { connect } = useEtoroConnect(returnTo);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const error = q.get("error");
    if (!error) return;
    setMsg(CONNECT_ERRORS[error] ?? "Connecting to eToro failed. Please try again.");
    setReturnTo(validateReturnTo(q.get("returnTo")));
    const wanted = q.get("account");
    if (wanted === "real" || wanted === "demo") useUi.getState().setAccount(wanted);
    // Remove only the error code; returnTo/account must survive for the
    // portal's reconnect attempt.
    q.delete("error");
    const qs = q.toString();
    window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
  }, []);
  if (!msg) return null;
  return (
    <div className="mb-4 space-y-2">
      <ErrorBanner
        message={msg}
        onRetry={() => connect.mutate()}
        retryLabel={connect.isPending ? "Redirecting to eToro…" : "Try signing in again"}
        className="w-full"
      />
      {connect.isError && (
        <ErrorBanner
          message={`Sign-in failed: ${friendlyError(connect.error, "eToro sign-in could not be started.")} Nothing was connected and nothing was traded.`}
          onRetry={() => connect.mutate()}
          retryLabel="Try signing in again"
          className="w-full"
        />
      )}
    </div>
  );
}
