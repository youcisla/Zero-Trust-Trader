// eToro OAuth SSO (OpenID Connect + PKCE) and portfolio reads.
// Same flow as the FastAPI app: discovery → authorize (code + PKCE S256)
// → token exchange (Basic auth) → JWKS-validated ID token (RS256, issuer
// https://www.etoro.com, audience = client id) → access token kept ONLY
// in an encrypted httpOnly cookie. No token in a database, log, or repo.
// Portfolio reads only: Real by default, Demo optional — read-only both. There is
// NO order endpoint in this app, and it cannot create eToro accounts.

import { createRemoteJWKSet, jwtVerify } from "jose";
import { portfolioInstrumentIds, summarizePortfolio, type PortfolioSummary } from "./portfolio";

export const DISCOVERY_URL = "https://www.etoro.com/.well-known/openid-configuration";
export const DEMO_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/demo/portfolio";
export const REAL_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/portfolio";

/** Typed eToro error: status + a human message the UI can show as-is. */
export class EtoroError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) {
    super(message); this.status = status; this.code = code;
  }
}
export function etoroHumanError(status: number, what: string): EtoroError {
  if (status === 401)
    return new EtoroError(status, "etoro_token_expired",
      "Your eToro sign-in expired or was revoked. Please sign in again — nothing was traded.");
  if (status === 403)
    return new EtoroError(status, "etoro_forbidden",
      "eToro refused this read (HTTP 403). This is usually app scopes, not expiry: the app may not be allowed this data. Nothing was traded.");
  if (status === 429)
    return new EtoroError(status, "etoro_rate_limited",
      "eToro rate limit hit. Wait a minute and try again; your portfolio is unchanged.");
  if (status >= 500)
    return new EtoroError(status, "etoro_unavailable",
      `eToro is unavailable right now (HTTP ${status}) while loading ${what}. Try again shortly.`);
  return new EtoroError(status, "etoro_request_failed",
    `eToro request failed (HTTP ${status}) while loading ${what}.`);
}
function requestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? Math.random().toString(16).slice(2) + Date.now().toString(16);
}

export type Discovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
};

let discoveryCache: Discovery | null = null;

export async function discovery(): Promise<Discovery> {
  if (discoveryCache) return discoveryCache;
  const res = await fetch(DISCOVERY_URL, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`eToro discovery HTTP ${res.status}`);
  const disc = (await res.json()) as Discovery;
  // Pin discovery endpoints before any secret is sent to them: https on
  // etoro.com (or a subdomain) only, issuer exactly as expected.
  const pinned = (u: string) => {
    try {
      const url = new URL(u);
      return url.protocol === "https:" && (url.hostname === "etoro.com" || url.hostname.endsWith(".etoro.com"));
    } catch {
      return false;
    }
  };
  if (
    disc.issuer !== "https://www.etoro.com" ||
    ![disc.authorization_endpoint, disc.token_endpoint, disc.revocation_endpoint, disc.jwks_uri].every(pinned)
  ) {
    throw new Error("eToro discovery document failed endpoint pinning — refusing to use it");
  }
  discoveryCache = disc;
  return discoveryCache;
}

export async function validateIdToken(idToken: string, clientId: string): Promise<string> {
  const disc = await discovery();
  const jwks = createRemoteJWKSet(new URL(disc.jwks_uri));
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: "https://www.etoro.com",
    audience: clientId,
    algorithms: ["RS256"],
  });
  if (typeof payload.sub !== "string") throw new Error("ID token has no sub");
  return payload.sub;
}

export async function exchangeCode(
  code: string,
  redirectUri: string,
  codeVerifier: string,
): Promise<{ access_token?: string; id_token?: string; error?: string }> {
  const disc = await discovery();
  const basic = Buffer.from(
    `${process.env.ETORO_CLIENT_ID ?? ""}:${process.env.ETORO_CLIENT_SECRET ?? ""}`,
  ).toString("base64");
  const res = await fetch(disc.token_endpoint, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; id_token?: string; error?: string };
  if (!res.ok && !body.access_token) return { error: body.error ?? `token_http_${res.status}` };
  return body;
}

export async function revokeToken(token: string): Promise<void> {
  try {
    const disc = await discovery();
    const basic = Buffer.from(
      `${process.env.ETORO_CLIENT_ID ?? ""}:${process.env.ETORO_CLIENT_SECRET ?? ""}`,
    ).toString("base64");
    await fetch(disc.revocation_endpoint, {
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    // Revocation is best-effort; the cookie is deleted regardless.
  }
}

async function etoroGet(accessToken: string, url: string, what = "data"): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}`, "x-request-id": requestId(), Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new EtoroError(0, "etoro_network", `Could not reach eToro while loading ${what}. Check your connection and try again.`);
  }
  if (!res.ok) throw etoroHumanError(res.status, what);
  return await res.json();
}

export async function fetchPortfolio(
  accessToken: string,
  account: "demo" | "real",
): Promise<unknown> {
  return etoroGet(accessToken, account === "demo" ? DEMO_PORTFOLIO : REAL_PORTFOLIO, "your portfolio");
}

/** eToro instrument search (market-data). Best-effort enrichment only:
 *  the catalogue/prices fallback is Yahoo, labelled as such in the UI. */
export async function searchInstruments(accessToken: string, query: string): Promise<unknown> {
  const url = `https://public-api.etoro.com/api/v1/market-data/search?query=${encodeURIComponent(query)}`;
  return etoroGet(accessToken, url, "instrument search");
}

export async function fetchRates(accessToken: string, instrumentIds: number[]): Promise<Map<number, number>> {
  const rates = new Map<number, number>();
  if (!instrumentIds.length) return rates;
  const d = (await etoroGet(accessToken,
    `https://public-api.etoro.com/api/v1/market-data/instruments/rates?instrumentIds=${instrumentIds.join(",")}`,
    "live rates")) as { rates?: { instrumentID: number; lastExecution?: number; bid?: number; ask?: number }[] };
  for (const r of d.rates ?? []) {
    const v = r.lastExecution ?? r.bid ?? r.ask;
    if (typeof v === "number") rates.set(r.instrumentID, v);
  }
  return rates;
}

/** Portfolio + best-effort instrument names and live rates, normalised. */
export async function fetchPortfolioSummary(
  accessToken: string,
  account: "demo" | "real",
): Promise<{ raw: unknown; summary: PortfolioSummary; fetchedAt: string; warnings: string[] }> {
  const warnings: string[] = [];
  const raw = await fetchPortfolio(accessToken, account);
  // Enrich open + mirror + pending + closed instruments, not just open
  // positions, so pending/closed rows get symbol/name too.
  const ids = portfolioInstrumentIds(raw);
  const instruments = new Map<number, { symbol: string | null; name: string | null }>();
  const rates = new Map<number, number>();
  if (ids.length) {
    const q = ids.join(",");
    try {
      const d = (await etoroGet(accessToken, `https://public-api.etoro.com/api/v1/market-data/instruments?instrumentIds=${q}`)) as {
        instrumentDisplayDatas?: { instrumentID: number; instrumentDisplayName?: string; symbolFull?: string }[];
      };
      for (const it of d.instrumentDisplayDatas ?? []) {
        instruments.set(it.instrumentID, { symbol: it.symbolFull ?? null, name: it.instrumentDisplayName ?? null });
      }
    } catch { warnings.push("Instrument names unavailable from eToro market-data; showing instrument IDs."); }
    try { for (const [k, v] of await fetchRates(accessToken, ids)) rates.set(k, v); }
    catch { warnings.push("Live rates unavailable from eToro; current price shows — where missing."); }
  }
  return { raw, summary: summarizePortfolio(raw, instruments, rates), fetchedAt: new Date().toISOString(), warnings };
}
