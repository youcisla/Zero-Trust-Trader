// In-memory per-IP rate limiting (serverless caveat: per-instance, resets
// on cold start — a quota/abuse brake, not a security boundary; a WAF or
// shared store would be the durable version). Generous limits: normal UI
// polling must never trip these; only scripted quota burn should.

const buckets = new Map<string, number[]>();
const MAX_KEYS = 5000;

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export function rateLimit(
  req: Request,
  bucket: string,
  limit: number,
  windowMs = 60_000,
): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const key = `${bucket}:${clientIp(req)}`;
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000)) };
  }
  hits.push(now);
  if (buckets.size >= MAX_KEYS && !buckets.has(key)) {
    // Bound memory: drop the oldest-inserted keys.
    for (const k of buckets.keys()) {
      buckets.delete(k);
      if (buckets.size < MAX_KEYS / 2) break;
    }
  }
  buckets.set(key, hits);
  return { ok: true, retryAfterSec: 0 };
}

export const NO_STORE = { "Cache-Control": "private, no-store" } as const;
