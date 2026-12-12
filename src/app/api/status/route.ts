import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { state } from "@/lib/state";
import { appSecretConfigured, readSession } from "@/lib/crypto";
import { NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET() {
  const jar = await cookies();
  return NextResponse.json(
    {
      app: "Zero-Trust Trader v6 (Next.js)",
      mode: "demo",
      trading_mode: "paper-only",
      live_trading_enabled: false,
      live_trading_note:
        "Live/Real trading is NOT enabled. Live orders are manual tickets only — nothing here places a Real order.",
      connected: readSession(jar.get("ztt_etoro")?.value) != null,
      configured: {
        etoro_client: Boolean(process.env.ETORO_CLIENT_ID),
        etoro_redirect_uri: Boolean(process.env.ETORO_REDIRECT_URI),
        // True only when APP_SECRET is long enough to actually use (>=32).
        app_secret: appSecretConfigured(),
        deepseek: Boolean(process.env.DEEPSEEK_API_KEY),
        jev_openrouter: Boolean(process.env.OPENROUTER_API_KEY),
        etoro_api_keys: Boolean(process.env.ETORO_API_KEY && process.env.ETORO_USER_KEY),
      },
      ai: {
        main: "DeepSeek — scout / skeptic / chief / jury (vote only)",
        premium: "Jev via OpenRouter, model typesafe/jev-1.14 — probability vote",
        note: "Both are votes only, and only run when the deterministic gates pass. No AI alone approves, sizes or places a trade.",
      },
      risk: state.risk,
      disclaimer: "Not financial advice. Past momentum is not a prediction. You can lose money.",
    },
    { headers: NO_STORE },
  );
}
