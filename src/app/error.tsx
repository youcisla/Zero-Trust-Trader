"use client";

// Recoverable error boundary. A stale shell after a deploy can ask for
// JS chunks that no longer exist (ChunkLoadError) — that used to surface
// as Next.js's bare "Application error" page. Now: chunk failures reload
// once automatically (guarded, no loop); anything else shows a plain
// message with a reload button. No account data is shown here.
import { useEffect } from "react";
import {
  RELOAD_GUARD_KEY,
  isChunkLoadError,
  reportClientError,
  shouldAutoReload,
} from "@/lib/client-errors";

export default function ErrorPage({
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
    reportClientError(error, "route");
    if (!chunkError) return;
    let last: number | null = null;
    try {
      const raw = window.sessionStorage.getItem(RELOAD_GUARD_KEY);
      last = raw === null ? null : Number(raw);
    } catch {
      /* storage blocked — still reload once via the in-memory path below */
    }
    if (!shouldAutoReload(error, last, Date.now())) return;
    try {
      window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      /* ignore — reload anyway, the guard is best-effort */
    }
    window.location.reload();
  }, [error, chunkError]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col items-start justify-center gap-4 px-4">
      <h1 className="text-2xl font-semibold tracking-tight">
        {chunkError ? "A new version was deployed" : "Something went wrong"}
      </h1>
      <p className="text-sm text-muted-foreground">
        {chunkError
          ? "This page was loaded from the previous version, so part of it could not be found. Reloading gets the current version — your sign-in and account choice are kept."
          : "The page hit an unexpected error. Reloading usually fixes it. No orders were placed — this app never places real orders."}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          onClick={() => window.location.reload()}
        >
          Reload the page
        </button>
        <button
          type="button"
          className="min-h-11 rounded-md border border-input px-4 text-sm"
          onClick={() => reset()}
        >
          Try again without reloading
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        Not financial advice. You can lose money.
      </p>
    </main>
  );
}
