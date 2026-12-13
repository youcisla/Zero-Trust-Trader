import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { UNIVERSE_COUNTS } from "@/lib/universe";
import { appSecretConfigured, readSession } from "@/lib/crypto";
import { NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

// No secrets, ever: only whether things are configured and whether this
// caller holds a valid session. No last-fetch/account details — those
// would leak another visitor's activity to the public.
export async function GET() {
  const jar = await cookies();
  const configured = {
    etoro_client_id: Boolean(process.env.ETORO_CLIENT_ID),
    etoro_client_secret: Boolean(process.env.ETORO_CLIENT_SECRET),
    etoro_redirect_uri: Boolean(process.env.ETORO_REDIRECT_URI),
    app_secret: appSecretConfigured(),
    deepseek: Boolean(process.env.DEEPSEEK_API_KEY),
    jev_openrouter: Boolean(process.env.OPENROUTER_API_KEY),
  };
  const needsSetup =
    !configured.etoro_client_id ||
    !configured.etoro_client_secret ||
    !configured.etoro_redirect_uri ||
    !configured.app_secret;
  return NextResponse.json(
    {
      status: needsSetup ? "needs_setup" : "ok",
      configured,
      needs_setup: needsSetup,
      session_valid: readSession(jar.get("ztt_etoro")?.value) != null,
      login_url: "/login",
      scopes_used: "openid sign-in; Real portfolio read by default, Demo read optional — both read-only. Write/trading/withdrawal scopes are never used — narrow the app scopes in the eToro Builders Portal to Real read + Demo read only.",
      account_default: "real",
      endpoints: [
        "GET https://www.etoro.com/.well-known/openid-configuration",
        "POST token_endpoint (authorization_code + PKCE)",
        "POST revocation_endpoint (disconnect)",
        "GET https://public-api.etoro.com/api/v1/trading/info/portfolio (Real, read-only, default)",
        "GET https://public-api.etoro.com/api/v1/trading/info/demo/portfolio (Demo, optional)",
        "GET https://public-api.etoro.com/api/v1/market-data/instruments",
        "GET https://public-api.etoro.com/api/v1/market-data/instruments/rates",
      ],
      not_implemented: "Live orders, account creation, withdrawals — by design. See docs/etoro-integration.md.",
      universe: UNIVERSE_COUNTS,
      as_of: new Date().toISOString(),
    },
    { headers: NO_STORE },
  );
}
