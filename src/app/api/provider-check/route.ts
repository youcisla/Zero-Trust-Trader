import { cookies } from "next/headers";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { aiSpendAllowed, juryConfigured, recordAiSpend, requireOperator } from "@/lib/guards";
import { NO_STORE, rateLimit } from "@/lib/ratelimit";
import { providerCheck } from "@/lib/provider-check";

export async function POST(req: Request) {
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers: NO_STORE });
  if (req.headers.get("origin") !== new URL(req.url).origin || req.headers.get("x-provider-check") !== "run")
    return fail(403, "Invalid request origin");
  const op = requireOperator(assembleSessionCookie((await cookies()).getAll()));
  if (!op.ok || !op.ownerConfigured) return fail(403, "Sign in with the configured owner account");
  if (!juryConfigured(process.env)) return fail(503, "Provider credentials are incomplete");
  if (!aiSpendAllowed(process.env, new Date(), 2)) return fail(429, "Daily provider budget unavailable");
  if (!rateLimit(req, "provider-check", 1, 60000).ok) return fail(429, "Wait a minute before checking again");
  recordAiSpend(2);
  return new Response(providerCheck(), { headers: { ...NO_STORE, "Content-Type": "application/x-ndjson" } });
}
