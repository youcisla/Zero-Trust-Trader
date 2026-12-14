import { NextResponse } from "next/server";
import { allSessionCookieNames, assembleSessionCookie, sessionCookieNamesPresent, splitSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";
import {
  discovery,
  EtoroError,
  ETORO_OAUTH_SCOPES,
  ETORO_SCOPE_PARAM,
  etoroFreshness,
  exchangeCode,
  fetchUserinfoSubject,
  fetchPortfolioSummary,
  revokeToken,
  validateIdToken,
} from "@/lib/etoro";
import { state } from "@/lib/state";
import {
  buildOAuthAuthorizeParams,
  buildOAuthStatePayload,
  oauthFlowCookieName,
  oauthNonceForStart,
  planOAuthFlowCookiePrune,
  processCallback,
} from "@/lib/callback";
import { verifySessionCookieValue, type AuthDiagnosticEvent } from "@/lib/auth-diagnostics";
import { correlationIdFromHeaders, createLogger } from "@/lib/log";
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

const SESSION_COOKIE = "ztt_etoro";
function clearSessionCookies(res: NextResponse, jar?: { getAll(): {name:string;value:string}[] }) {
  const names = jar ? sessionCookieNamesPresent(jar.getAll()) : allSessionCookieNames();
  for (const name of names.length ? names : [SESSION_COOKIE])
    res.cookies.set(name, "", { path: "/", maxAge: 0 });
}
const FLOW_COOKIE_PATH = "/api/connect";

/** Structured stage logging for sign-in: one redacted JSON line per
 *  stage (src/lib/log.ts scrubs secret-shaped keys/values again).
 *  Events carry categories/counts only — never codes, state, tokens,
 *  subjects, or cookie values. */
function authLogger(req: Request) {
  const logger = createLogger({ correlationId: correlationIdFromHeaders(req.headers) });
  return (event: AuthDiagnosticEvent) => {
    const { stage, outcome, ...fields } = event;
    const line = { stage, outcome, ...fields };
    if (outcome === "failed") logger.warn("etoro_auth_stage", line);
    else logger.info("etoro_auth_stage", line);
  };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "status";
  const jar = await cookies();

  if (action === "status") {
    const session = readSession(assembleSessionCookie(jar.getAll()));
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
    const logAuth = authLogger(req);
    if (needsSetup()) {
      logAuth({
        stage: "authorize_start",
        outcome: "failed",
        failure_category: "not_configured",
      });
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
      logAuth({
        stage: "authorize_start",
        outcome: "failed",
        failure_category: "discovery_unavailable",
      });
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
    // No openid scope is requested (not registered), so the OIDC
    // nonce param is off by default; ETORO_OAUTH_NONCE=on restores
    // it for diagnosis. State + PKCE still bind the flow.
    const nonce = oauthNonceForStart(process.env.ETORO_OAUTH_NONCE);
    const payload = buildOAuthStatePayload({ state: st, verifier, account, returnTo, nonce });
    const authUrl =
      `${disc.authorization_endpoint}?` +
      buildOAuthAuthorizeParams({
        clientId: process.env.ETORO_CLIENT_ID!,
        // Only registered scopes (ETORO_OAUTH_SCOPES); openid is not
        // registered and is not requested. Identity via userinfo.
        scope: ETORO_SCOPE_PARAM,
        redirectUri: redirectUri(),
        state: st,
        nonce,
        codeChallenge: challenge,
      }).toString();
    const res = json({ redirect_to: authUrl });
    // Multi-tab safe: this flow gets its OWN cookie, so a second
    // tab starting sign-in cannot overwrite this tab's state /
    // verifier / nonce. Expired/excess older flows are pruned;
    // the legacy single cookie is left for its own tab to consume.
    const existingNames = jar.getAll().map((c) => c.name);
    const prune = planOAuthFlowCookiePrune(existingNames);
    for (const name of prune)
      res.cookies.set(name, "", { path: FLOW_COOKIE_PATH, maxAge: 0 });
    res.cookies.set(oauthFlowCookieName(st), `${encodeURIComponent(payload)}.${signValue(payload)}`, {
      httpOnly: true, secure: true, sameSite: "lax", path: FLOW_COOKIE_PATH, maxAge: 600,
    });
    logAuth({
      stage: "authorize_start",
      outcome: "ok",
      failure_category: null,
      account,
      pending_flows: existingNames.filter((n) => n.startsWith("ztt_oauth")).length,
      pruned_flows: prune.length,
      // Which side of the nonce A/B this flow started on. Named to
      // survive the logger's secret-key redaction (a field with
      // "nonce" in its name would be redacted, value or not).
      claim_mode: nonce === null ? "off" : "on",
    });
    return res;
  }

  if (action === "callback") {
    // Browser landing page: always redirect to a human page, never JSON.
    const logAuth = authLogger(req);
    const result = await processCallback(
      {
        code: url.searchParams.get("code") ?? "",
        state: url.searchParams.get("state") ?? "",
        oauthCookies: jar.getAll().map((c) => ({ name: c.name, value: c.value })),
        providerError: url.searchParams.get("error") ?? undefined,
        // Sanitised in processCallback before it can reach the login
        // page. error_uri is deliberately not forwarded: a provider
        // URL is not something this page should send people to.
        providerErrorDescription: url.searchParams.get("error_description") ?? undefined,
      },
      {
        exchangeCode: (code, verifier) => exchangeCode(code, redirectUri(), verifier),
        validateIdToken: (t, nonce) => validateIdToken(t, process.env.ETORO_CLIENT_ID ?? "", nonce),
        fetchUserinfoSubject,
        encryptSession: fernetEncrypt,
        verifySigned,
        hashSubject: (sub) => createHash("sha256").update(sub).digest("hex").slice(0, 16),
        log: logAuth,
        // Pre-redirect persistence pre-check: size + decrypt
        // round-trip + chosen account, before any redirect is sent.
        verifySessionCookie: (value, account) =>
          verifySessionCookieValue(SESSION_COOKIE, value, readSession, account),
      },
    );
    if (!result.sessionCookie) {
      const res = NextResponse.redirect(new URL(result.location, req.url), 302);
      res.headers.set("Cache-Control", "private, no-store");
      // Expire ONLY the consumed flow; other tabs stay signed-in-able.
      for (const name of result.clearCookieNames)
        res.cookies.set(name, "", { path: FLOW_COOKIE_PATH, maxAge: 0 });
      return res;
    }
    // Success: set the session cookie, then hop through
    // session-check, which proves the browser actually stored and
    // returns the cookie BEFORE landing on the dashboard. A cookie
    // the browser silently dropped (size, blocking) now lands on
    // /login with a named error instead of a dashboard that looks
    // signed out with no explanation.
    const checkUrl = new URL("/api/connect", req.url);
    checkUrl.searchParams.set("action", "session-check");
    checkUrl.searchParams.set("returnTo", result.returnTo);
    // Retry context only: if the cookie does not come back, the
    // login banner keeps the account the person chose instead of
    // silently resetting a Demo choice to Real. On success the
    // account still comes from the session itself.
    checkUrl.searchParams.set("account", result.account);
    const res = NextResponse.redirect(checkUrl, 302);
    res.headers.set("Cache-Control", "private, no-store");
    let chunks: ReturnType<typeof splitSessionCookie>;
    try { chunks = splitSessionCookie(result.sessionCookie); } catch { chunks = []; }
    for (const c of chunks) res.cookies.set(c.name, c.value, cookieOpts(3600));
    // Expire stale higher chunks from a previous larger session,
    // or assembly would join new + stale garbage.
    for (const name of allSessionCookieNames())
      if (!chunks.some((c) => c.name === name))
        res.cookies.set(name, "", { path: "/", maxAge: 0 });
    for (const name of result.clearCookieNames)
      res.cookies.set(name, "", { path: FLOW_COOKIE_PATH, maxAge: 0 });
    // Verify the Set-Cookie actually made it onto the response.
    const setCookies =
      typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    const chunkHeadersOk = chunks.length > 0 && chunks.every((c) =>
      setCookies.some((h) => h.startsWith(`${c.name}=`) && Buffer.byteLength(h, "utf8") < 4096));
    if (!chunkHeadersOk) {
      logAuth({
        stage: "cookie_persistence_precheck",
        outcome: "failed",
        failure_category: "set_cookie_header_missing",
        account: result.account,
      });
      const failUrl = new URL("/login", req.url);
      failUrl.searchParams.set("error", "session_cookie_failed");
      failUrl.searchParams.set("returnTo", result.returnTo);
      failUrl.searchParams.set("account", result.account);
      const failRes = NextResponse.redirect(failUrl, 302);
      failRes.headers.set("Cache-Control", "private, no-store");
      for (const name of result.clearCookieNames)
        failRes.cookies.set(name, "", { path: FLOW_COOKIE_PATH, maxAge: 0 });
      return failRes;
    }
    return res;
  }

  if (action === "session-check") {
    // Persistence proof hop (see callback): the browser must send
    // the just-set session cookie back. On success the account
    // comes from the session itself; the account param is only the
    // retry context for the failure banner. returnTo is
    // allowlist-validated, so query params can never pick an
    // external target.
    const logAuth = authLogger(req);
    const returnTo = validateReturnTo(url.searchParams.get("returnTo"));
    const retryAccount = parseAccount(url.searchParams.get("account"));
    const rawSession = assembleSessionCookie(jar.getAll());
    const session = readSession(rawSession);
    if (!session) {
      logAuth({
        stage: "cookie_persistence_check",
        outcome: "failed",
        failure_category: rawSession ? "value_unreadable" : "value_not_returned",
      });
      const failUrl = new URL("/login", req.url);
      failUrl.searchParams.set("error", "session_cookie_failed");
      failUrl.searchParams.set("returnTo", returnTo);
      failUrl.searchParams.set("account", retryAccount);
      const res = NextResponse.redirect(failUrl, 302);
      res.headers.set("Cache-Control", "private, no-store");
      if (rawSession) clearSessionCookies(res, jar);
      return res;
    }
    logAuth({
      stage: "cookie_persistence_check",
      outcome: "ok",
      failure_category: null,
      account: session.a,
    });
    const sep = returnTo.includes("?") ? "&" : "?";
    const res = NextResponse.redirect(
      new URL(`${returnTo}${sep}connected=1&account=${session.a}`, req.url),
      302,
    );
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  }

  if (action === "portfolio") {
    const session = readSession(assembleSessionCookie(jar.getAll()));
    if (!session) {
      const res = json(
        { error: "not_connected", message: "Sign in with eToro first: /login (session missing or expired)" },
        401,
      );
      clearSessionCookies(res, jar);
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
      if (err.code === "etoro_token_expired") clearSessionCookies(res, jar);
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
  const session = readSession(assembleSessionCookie(jar.getAll()));
  if (session) {
    // Best-effort revocation; the cookie is deleted regardless.
    await revokeToken(session.t);
  }
  const res = json({ connected: false });
  clearSessionCookies(res, jar);
  return res;
}
