// Cryptography — compatible with the FastAPI app's Fernet tokens, so
// cookies issued by the Python app still decrypt after the rewrite.
// Fernet: key = SHA-256(APP_SECRET) (32 bytes); signing key = first 16,
// encryption key = last 16. Token = 0x80 || timestamp(8 BE) || IV(16) ||
// AES-128-CBC ciphertext (PKCS7) || HMAC-SHA256(32), base64url encoded.
//
// FAIL CLOSED: a missing or short APP_SECRET (< 32 chars) refuses to
// encrypt/sign — never fall back to an empty/known key. Session payloads
// carry an `exp` (unix seconds) checked on every decrypt; a payload
// without exp (pre-Round-2 cookie) is rejected — sign in again.

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const MIN_APP_SECRET_LENGTH = 32;

export function appSecretConfigured(): boolean {
  return (process.env.APP_SECRET ?? "").length >= MIN_APP_SECRET_LENGTH;
}

function appSecret(): string {
  const secret = process.env.APP_SECRET ?? "";
  if (secret.length < MIN_APP_SECRET_LENGTH) {
    throw new Error(
      `APP_SECRET is missing or shorter than ${MIN_APP_SECRET_LENGTH} characters — refusing to encrypt/sign (fail closed). Set a long random APP_SECRET in the environment.`,
    );
  }
  return secret;
}

function fernetKey(): Buffer {
  return createHash("sha256").update(appSecret()).digest();
}

export function fernetEncrypt(plain: string): string {
  const key = fernetKey();
  const signingKey = key.subarray(0, 16);
  const encKey = key.subarray(16, 32);
  const iv = randomBytes(16);
  const ts = Buffer.alloc(8);
  ts.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000)));
  const cipher = createCipheriv("aes-128-cbc", encKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const head = Buffer.concat([Buffer.from([0x80]), ts, iv, ciphertext]);
  const hmac = createHmac("sha256", signingKey).update(head).digest();
  return Buffer.concat([head, hmac]).toString("base64url");
}

export function fernetDecrypt(token: string): string {
  const key = fernetKey();
  const signingKey = key.subarray(0, 16);
  const encKey = key.subarray(16, 32);
  const raw = Buffer.from(token, "base64url");
  if (raw.length < 57 || raw[0] !== 0x80) throw new Error("bad Fernet token");
  const head = raw.subarray(0, raw.length - 32);
  const hmac = raw.subarray(raw.length - 32);
  const expected = createHmac("sha256", signingKey).update(head).digest();
  if (!timingSafeEqual(hmac, expected)) throw new Error("Fernet HMAC mismatch");
  const iv = head.subarray(9, 25);
  const ciphertext = head.subarray(25);
  const decipher = createDecipheriv("aes-128-cbc", encKey, iv);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export type SessionPayload = { t: string; u: string | null; exp: number; iat?: number; a: "real" | "demo" };

/** Decrypt + validate a session cookie value. Null on ANY problem
 *  (bad secret, bad HMAC, missing/expired exp, no token) — fail closed. */
export function readSession(cookieValue: string | undefined | null): SessionPayload | null {
  if (!cookieValue) return null;
  try {
    const payload = JSON.parse(fernetDecrypt(decodeURIComponent(cookieValue))) as Partial<SessionPayload>;
    if (typeof payload.t !== "string" || !payload.t) return null;
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    // Sessions issued before the Real-default change carry no account:
    // they read as Real, the current default. Demo is only ever an
    // explicit choice stored in the session.
    const a = (payload as { a?: unknown }).a === "demo" ? "demo" : "real";
    return { t: payload.t, u: typeof payload.u === "string" ? payload.u : null, exp: payload.exp, iat: payload.iat, a };
  } catch {
    return null;
  }
}

export function signValue(value: string): string {
  return createHmac("sha256", appSecret()).update(value).digest("hex").slice(0, 32);
}

export function verifySigned(value: string, sig: string): boolean {
  try {
    const expected = signValue(value);
    if (expected.length !== sig.length) return false;
    return timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
  } catch {
    return false; // no/short APP_SECRET: nothing verifies (fail closed)
  }
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest().toString("base64url");
  return { verifier, challenge };
}

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}
