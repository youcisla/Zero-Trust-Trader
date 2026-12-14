// Session cookie chunking.
//
// eToro access tokens can be large (many scope claims). Encrypted
// into one cookie, name=value can pass a naive 4096-byte check while
// the full Set-Cookie header (attributes + Next's percent-encoding)
// crosses the browser limit — the browser then silently drops it
// and sign-in lands on session_cookie_failed with no cookie stored.
//
// Fix: split the encrypted value across cookies of at most
// CHUNK_CHARS each. Every chunk gets the same attributes
// (HttpOnly, Secure, SameSite=Lax, Path=/). SameSite=Lax is correct
// here: the callback is a top-level GET navigation and the
// session-check hop is same-origin, so Lax cookies are sent.
// SameSite=None would expose the session to cross-site sending for
// no benefit and is deliberately not used.

export const SESSION_COOKIE = "ztt_etoro";
export const SESSION_CHUNK_CHARS = 3000;
export const MAX_SESSION_CHUNKS = 8;

export type CookiePair = { name: string; value: string };

export function sessionChunkName(index: number): string {
  return index === 0 ? SESSION_COOKIE : `${SESSION_COOKIE}_${index}`;
}

export function splitSessionCookie(value: string): CookiePair[] {
  const chunks: CookiePair[] = [];
  for (let i = 0; i * SESSION_CHUNK_CHARS < value.length; i++) {
    if (i >= MAX_SESSION_CHUNKS) throw new Error("session value too large to chunk");
    chunks.push({
      name: sessionChunkName(i),
      value: value.slice(i * SESSION_CHUNK_CHARS, (i + 1) * SESSION_CHUNK_CHARS),
    });
  }
  return chunks.length ? chunks : [{ name: SESSION_COOKIE, value: "" }];
}

/** Reassemble from a cookie list. Legacy single-cookie sessions
 *  (no chunk 1) pass through unchanged. A gap in the chunk
 *  sequence fails closed (null) rather than decrypting garbage. */
export function assembleSessionCookie(cookies: CookiePair[]): string | null {
  const byName = new Map(cookies.map((c) => [c.name, c.value]));
  const first = byName.get(SESSION_COOKIE);
  if (!first) return null;
  let joined = first;
  for (let i = 1; i < MAX_SESSION_CHUNKS; i++) {
    const part = byName.get(sessionChunkName(i));
    if (part === undefined) {
      // Gap only matters if a later chunk exists.
      for (let j = i + 1; j < MAX_SESSION_CHUNKS; j++)
        if (byName.has(sessionChunkName(j))) return null;
      break;
    }
    joined += part;
  }
  return joined;
}

export function sessionCookieNamesPresent(cookies: CookiePair[]): string[] {
  const names = new Set(cookies.map((c) => c.name));
  const present: string[] = [];
  for (let i = 0; i < MAX_SESSION_CHUNKS; i++)
    if (names.has(sessionChunkName(i))) present.push(sessionChunkName(i));
  return present;
}

export function allSessionCookieNames(): string[] {
  return Array.from({ length: MAX_SESSION_CHUNKS }, (_, i) => sessionChunkName(i));
}
