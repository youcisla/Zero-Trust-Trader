// eToro OAuth SSO (OpenID Connect + PKCE) and portfolio reads.
// Same flow as the FastAPI app: discovery → authorize (code + PKCE S256)
// → token exchange (Basic auth) → JWKS-validated ID token (RS256, issuer
// https://www.etoro.com, audience = client id) → access token kept ONLY
// in an encrypted httpOnly cookie. No token in a database, log, or repo.
// Portfolio reads only: Demo by default, Real read-only too. There is
// NO order endpoint in this app, and it cannot create eToro accounts.

import { createRemoteJWKSet, jwtVerify } from "jose";

export const DISCOVERY_URL = "https://www.etoro.com/.well-known/openid-configuration";
export const DEMO_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/demo/portfolio";
export const REAL_PORTFOLIO = "https://public-api.etoro.com/api/v1/trading/info/portfolio";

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
  discoveryCache = (await res.json()) as Discovery;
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
  return (await res.json()) as { access_token?: string; id_token?: string; error?: string };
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

export async function fetchPortfolio(
  accessToken: string,
  account: "demo" | "real",
): Promise<unknown> {
  const url = account === "demo" ? DEMO_PORTFOLIO : REAL_PORTFOLIO;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "x-request-id": Math.random().toString(16).slice(2) + Date.now().toString(16),
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`eToro portfolio HTTP ${res.status}`);
  return await res.json();
}
