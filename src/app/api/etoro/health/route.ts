import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { state } from "@/lib/state";
import { UNIVERSE_COUNTS } from "@/lib/universe";

export const dynamic = "force-dynamic";

// No secrets, ever: only whether things are configured, whether a token
// cookie is present, and the last portfolio fetch outcome/time.
export async function GET() {
  const jar = await cookies();
  const configured = {
    etoro_client_id: Boolean(process.env.ETORO_CLIENT_ID),
    etoro_client_secret: Boolean(process.env.ETORO_CLIENT_SECRET),
    etoro_redirect_uri: Boolean(process.env.ETORO_REDIRECT_URI),
    app_secret: Boolean(process.env.APP_SECRET),
    deepseek: Boolean(process.env.DEEPSEEK_API_KEY),
    jev_openrouter: Boolean(process.env.OPENROUTER_API_KEY),
  };
  return NextResponse.json({
    status: "ok",
    configured,
    needs_setup: !configured.etoro_client_id || !configured.etoro_client_secret || !configured.app_secret,
    token_cookie_present: Boolean(jar.get("ztt_etoro")),
    login_url: "/login",
    scopes_used: "openid sign-in; Demo portfolio read first, Real read-only. Write/trading scopes are never used to place orders — narrow the app scopes in the eToro Builders Portal to Demo read only.",
    endpoints: [
      "GET https://www.etoro.com/.well-known/openid-configuration",
      "POST token_endpoint (authorization_code + PKCE)",
      "POST revocation_endpoint (disconnect)",
      "GET https://public-api.etoro.com/api/v1/trading/info/demo/portfolio",
      "GET https://public-api.etoro.com/api/v1/trading/info/portfolio (Real, read-only)",
      "GET https://public-api.etoro.com/api/v1/market-data/instruments",
      "GET https://public-api.etoro.com/api/v1/market-data/instruments/rates",
      "GET https://public-api.etoro.com/api/v1/market-data/search",
    ],
    not_implemented: "Live orders, account creation, withdrawals — by design. See docs/etoro-integration.md.",
    last_portfolio_fetch: state.etoroLastFetch,
    universe: UNIVERSE_COUNTS,
    as_of: new Date().toISOString(),
  });
}
