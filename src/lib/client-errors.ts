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

// ---------------------------------------------------------- OBS-05 beacon
// Client errors were invisible: boundaries rendered, nothing reported.
// Reports are bounded and sanitised twice — here before sending, and
// again server-side in /api/client-errors (never trust the client).
// Deliberately NOT sent: stack traces (they embed URLs/tokens), query
// strings, cookies, user agent, account/session data, free-form fields.

export const CLIENT_ERROR_ENDPOINT = "/api/client-errors";
export const MAX_CLIENT_ERROR_BYTES = 2048;
export const MAX_CLIENT_ERROR_MESSAGE = 200;
export const MAX_CLIENT_ERROR_NAME = 60;
export const MAX_CLIENT_ERROR_PATH = 120;
export const MAX_REPORTS_PER_SESSION = 5;
export const REPORT_DEDUPE_WINDOW_MS = 60_000;

export type ClientErrorBoundary = "route" | "global";
export type ClientErrorKind = "chunk_load" | "render";

export type ClientErrorReport = {
  kind: ClientErrorKind;
  boundary: ClientErrorBoundary;
  /** Sanitised error name, e.g. "TypeError". Never a raw stack. */
  name: string;
  /** Sanitised, truncated message. */
  message: string;
  /** Next.js error digest when present (opaque id, charset-checked). */
  digest: string | null;
  /** Pathname only — no query string or fragment, ever. */
  path: string;
};

const EMAIL_SHAPE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Credential-shaped substrings. Patterns only — no example values here.
const CREDENTIAL_SHAPE =
  /(Bearer\s+\S+|sk-[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})/gi;
// key=value / key: value pairs whose key smells like a credential.
const CREDENTIAL_PAIR =
  /\b(token|secret|password|passwd|api[_-]?key|authorization|cookie|session|code|state)\s*[:=]\s*\S+/gi;
// Any URL: keep nothing of it — query strings carry codes/tokens and
// paths can carry ids. The report's own `path` field is separate.
const URL_SHAPE = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
// Long opaque blobs (hex/base64-ish) are ids or tokens, not prose.
const OPAQUE_BLOB = /\b[A-Za-z0-9_-]{32,}\b/g;

/** Scrub PII/credential shapes out of free text and bound its length. */
export function sanitizeClientErrorText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(URL_SHAPE, "[url]")
    .replace(CREDENTIAL_SHAPE, "[redacted]")
    .replace(CREDENTIAL_PAIR, "$1=[redacted]")
    .replace(EMAIL_SHAPE, "[redacted-email]")
    .replace(OPAQUE_BLOB, "[redacted]")
    // Control chars (incl. CRLF) would forge extra log lines.
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}

// A segment after one of these labels is a credential/id by position,
// however short it is ("/reset/<code>", "/invite/<code>").
const SENSITIVE_PATH_LABELS = new Set([
  "reset", "token", "verify", "verification", "confirm", "confirmation",
  "invite", "invitation", "auth", "callback", "session", "password",
  "magic", "otp", "code", "key", "secret", "account", "accounts", "user",
  "users", "profile", "activate", "recovery", "unlock", "unsubscribe",
  "share", "shared", "private",
]);

function isSensitivePathSegment(segment: string, previous: string): boolean {
  if (!segment) return false;
  let prevDecoded = previous;
  try { prevDecoded = decodeURIComponent(previous); } catch { /* raw */ }
  if (SENSITIVE_PATH_LABELS.has(prevDecoded.toLowerCase())) return true;
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Malformed percent-encoding: judge the raw segment.
  }
  // Email-shaped, credential pair, matrix params, encoded separators.
  if (decoded.includes("@") || decoded.includes(";") || decoded.includes("/"))
    return true;
  if (/(?:token|secret|password|passwd|session|code|key|auth|otp|signature|sig)=/i.test(decoded))
    return true;
  // Long segments are ids/tokens/slugs we do not need; known app
  // routes and tickers are far shorter than this.
  if (segment.length >= 20) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(decoded))
    return true; // UUID
  if (/^[0-9a-f]{12,}$/i.test(decoded)) return true; // hex id/token
  if (/^\d{8,}$/.test(decoded)) return true; // numeric account/user id
  // Opaque mixed alphanumeric (hyphenated slugs stay readable), JWT-ish
  // dotted blobs, and long mixed-case blobs are tokens, not route names.
  if (decoded.length >= 12 && /[A-Za-z]/.test(decoded) && /\d/.test(decoded) &&
      !decoded.includes("-"))
    return true;
  if (decoded.length >= 20 && (decoded.match(/\./g) ?? []).length >= 2) return true;
  if (decoded.length >= 16 && /[a-z]/.test(decoded) && /[A-Z]/.test(decoded) &&
      !decoded.includes("-"))
    return true;
  return false;
}

/** Replace token/id-shaped path segments with "[redacted]", keeping
 *  ordinary route names and tickers ("/decide/AAPL") readable. Shared
 *  with the CSP report sanitiser, whose URLs carry the same risk. */
export function redactSensitivePathSegments(pathname: string): string {
  const segments = pathname.split("/");
  return segments
    .map((seg, i) => (isSensitivePathSegment(seg, segments[i - 1] ?? "") ? "[redacted]" : seg))
    .join("/");
}

/** Pathname only, charset- and length-bounded; anything else is "/".
 *  Token/id-shaped segments are replaced (see above). */
export function sanitizeClientErrorPath(value: unknown): string {
  if (typeof value !== "string") return "/";
  const pathname = value.split(/[?#]/, 1)[0];
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return "/";
  if (!/^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/]*$/.test(pathname)) return "/";
  const safe = redactSensitivePathSegments(pathname);
  return safe.length > MAX_CLIENT_ERROR_PATH
    ? safe.slice(0, MAX_CLIENT_ERROR_PATH)
    : safe;
}

function sanitizeDigest(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const d = value.trim();
  // Next digests are short numeric/hex ids; anything else is dropped,
  // never truncated into a plausible-looking id.
  return /^[A-Za-z0-9]{1,64}$/.test(d) ? d : null;
}

function errorField(error: unknown, key: "name" | "message" | "digest"): unknown {
  if (error && typeof error === "object" && key in error)
    return (error as Record<string, unknown>)[key];
  return key === "message" && typeof error === "string" ? error : undefined;
}

/** Build the bounded report an error boundary sends. Pure. */
export function buildClientErrorReport(
  error: unknown,
  opts: { boundary: ClientErrorBoundary; path?: unknown },
): ClientErrorReport {
  return {
    kind: isChunkLoadError(error) ? "chunk_load" : "render",
    boundary: opts.boundary,
    name:
      sanitizeClientErrorText(errorField(error, "name"), MAX_CLIENT_ERROR_NAME) ||
      "Error",
    message:
      sanitizeClientErrorText(
        errorField(error, "message"),
        MAX_CLIENT_ERROR_MESSAGE,
      ) || "Unknown client error",
    digest: sanitizeDigest(errorField(error, "digest")),
    path: sanitizeClientErrorPath(opts.path),
  };
}

/** Server-side validation of an untrusted report body. Allowlisted
 *  fields only, every string re-sanitised; null when the shape is not
 *  a report at all. Extra fields are dropped, not echoed or logged. */
export function parseClientErrorReport(value: unknown): ClientErrorReport | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (r.kind !== "chunk_load" && r.kind !== "render") return null;
  if (r.boundary !== "route" && r.boundary !== "global") return null;
  if (typeof r.name !== "string" || typeof r.message !== "string") return null;
  return {
    kind: r.kind,
    boundary: r.boundary,
    name: sanitizeClientErrorText(r.name, MAX_CLIENT_ERROR_NAME) || "Error",
    message:
      sanitizeClientErrorText(r.message, MAX_CLIENT_ERROR_MESSAGE) ||
      "Unknown client error",
    digest: sanitizeDigest(r.digest),
    path: sanitizeClientErrorPath(r.path),
  };
}

/** The beacon/fetch sender posts application/json only. Anything else
 *  (e.g. a cross-site form's text/plain) is not our client: reject it
 *  before reading the body. Parameters such as charset are allowed. */
export function isAcceptedClientErrorContentType(value: string | null): boolean {
  if (!value) return false;
  return value.split(";")[0].trim().toLowerCase() === "application/json";
}

/** Read a report body with the byte cap enforced on the actual stream,
 *  before any parsing: a missing/lying content-length or a chunked
 *  upload cannot make the server buffer an unbounded body first and
 *  check later. Returns null when the cap is exceeded (the stream is
 *  cancelled as soon as it is); read errors propagate to the caller. */
export async function readClientErrorBodyCapped(req: Request): Promise<string | null> {
  const declaredRaw = req.headers.get("content-length");
  const declared = declaredRaw === null ? NaN : Number(declaredRaw);
  if (Number.isFinite(declared) && declared > MAX_CLIENT_ERROR_BYTES) return null;
  if (!req.body) {
    const text = await req.text();
    return new TextEncoder().encode(text).length > MAX_CLIENT_ERROR_BYTES ? null : text;
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_CLIENT_ERROR_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export type ClientErrorSender = (report: ClientErrorReport) => void;

/** Reporter with session caps: identical reports deduped for a window
 *  and a hard per-session maximum, so a render loop cannot flood the
 *  endpoint (the server rate-limits independently). Never throws. */
export function createClientErrorReporter(
  send: ClientErrorSender,
  now: () => number = Date.now,
): (error: unknown, boundary: ClientErrorBoundary, path?: unknown) => boolean {
  const seen = new Map<string, number>();
  let sent = 0;
  return (error, boundary, path) => {
    try {
      if (sent >= MAX_REPORTS_PER_SESSION) return false;
      const report = buildClientErrorReport(error, { boundary, path });
      const signature = `${report.kind}|${report.boundary}|${report.name}|${report.message}|${report.path}`;
      const t = now();
      const last = seen.get(signature);
      if (last !== undefined && t - last < REPORT_DEDUPE_WINDOW_MS) return false;
      seen.set(signature, t);
      if (seen.size > MAX_REPORTS_PER_SESSION * 2) {
        for (const [k, v] of seen) if (t - v >= REPORT_DEDUPE_WINDOW_MS) seen.delete(k);
      }
      sent += 1;
      send(report);
      return true;
    } catch {
      return false; // reporting must never break the error page itself
    }
  };
}

function beaconSend(report: ClientErrorReport): void {
  const body = JSON.stringify(report);
  if (body.length > MAX_CLIENT_ERROR_BYTES) return;
  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    // sendBeacon survives the chunk-error auto-reload that follows.
    if (navigator.sendBeacon(CLIENT_ERROR_ENDPOINT, new Blob([body], { type: "application/json" })))
      return;
  }
  if (typeof fetch === "function") {
    void fetch(CLIENT_ERROR_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => {});
  }
}

const defaultReporter = createClientErrorReporter(beaconSend);

/** Fire-and-forget report from an error boundary. Pathname only. */
export function reportClientError(error: unknown, boundary: ClientErrorBoundary): void {
  const path =
    typeof window !== "undefined" ? window.location.pathname : undefined;
  defaultReporter(error, boundary, path);
}
