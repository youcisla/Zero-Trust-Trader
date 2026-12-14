"use client";

// Last-resort boundary for failures in the root layout itself. Must
// render its own <html>/<body> and cannot rely on app styles or store,
// so styling is inline and storage access is fully guarded. Chunk
// failures (stale shell after a deploy) reload once, guarded.
import { useEffect } from "react";
import {
  RELOAD_GUARD_KEY,
  isChunkLoadError,
  reportClientError,
  shouldAutoReload,
} from "@/lib/client-errors";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const chunkError = isChunkLoadError(error);

  useEffect(() => {
    // OBS-05: bounded, sanitised beacon (no stack/query/account data)
    // so client errors are visible server-side. Sent before any
    // chunk-error auto-reload; sendBeacon survives the reload.
    reportClientError(error, "global");
    if (!chunkError) return;
    let last: number | null = null;
    try {
      const raw = window.sessionStorage.getItem(RELOAD_GUARD_KEY);
      last = raw === null ? null : Number(raw);
    } catch {
      /* storage blocked — reload anyway, guard is best-effort */
    }
    if (!shouldAutoReload(error, last, Date.now())) return;
    try {
      window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    window.location.reload();
  }, [error, chunkError]);

  return (
    <html lang="en">
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          margin: 0,
          padding: "2rem 1rem",
          lineHeight: 1.5,
        }}
      >
        <main style={{ maxWidth: "28rem", margin: "10dvh auto" }}>
          <h1 style={{ fontSize: "1.5rem" }}>
            {chunkError ? "A new version was deployed" : "Something went wrong"}
          </h1>
          <p>
            {chunkError
              ? "This page was loaded from the previous version, so part of it could not be found. Reloading gets the current version."
              : "The page hit an unexpected error. Reloading usually fixes it. No orders were placed. This app never places real orders."}
          </p>
          <p>
            <button
              type="button"
              style={{ minHeight: "2.75rem", padding: "0 1rem", marginRight: "0.5rem" }}
              onClick={() => window.location.reload()}
            >
              Reload the page
            </button>
            <button
              type="button"
              style={{ minHeight: "2.75rem", padding: "0 1rem" }}
              onClick={() => reset()}
            >
              Try again
            </button>
          </p>
          <p style={{ fontSize: "0.75rem", opacity: 0.75 }}>
            Not financial advice. You can lose money.
          </p>
        </main>
      </body>
    </html>
  );
}
