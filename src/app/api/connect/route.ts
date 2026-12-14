import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";
import {
  discovery,
  EtoroError,
  ETORO_OAUTH_SCOPES,
  ETORO_SCOPE_PARAM,
  etoroFreshness,
  exchangeCode,
  fetchPortfolioSummary,
  revokeToken,
  validateIdToken,
} from "@/lib/etoro";
import { state } from "@/lib/state";
import { buildOAuthStatePayload, generateOidcNonce, processCallback } from "@/lib/callback";
import {
  appSecretConfigured,
  fernetEncrypt,
  pkcePair,
  randomToken,
  readSession,
  signValue,
  verifySigned,
} from "@/lib/crypto";
import { NO_STORE } from "@/lib/ratelimit";
import { fallbackAccount, isAccount, parseAccount } from "@/lib/account";
import { validateReturnTo } from "@/lib/auth-journey";
import { originAllowed } from "@/lib/guards";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function redirectUri(): string {
  return process.env.ETORO_REDIRECT_URI ?? "";
}

function needsSetup(): boolean {
  return (
    !process.env.ETORO_CLIENT_ID ||
    !process.env.ETORO_CLIENT_SECRET ||
    !process.env.ETORO_REDIRECT_URI ||
    !appSecretConfigured()
  );
}

function cookieOpts(maxAge: number) {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge };
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "status";
  const jar = await cookies();

  if (action === "status") {
    const session = readSession(jar.get("ztt_etoro")?.value);
    const account = session?.a ?? null;
    return json({
      // Connected means a decryptable, unexpired session — not mere
      // cookie presence. Disconnected: account is null; account_default
      // carries the Real default for a fresh connection.
      connected: session != null,
      session_expires_at: session ? new Date(session.exp * 1000).toISOString() : null,
      account,
      connection_account: account,
      account_default: "real",
      mode: account ? `${account}-read-only` : "not-connected",
      trading_enabled: false,
      scopes_requested: ETORO_OAUTH_SCOPES,
      needs_setup: needsSetup(),
      login_url: "/login",
    });
  }

  if (action === "start") {
    const rawAccount = url.searchParams.get("account");
    if (rawAccount !== null && !isAccount(rawAccount)) {
      return json({ error: "bad_account", message: "account must be real or demo" }, 400);
    }
    if (needsSetup()) {
      return json(
        {
          error: "not_configured",
          message:
            "Set ETORO_CLIENT_ID, ETORO_CLIENT_SECRET, ETORO_REDIRECT_URI and a long random APP_SECRET (32+ characters) in Vercel env vars first. Register the app at https://api-portal.etoro.com/",
        },
        501,
      );
    }
    let disc: Awaited<ReturnType<typeof discovery>>;
    try {
      disc = await discovery();
    } catch {
      // Typed 502, no raw provider detail (SEC-12): discovery can
      // throw on network failure, a non-200, or endpoint pinning.
      return json(
        {
          error: "etoro_discovery_unavailable",
          message:
            "Could not reach eToro sign-in right now. Please try again shortly — no sign-in was started and nothing was traded.",
        },
        502,
      );
    }
    const { verifier, challenge } = pkcePair();
    const st = randomToken();
    // Real is the default on connection; Demo only when explicitly chosen.
    const account = parseAccount(rawAccount);
    const returnTo = validateReturnTo(url.searchParams.get("returnTo"));
    const nonce = generateOidcNonce();
    const payload = buildOAuthStatePayload({ state: st, verifier, account, returnTo, nonce });
    const authUrl =
      `${disc.authorization_endpoint}?` +
      new URLSearchParams({
        client_id: process.env.ETORO_CLIENT_ID!,
        response_type: "code",
        // openid only (see ETORO_OAUTH_SCOPES): requesting the exact
        // prefixed read scopes broke sign-in silently when the app
        // registration lacked them, so they stay unrequested until
        // the portal registration is proven to contain them.
        scope: ETORO_SCOPE_PARAM,
        redirect_uri: redirectUri(),
        state: st,
        nonce,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString();
    const res = json({ redirect_to: authUrl });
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
        validateIdToken: (t, nonce) => validateIdToken(t, process.env.ETORO_CLIENT_ID ?? "", nonce),
        encryptSession: fernetEncrypt,
        verifySigned,
        hashSubject: (sub) => createHash("sha256").update(sub).digest("hex").slice(0, 16),
      },
    );
    const res = NextResponse.redirect(new URL(result.location, req.url), 302);
    res.headers.set("Cache-Control", "private, no-store");
    if (result.sessionCookie) res.cookies.set("ztt_etoro", result.sessionCookie, cookieOpts(3600));
    res.cookies.set("ztt_oauth", "", { path: "/api/connect", maxAge: 0 });
    return res;
  }

  if (action === "portfolio") {
    const session = readSession(jar.get("ztt_etoro")?.value);
    if (!session) {
      const res = json(
        { error: "not_connected", message: "Sign in with eToro first: /login (session missing or expired)" },
        401,
      );
      res.cookies.set("ztt_etoro", "", { path: "/", maxAge: 0 });
      return res;
    }
    // No account param = the account chosen at connection (Real by
    // default), stored in the session. An explicit param switches view.
    const rawAccount = url.searchParams.get("account");
    if (rawAccount !== null && rawAccount !== "demo" && rawAccount !== "real") {
      return json({ error: "bad_account", message: "account must be real or demo" }, 400);
    }
    const account = rawAccount === null ? session.a : parseAccount(rawAccount);
    try {
      // Real (default) or Demo (optional) — read-only either way. No order endpoint
      // exists; a Real trade is a manual ticket in eToro itself.
      const { raw, summary, fetchedAt, aggregate, warnings } = await fetchPortfolioSummary(session.t, account);
      state.etoroLastFetch = { ts: fetchedAt, account, ok: true, detail: `${summary.positions.length} open position(s)` };
      const fetched = etoroFreshness(fetchedAt);
      const snapshot = etoroFreshness(aggregate?.snapshotAt);
      return json({
        mode: `${account}-read-only`, account, portfolio: raw, summary, aggregate,
        fetched_at: fetchedAt,
        age_seconds: fetched.ageSeconds,
        stale: fetched.stale,
        stale_after_seconds: fetched.staleAfterSeconds,
        snapshot_at: aggregate?.snapshotAt ?? null,
        snapshot_age_seconds: snapshot.ageSeconds,
        snapshot_stale: aggregate ? snapshot.stale : null,
        warnings, source: "eToro public API (portfolio + aggregate + market-data enrichment)",
        note: "Read-only. This app cannot place orders or create eToro accounts — to open a new Real or Demo account, use eToro itself: https://www.etoro.com/",
      });
    } catch (e) {
      const err = e instanceof EtoroError ? e : new EtoroError(0, "etoro_failed", "Could not load your eToro portfolio. Please try again.");
      state.etoroLastFetch = { ts: new Date().toISOString(), account, ok: false, detail: err.code };
      const status =
        err.code === "etoro_token_expired" ? 401
        : err.code === "etoro_forbidden" ? 403
        : err.code === "etoro_rate_limited" ? 429
        : 502;
      // Honest failure: name the account that failed and offer the other
      // as an explicit fallback. Never silently serve Demo as Real.
      const res = json(
        {
          error: err.code,
          error_category: err.category,
          retryable: err.retryable,
          retry_after_seconds: err.retryAfterSeconds,
          message: err.message,
          account,
          fallback_account: fallbackAccount(account),
          fallback_note:
            account === "real"
              ? "Your Real account could not be read. Nothing was substituted. You can switch to the optional Demo account to check the connection, or sign in again."
              : "Your Demo account could not be read. Nothing was substituted. You can switch back to your Real account, or sign in again.",
        },
        status,
      );
      if (err.code === "etoro_token_expired") res.cookies.set("ztt_etoro", "", { path: "/", maxAge: 0 });
      return res;
    }
  }

  if (action === "disconnect") {
    // State-changing: POST only (CSRF via <img> GET must not log you out).
    return json(
      { error: "method_not_allowed", message: "Disconnect is POST /api/connect?action=disconnect" },
      405,
    );
  }

  return json({ error: "unknown_action" }, 400);
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  if (action !== "disconnect") {
    return json({ error: "unknown_action", message: "POST supports action=disconnect" }, 400);
  }
  if (!originAllowed(req)) return json({ error: "bad_origin" }, 403);
  const jar = await cookies();
  const session = readSession(jar.get("ztt_etoro")?.value);
  if (session) {
    // Best-effort revocation; the cookie is deleted regardless.
    await revokeToken(session.t);
  }
  const res = json({ connected: false });
  res.cookies.set("ztt_etoro", "", { path: "/", maxAge: 0 });
  return res;
}
