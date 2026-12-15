import { cookies } from "next/headers";
import { readSession } from "@/lib/crypto";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

// Self-service setup only. Never return the raw provider identity or access token.
// Setting operator privileges always requires access to the deployment environment.
export async function GET() {
  const session = readSession(assembleSessionCookie((await cookies()).getAll()));
  const headers = { ...NO_STORE, "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" };
  if (!session?.u || !/^[a-f0-9]{16}$/.test(session.u))
    return Response.json({ error: "sign_in_required" }, { status: 401, headers });

  const owner = process.env.OWNER_ETORO_SUB?.trim();
  return Response.json(owner
    ? { configured: true, operator: owner === session.u }
    : { configured: false, fingerprint: session.u }, { headers });
}
