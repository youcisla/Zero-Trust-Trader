// Safe surfacing of provider (eToro) OAuth error codes/descriptions.
//
// Sign-in used to collapse every provider failure into one generic
// message, which made real failures (a scope the app registration
// lacks, an expired code) impossible to tell apart from a cancel.
// The code and description eToro sends back are useful, but they are
// untrusted text: they arrive on a redirect anyone can craft, and a
// provider bug could echo a credential into them. So nothing reaches
// the login page raw. A code must look like an OAuth error code, and
// a description must read like a short plain sentence with no URL,
// address, phone number, long token-like string, or secret in it.
// Anything else is dropped, never truncated into something that
// looks trustworthy. The callback sanitises before redirecting and
// the login UI sanitises again before rendering, because the query
// string on /login can be typed by anyone.

export type SafeProviderError = {
  code: string | null;
  description: string | null;
};

const CODE_RE = /^[a-z][a-z0-9_-]{1,63}$/;
// Words that have no business inside an error code we display. Note
// "token" stays allowed: invalid_token is a standard OAuth code.
const CODE_SECRET_RE = /secret|password|passwd|credential|bearer|private[_-]?key/;

export function sanitizeProviderErrorCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim();
  if (!CODE_RE.test(code) || CODE_SECRET_RE.test(code)) return null;
  return code;
}

const MAX_DESCRIPTION = 200;
// Plain sentence characters only: letters, digits, spaces, and the
// punctuation a provider message or a scope name needs. No markup,
// quotes, equals signs, or backslashes.
const DESCRIPTION_RE = /^[\p{L}\p{N}][\p{L}\p{N} .,;:()'’\-/&%+_!?]*$/u;
// Anything that could be, or point at, a secret or a way to contact
// someone other than eToro through its own site. Rejecting the whole
// description is deliberate: a partial redaction can still leak.
const DESCRIPTION_REJECT_RES: RegExp[] = [
  /https?:|www\.|javascript:|data:/i,
  // Domain-like text (etoro.com, example.co.uk, …).
  /\b[\p{L}\p{N}-]+\.(com|net|org|io|co|eu|fr|de|uk|info|site|online|app|dev)\b/iu,
  /@/, // email addresses
  /\d{4,}/, // phone numbers, account numbers, long numeric ids
  // A long unbroken word is token-shaped, not prose. Scope names and
  // error codes stay well under this.
  /[\p{L}\p{N}_-]{24,}/u,
  // JWT-shaped: three base64url segments.
  /[\p{L}\p{N}_-]{8,}\.[\p{L}\p{N}_-]{8,}\.[\p{L}\p{N}_-]{4,}/u,
  /\b(secret|password|passwd|credential|bearer|private key|api[ _-]?key|client[ _-]?secret)\b/i,
  // A labelled value, e.g. "token: abc…" or "code=…". A plain colon
  // after prose ("not allowed: scope missing") is fine.
  /\b(token|code|key|auth|session|cookie)\s*[:=]/i,
];

export function sanitizeProviderErrorDescription(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // Control characters (including newlines) mean this is not the
  // one-line description OAuth defines. Drop it rather than tidy it.
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const description = value.trim().replace(/\s+/g, " ");
  if (!description || description.length > MAX_DESCRIPTION) return null;
  if (!DESCRIPTION_RE.test(description)) return null;
  if (DESCRIPTION_REJECT_RES.some((re) => re.test(description))) return null;
  // Mostly digits is an identifier, not an explanation.
  const digits = description.replace(/\D/g, "").length;
  if (digits > description.length / 3) return null;
  return description;
}

/** Both fields sanitised together; null when neither survives. */
export function safeProviderError(
  code: unknown,
  description: unknown,
): SafeProviderError | null {
  const safe: SafeProviderError = {
    code: sanitizeProviderErrorCode(code),
    description: sanitizeProviderErrorDescription(description),
  };
  return safe.code || safe.description ? safe : null;
}

/**
 * One plain line for the login banner, e.g.
 * "eToro reported: invalid_scope. The requested scope is not allowed."
 * Returns null when there is nothing safe to show.
 */
export function providerErrorLine(code: unknown, description: unknown): string | null {
  const safe = safeProviderError(code, description);
  if (!safe) return null;
  const head = safe.code ? `eToro reported: ${safe.code}.` : "eToro reported an error.";
  if (!safe.description) return head;
  const detail = /[.!?]$/.test(safe.description) ? safe.description : `${safe.description}.`;
  return `${head} ${detail}`;
}
