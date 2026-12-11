// Cryptography — compatible with the FastAPI app's Fernet tokens, so
// cookies issued by the Python app still decrypt after the rewrite.
// Fernet: key = SHA-256(APP_SECRET) (32 bytes); signing key = first 16,
// encryption key = last 16. Token = 0x80 || timestamp(8 BE) || IV(16) ||
// AES-128-CBC ciphertext (PKCS7) || HMAC-SHA256(32), base64url encoded.

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function fernetKey(): Buffer {
  return createHash("sha256").update(process.env.APP_SECRET ?? "").digest();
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

export function signValue(value: string): string {
  return createHmac("sha256", process.env.APP_SECRET ?? "").update(value).digest("hex").slice(0, 32);
}

export function verifySigned(value: string, sig: string): boolean {
  const expected = signValue(value);
  if (expected.length !== sig.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest().toString("base64url");
  return { verifier, challenge };
}

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}
