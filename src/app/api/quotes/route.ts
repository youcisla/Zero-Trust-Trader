import { quoteSymbols, watchQuotes } from "@/lib/quotes";
import { NO_STORE, rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const rl = rateLimit(req, "quotes", 30);
  if (!rl.ok) {
    return Response.json({ error: "rate_limited" }, {
      status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) },
    });
  }
  const params = new URL(req.url).searchParams;
  const symbols = quoteSymbols(params.get("symbols"));
  const window = params.get("window") ?? "1M";
  if (window !== "1D" && window !== "1M") return Response.json({ error: "bad_window" }, { status: 400, headers: NO_STORE });
  if (!symbols) return Response.json({ error: "bad_symbols" }, { status: 400, headers: NO_STORE });
  return Response.json(await watchQuotes(symbols, {}, window), { headers: NO_STORE });
}
