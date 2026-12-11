import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { state } from "@/lib/state";

export const dynamic = "force-dynamic";

export async function GET() {
  const jar = await cookies();
  return NextResponse.json({
    app: "Zero-Trust Trader v6 (Next.js)",
    mode: "demo",
    trading_mode: "paper-only",
    live_trading_enabled: false,
    live_trading_note:
      "Live/Real trading is NOT enabled. Live orders are manual tickets only — nothing here places a Real order.",
    connected: Boolean(jar.get("ztt_etoro")),
    configured: {
      etoro_client: Boolean(process.env.ETORO_CLIENT_ID),
      app_secret: Boolean(process.env.APP_SECRET),
      deepseek: Boolean(process.env.DEEPSEEK_API_KEY),
      jev_openrouter: Boolean(process.env.OPENROUTER_API_KEY),
      etoro_api_keys: Boolean(process.env.ETORO_API_KEY && process.env.ETORO_USER_KEY),
    },
    ai: {
      main: "DeepSeek (free tier) — scout / skeptic / chief / jury",
      premium: "Jev via OpenRouter, model typesafe/jev-1.14 — probability vote, Premium only",
      note: "Both are votes only. No AI alone approves, sizes or places a trade.",
    },
    risk: state.risk,
    disclaimer: "Not financial advice. Past momentum is not a prediction. You can lose money.",
  });
}
