import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { loadRiskState } from "@/lib/risk-store";
import { appSecretConfigured, readSession } from "@/lib/crypto";
import { NO_STORE } from "@/lib/ratelimit";
import { accountLabel } from "@/lib/account";
import { ledgerConfigBooleans } from "@/lib/ledger";
import { appBuildInfoFromEnv } from "@/lib/decision-trace";
import {
  buildReadiness,
  correlationIdFromHeaders,
  correlationResponseHeaders,
  createLogger,
  evaluateAlerts,
  summarizeAlerts,
} from "@/lib/log";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  // OBS-01: echo a sanitised inbound correlation id (or mint one) so a
  // caller-reported failure can be traced in the structured logs.
  const correlationId = correlationIdFromHeaders(req.headers);
  const jar = await cookies();
  const session = readSession(assembleSessionCookie(jar.getAll()));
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
  // OBS-03/AUTO-12: alert-worthy conditions from the same booleans.
  // Summary only (counts + stable codes, already mirrored in
  // readiness) under the SEC-08 accepted exposure — no secret values,
  // account data or provider payloads. AI-cap usage and provider
  // error/staleness counters are not readable from this route yet, so
  // those evaluateAlerts inputs stay unwired here rather than faked.
  const alerts = summarizeAlerts(
    evaluateAlerts({
      durableStoreConfigured: ledgerCfg.durable_configured,
      riskDurability: riskLoad.durability,
      cronSecretConfigured: ledgerCfg.cron_secret_configured,
      appSecretConfigured: appSecretConfigured(),
      providersNotConfigured: [
        ...(process.env.DEEPSEEK_API_KEY ? [] : ["deepseek"]),
        ...(process.env.OPENROUTER_API_KEY ? [] : ["jev_openrouter"]),
        ...(process.env.ETORO_CLIENT_ID ? [] : ["etoro"]),
      ],
    }),
  );
  // OBS-01: one structured line per status check, carrying the same
  // correlation id returned in the body/header — booleans, counts and
  // stable codes only, no session/account identifiers.
  createLogger({ correlationId }).info("status.checked", {
    ready: readiness.ready,
    alert_total: alerts.total,
    highest_severity: alerts.highest_severity,
    connected: session != null,
    account,
    risk_durability: riskLoad.durability,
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
      build: appBuildInfoFromEnv(process.env),
      correlation_id: correlationId,
      readiness,
      alerts,
      ai: {
        main: "DeepSeek — scout / skeptic / chief / jury (vote only)",
        premium: "Jev via OpenRouter, typesafe/jev-router with pinned backends — probability vote",
        note: "Both are votes only, and only run when the deterministic gates pass. No AI alone approves, sizes or places a trade.",
      },
      risk: riskLoad.risk,
      risk_durability: riskLoad.durability,
      risk_note: riskLoad.note,
      disclaimer: "Not financial advice. Past momentum is not a prediction. You can lose money.",
    },
    { headers: correlationResponseHeaders(correlationId, { ...NO_STORE }) },
  );
}
