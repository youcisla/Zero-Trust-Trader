import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { getLedgerStore } from "@/lib/ledger";
import { restoreLedgerBackup } from "@/lib/ledger-backup";
import { originAllowed, requireOperator } from "@/lib/guards";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Ledger backup restore (REL-06): POST { backup, mode?, confirmation? }.
// Dry-run by default — mode must be exactly "apply" to write, and an
// apply additionally needs the checksum-bound confirmation the
// dry-run returned for that exact envelope (src/lib/ledger-backup.ts).
//
// Owner-gated, stricter than export: a connected session is not
// enough and CRON_SECRET is never accepted (no unattended restore) —
// OWNER_ETORO_SUB must be configured and the session must be that
// owner, for dry-run too (it reads the existing ledger). Apply is
// insert-only/idempotent and refuses an ephemeral store; nothing is
// ever overwritten or deleted. The receipt is the audit artifact —
// the owner saves it with the backup; there is no durable audit log
// yet, and this route does not pretend otherwise.

/** Bounded upload: a max-size envelope (5,000 decisions + 20,000
 *  outcomes) is a few MB of JSON; 32 MiB is generous headroom while
 *  still refusing an unbounded body. The platform may reject smaller
 *  payloads first — a backup too large to post needs a chunked
 *  restore path, which does not exist yet (labelled, not hidden). */
const MAX_RESTORE_BODY_BYTES = 32 * 1024 * 1024;

/** Read the body with the cap enforced on the actual stream, so a
 *  missing/lying content-length cannot buffer an unbounded upload. */
async function readBodyCapped(req: Request): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_RESTORE_BODY_BYTES) return null;
  if (!req.body) {
    const text = await req.text();
    return new TextEncoder().encode(text).length > MAX_RESTORE_BODY_BYTES ? null : text;
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESTORE_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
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

export async function POST(req: Request) {
  const rl = rateLimit(req, "ledger-restore", 5);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: `Too many requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  if (!originAllowed(req))
    return NextResponse.json({ error: "bad_origin" }, { status: 403, headers: NO_STORE });
  const jar = await cookies();
  const op = requireOperator(assembleSessionCookie(jar.getAll()));
  if (!op.ok)
    return NextResponse.json({ error: op.error, message: op.message }, { status: op.status, headers: NO_STORE });
  if (!op.ownerConfigured)
    return NextResponse.json(
      {
        error: "owner_not_configured",
        message:
          "Restore is disabled until OWNER_ETORO_SUB is configured: a merely-connected session must not restore evidence. Set it in Vercel, redeploy, then dry-run first. Nothing was written.",
      },
      { status: 503, headers: NO_STORE },
    );
  if (!(req.headers.get("content-type") ?? "").toLowerCase().includes("application/json"))
    return NextResponse.json(
      { error: "unsupported_media_type", message: "POST application/json: { backup, mode?, confirmation? }." },
      { status: 415, headers: NO_STORE },
    );
  const text = await readBodyCapped(req);
  if (text === null)
    return NextResponse.json(
      { error: "body_too_large", message: `Restore body exceeds ${MAX_RESTORE_BODY_BYTES} bytes. Nothing was written.` },
      { status: 413, headers: NO_STORE },
    );
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json(
      { error: "bad_json", message: "Body must be JSON: { backup, mode?, confirmation? }. Nothing was written." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return NextResponse.json(
      { error: "bad_body", message: "Body must be an object: { backup, mode?, confirmation? }. Nothing was written." },
      { status: 400, headers: NO_STORE },
    );
  const rec = body as Record<string, unknown>;
  const unknownKeys = Object.keys(rec).filter((k) => !["backup", "mode", "confirmation"].includes(k));
  if (unknownKeys.length > 0 || !("backup" in rec))
    return NextResponse.json(
      {
        error: "bad_body",
        message: `Body must be exactly { backup, mode?, confirmation? }${unknownKeys.length ? ` (unknown key(s): ${unknownKeys.join(", ")})` : ""}. Nothing was written.`,
      },
      { status: 400, headers: NO_STORE },
    );
  if (rec.mode !== undefined && rec.mode !== "dry_run" && rec.mode !== "apply")
    return NextResponse.json(
      { error: "bad_mode", message: "mode must be \"dry_run\" (default) or \"apply\". Nothing was written." },
      { status: 400, headers: NO_STORE },
    );
  if (rec.confirmation !== undefined && typeof rec.confirmation !== "string")
    return NextResponse.json(
      { error: "bad_confirmation", message: "confirmation must be the apply_confirmation string from the dry-run. Nothing was written." },
      { status: 400, headers: NO_STORE },
    );

  const store = getLedgerStore();
  const receipt = await restoreLedgerBackup({
    backup: rec.backup,
    store,
    mode: rec.mode === "apply" ? "apply" : "dry_run",
    confirmation: rec.confirmation as string | undefined,
  });
  // Dry-run ok / apply verified: 200. Refused or blocked before any
  // write: 422. Partial apply or failed verification: 502 (rows
  // already inserted stay; re-applying the same backup resumes).
  const status = receipt.ok ? 200 : receipt.write_attempted ? 502 : 422;
  return NextResponse.json(
    { ...receipt, store: store.health() },
    { status, headers: NO_STORE },
  );
}
