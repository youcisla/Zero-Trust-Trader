import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";
import {
  discovery,
  EtoroError,
  exchangeCode,
  fetchPortfolioSummary,
  revokeToken,
  validateIdToken,
} from "@/lib/etoro";
import { state } from "@/lib/state";
import { processCallback } from "@/lib/callback";
import { fernetDecrypt, fernetEncrypt, pkcePair, randomToken, signValue, verifySigned } from "@/lib/crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function redirectUri(): string {
  return process.env.ETORO_REDIRECT_URI ?? "";
}

function cookieOpts(maxAge: number) {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "status";
  const jar = await cookies();

  if (action === "status") {
    return NextResponse.json({
      connected: Boolean(jar.get("ztt_etoro")),
      mode: "demo-read-only",
      trading_enabled: false,
      needs_setup: !process.env.ETORO_CLIENT_ID || !process.env.ETORO_CLIENT_SECRET || !process.env.APP_SECRET,
      login_url: "/login",
    });
  }

  if (action === "start") {
    if (!process.env.ETORO_CLIENT_ID || !process.env.APP_SECRET) {
      return NextResponse.json(
        {
          error: "not_configured",
          message:
            "Set ETORO_CLIENT_ID, ETORO_CLIENT_SECRET, ETORO_REDIRECT_URI and APP_SECRET in Vercel env vars first. Register the app at https://api-portal.etoro.com/",
        },
        { status: 501 },
      );
    }
    const disc = await discovery();
    const { verifier, challenge } = pkcePair();
    const st = randomToken();
    const payload = `${st}.${verifier}`;
    const authUrl =
      `${disc.authorization_endpoint}?` +
      new URLSearchParams({
        client_id: process.env.ETORO_CLIENT_ID,
        response_type: "code",
        scope: "openid",
        redirect_uri: redirectUri(),
        state: st,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString();
    const res = NextResponse.json({ redirect_to: authUrl });
    res.cookies.set("ztt_oauth", `${encodeURIComponent(payload)}.${signValue(payload)}`, {
      httpOnly: true, secure: true, sameSite: "lax", path: "/api/connect", maxAge: 600,
    });
    return res;
  }

  if (action === "callback") {
    // Browser landing page: always redirect to the dashboard, never JSON.
    const result = await processCallback(
      {
        code: url.searchParams.get("code") ?? "",
        state: url.searchParams.get("state") ?? "",
        rawCookie: jar.get("ztt_oauth")?.value ?? "",
        providerError: url.searchParams.get("error") ?? undefined,
      },
      {
        exchangeCode: (code, verifier) => exchangeCode(code, redirectUri(), verifier),
        validateIdToken: (t) => validateIdToken(t, process.env.ETORO_CLIENT_ID ?? ""),
        encryptSession: fernetEncrypt,
        verifySigned,
        hashSubject: (sub) => createHash("sha256").update(sub).digest("hex").slice(0, 16),
      },
    );
    const res = NextResponse.redirect(new URL(result.location, req.url), 302);
    if (result.sessionCookie) res.cookies.set("ztt_etoro", result.sessionCookie, cookieOpts(3600));
    res.cookies.set("ztt_oauth", "", { path: "/api/connect", maxAge: 0 });
    return res;
  }

  if (action === "portfolio") {
    const blob = jar.get("ztt_etoro")?.value;
    if (!blob) {
      return NextResponse.json(
        { error: "not_connected", message: "Sign in with eToro first: /login" },
        { status: 401 },
      );
    }
    const account = (url.searchParams.get("account") ?? "demo").toLowerCase();
    if (account !== "demo" && account !== "real") {
      return NextResponse.json({ error: "bad_account", message: "account must be demo or real" }, { status: 400 });
    }
    let token: string;
    try {
      token = JSON.parse(fernetDecrypt(decodeURIComponent(blob))).t as string;
      if (!token) throw new Error("no token");
    } catch {
      const res = NextResponse.json(
        { error: "bad_token", message: "Your sign-in cookie is invalid or the app secret changed. Please sign in again at /login." },
        { status: 401 },
      );
      res.cookies.set("ztt_etoro", "", { path: "/", maxAge: 0 });
      return res;
    }
    try {
      // Demo (default) or Real — read-only either way. No order endpoint
      // exists; a Real trade is a manual ticket in eToro itself.
      const { raw, summary, fetchedAt, warnings } = await fetchPortfolioSummary(token, account);
      state.etoroLastFetch = { ts: fetchedAt, account, ok: true, detail: `${summary.positions.length} open position(s)` };
      return NextResponse.json({
        mode: `${account}-read-only`, account, portfolio: raw, summary, fetched_at: fetchedAt,
        warnings, source: "eToro public API (portfolio + market-data enrichment)",
        note: "Read-only. This app cannot place orders or create eToro accounts — to open a new Demo/Real account, use eToro itself: https://www.etoro.com/",
      });
    } catch (e) {
      const err = e instanceof EtoroError ? e : new EtoroError(0, "etoro_failed", "Could not load your eToro portfolio. Please try again.");
      state.etoroLastFetch = { ts: new Date().toISOString(), account, ok: false, detail: err.code };
      const res = NextResponse.json({ error: err.code, message: err.message }, { status: err.status === 401 || err.status === 403 ? 401 : 502 });
      if (err.code === "etoro_token_expired") res.cookies.set("ztt_etoro", "", { path: "/", maxAge: 0 });
      return res;
    }
  }

  if (action === "disconnect") {
    const blob = jar.get("ztt_etoro")?.value;
    if (blob) {
      try {
        const token = JSON.parse(fernetDecrypt(decodeURIComponent(blob))).t as string;
        await revokeToken(token);
      } catch {
        // best-effort revocation; the cookie is deleted regardless
      }
    }
    const res = NextResponse.json({ connected: false });
    res.cookies.set("ztt_etoro", "", { path: "/", maxAge: 0 });
    return res;
  }

  return NextResponse.json({ error: "unknown_action" }, { status: 400 });
}
