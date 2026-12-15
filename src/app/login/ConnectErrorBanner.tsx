"use client";

// OAuth error landing: callback redirects to /login?error=<code>.
// The banner explains the failure in plain language above the portal
// and offers a real retry, keeping the account and returnTo the user
// originally chose. Read via window.location (no Suspense trap).
import { useEffect, useState } from "react";
import { useHydrated } from "@/app/providers";
import { CONNECT_ERRORS } from "@/components/connect-errors";
import { useEtoroConnect } from "@/components/LoginPortal";
import { friendlyError } from "@/components/format";
import { ErrorBanner } from "@/components/ui/states";
import { validateReturnTo } from "@/lib/auth-journey";
import { providerErrorLine } from "@/lib/provider-error";
import { useUi } from "@/lib/store";

export function ConnectErrorBanner() {
  return useHydrated() ? <LandingError /> : null;
}

function LandingError() {
  // Retain the callback values after the sensitive URL fields are removed.
  const [search] = useState(() => window.location.search);
  const q = new URLSearchParams(search);
  const error = q.get("error");
  const msg = error ? CONNECT_ERRORS[error] ?? "Connecting to eToro failed. Please try again." : null;
  const detail = providerErrorLine(q.get("provider_error"), q.get("provider_detail"));
  const returnTo = validateReturnTo(q.get("returnTo"));
  const { connect } = useEtoroConnect(returnTo);
  useEffect(() => {
    if (!error) return;
    const q = new URLSearchParams(search);
    const wanted = q.get("account");
    if (wanted === "real" || wanted === "demo") useUi.getState().setAccount(wanted);
    // Remove the error and provider detail; returnTo/account must
    // survive for the portal's reconnect attempt. Provider text does
    // not stay in the address bar or browser history.
    q.delete("error");
    q.delete("provider_error");
    q.delete("provider_detail");
    const qs = q.toString();
    window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
  }, [search, error]);
  if (!msg) return null;
  return (
    <div className="mb-4 space-y-2">
      <ErrorBanner
        message={
          detail ? (
            <>
              {msg}
              <span className="mt-1 block text-xs text-muted-foreground">{detail}</span>
            </>
          ) : (
            msg
          )
        }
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
