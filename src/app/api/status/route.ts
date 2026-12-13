import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { loadRiskState } from "@/lib/risk-store";
import { appSecretConfigured, readSession } from "@/lib/crypto";
import { NO_STORE } from "@/lib/ratelimit";
import { accountLabel } from "@/lib/account";
import { ledgerConfigBooleans } from "@/lib/ledger";
import { buildReadiness } from "@/lib/log";

export const dynamic = "force-dynamic";

export async function GET() {
  const jar = await cookies();
  const session = readSession(jar.get("ztt_etoro")?.value);
  const account = session?.a ?? null;
  const riskLoad = await loadRiskState();
  // OBS-03: health (this handler answering) vs readiness (durable
  // paper/evidence operation). Booleans/codes only, no secret values,
  // and no Yahoo probe — status is polled and price freshness stays
  // per-symbol price_as_of, never claimed here.
  const ledgerCfg = ledgerConfigBooleans();
  const readiness = buildReadiness({
    durableStoreConfigured: ledgerCfg.durable_configured,
    cronSecretConfigured: ledgerCfg.cron_secret_configured,
    appSecretConfigured: appSecretConfigured(),
    riskDurability: riskLoad.durability,
    deepseekConfigured: Boolean(process.env.DEEPSEEK_API_KEY),
    jevConfigured: Boolean(process.env.OPENROUTER_API_KEY),
    etoroConfigured: Boolean(process.env.ETORO_CLIENT_ID),
  });
  return NextResponse.json(
    {
      app: "Zero-Trust Trader v6 (Next.js)",
      // Real account is the default view on connection (read-only);
      // Demo is optional. Trading itself stays paper-only.
      mode: account ? `${account}-read-only` : "not-connected",
      account,
      connection_account: account,
      account_default: "real",
      account_label: account ? accountLabel(account) : null,
      trading_mode: "paper-only",
      live_trading_enabled: false,
      live_trading_note:
        "Live/Real trading is NOT enabled. Live orders are manual tickets only — nothing here places a Real order.",
      connected: session != null,
      session_expires_at: session ? new Date(session.exp * 1000).toISOString() : null,
      configured: {
        etoro_client: Boolean(process.env.ETORO_CLIENT_ID),
        etoro_redirect_uri: Boolean(process.env.ETORO_REDIRECT_URI),
        // True only when APP_SECRET is long enough to actually use (>=32).
        app_secret: appSecretConfigured(),
        deepseek: Boolean(process.env.DEEPSEEK_API_KEY),
        jev_openrouter: Boolean(process.env.OPENROUTER_API_KEY),
        owner_restriction: Boolean(process.env.OWNER_ETORO_SUB?.trim()),
        durable_store: riskLoad.durability === "durable",
        ledger_durable_store: ledgerCfg.durable_configured,
        cron_secret_configured: ledgerCfg.cron_secret_configured,
      },
      health: { status: "ok", checked_at: new Date().toISOString() },
      readiness,
      ai: {
        main: "DeepSeek — scout / skeptic / chief / jury (vote only)",
        premium: "Jev via OpenRouter, model typesafe/jev-1.14 — probability vote",
        note: "Both are votes only, and only run when the deterministic gates pass. No AI alone approves, sizes or places a trade.",
      },
      risk: riskLoad.risk,
      risk_durability: riskLoad.durability,
      risk_note: riskLoad.note,
      disclaimer: "Not financial advice. Past momentum is not a prediction. You can lose money.",
    },
    { headers: NO_STORE },
  );
}
