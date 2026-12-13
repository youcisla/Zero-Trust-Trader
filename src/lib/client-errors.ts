// Classify client-side failures that a plain reload can fix — most
// commonly a stale HTML shell from the previous deployment asking for
// JS chunks that no longer exist after a deploy (ChunkLoadError).
// Pure functions so the classification is unit-tested.

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === "object" && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && "message" in error
        ? String((error as { message?: unknown }).message ?? "")
        : String(error);
  const text = `${name} ${message}`;
  return (
    /ChunkLoadError/i.test(text) ||
    /Loading chunk [^\s]+ failed/i.test(text) ||
    /Failed to fetch dynamically imported module/i.test(text) ||
    /error loading dynamically imported module/i.test(text) ||
    /Importing a module script failed/i.test(text)
  );
}

export const RELOAD_GUARD_KEY = "ztt-chunk-reload-at";
export const RELOAD_GUARD_WINDOW_MS = 60_000;

/** Auto-reload at most once per window, so a genuinely broken deploy
 *  shows the recoverable error page instead of looping forever. */
export function shouldAutoReload(
  error: unknown,
  lastReloadAt: number | null,
  now: number,
): boolean {
  if (!isChunkLoadError(error)) return false;
  if (lastReloadAt === null || !Number.isFinite(lastReloadAt)) return true;
  return now - lastReloadAt > RELOAD_GUARD_WINDOW_MS;
}
