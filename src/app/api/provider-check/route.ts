import { cookies } from "next/headers";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { aiSpendAllowed, juryConfigured, recordAiSpend, requireOperator } from "@/lib/guards";
import { NO_STORE, rateLimit } from "@/lib/ratelimit";
import { diagnosticSample, providerCheck } from "@/lib/provider-check";

export async function POST(req: Request) {
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers: NO_STORE });
  if (req.headers.get("origin") !== new URL(req.url).origin || req.headers.get("x-provider-check") !== "run")
    return fail(403, "Invalid request origin");
  const op = requireOperator(assembleSessionCookie((await cookies()).getAll()));
  if (!op.ok || !op.ownerConfigured) return fail(403, "Sign in with the configured owner account");
  if (!juryConfigured(process.env)) return fail(503, "Provider credentials are incomplete");
  if (!aiSpendAllowed(process.env, new Date(), 2)) return fail(429, "Daily provider budget unavailable");
  if (!rateLimit(req, "provider-check", 1, 60000).ok) return fail(429, "Wait a minute before checking again");
  const ticker = new URL(req.url).searchParams.get("ticker") ?? "SPY";
  const sample = await diagnosticSample(undefined, undefined, ticker);
  if (!sample || req.signal.aborted) return fail(503, "Choose a listed USD instrument with complete, recent daily history. No AI calls made.");
  // Another request may have spent the budget while market data was loading.
  const now = new Date();
  if (!aiSpendAllowed(process.env, now, 2)) return fail(429, "Daily provider budget unavailable");
  recordAiSpend(2, now);
  return new Response(providerCheck(sample), { headers: { ...NO_STORE, "Content-Type": "application/x-ndjson" } });
}
