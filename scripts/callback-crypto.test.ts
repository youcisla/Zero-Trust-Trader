// OAuth callback (mocked token exchange) + crypto helpers + eToro error
// mapping. The browser must never land on raw JSON after connecting:
// success and failure both redirect to the dashboard.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { processCallback, type CallbackDeps } from "../src/lib/callback.ts";
import {
  fernetDecrypt,
  fernetEncrypt,
  pkcePair,
  readSession,
  randomToken,
  signValue,
  verifySigned,
} from "../src/lib/crypto.ts";
import { EtoroError, etoroHumanError } from "../src/lib/etoro.ts";

// Test-only secret, set before any crypto call (crypto reads env per call).
process.env.APP_SECRET = "test-only-secret-at-least-32-characters-long";

const deps: CallbackDeps = {
  exchangeCode: async (code, verifier) => {
    assert.equal(code, "auth-code");
    assert.equal(verifier, "verifier1");
    return { access_token: "tok123", id_token: "id-token" };
  },
  validateIdToken: async (idToken) => {
    assert.equal(idToken, "id-token");
    return "subject-1";
  },
  encryptSession: (plain) => `enc(${plain})`,
  verifySigned: (_payload, sig) => sig === "sig",
  hashSubject: (sub) => `hash:${sub}`,
};
const rawCookie = `${encodeURIComponent("state1.verifier1")}.sig`;

test("callback success redirects to the dashboard with a session cookie", async () => {
  const ok = await processCallback({ code: "auth-code", state: "state1", rawCookie }, deps);
  assert.ok(ok.location.startsWith("/portfolio?connected=1"), ok.location);
  assert.ok(ok.sessionCookie?.includes("tok123"), "session cookie must carry the token");
  assert.ok(!ok.location.includes("tok123"), "token must never appear in the redirect URL");
});

test("callback rejects a mismatched state (CSRF guard)", async () => {
  const bad = await processCallback({ code: "auth-code", state: "wrong", rawCookie }, deps);
  assert.ok(bad.location.startsWith("/login?error=invalid_state"), bad.location);
  assert.equal(bad.sessionCookie, null);
});

test("callback rejects a forged state cookie signature", async () => {
  const forged = `${encodeURIComponent("state1.verifier1")}.forged`;
  const bad = await processCallback({ code: "auth-code", state: "state1", rawCookie: forged }, deps);
  assert.ok(bad.location.startsWith("/login?error="), bad.location);
  assert.equal(bad.sessionCookie, null);
});

test("callback maps provider denial and missing code to error redirects", async () => {
  const denied = await processCallback(
    { code: "", state: "", rawCookie: "", providerError: "access_denied" },
    deps,
  );
  assert.ok(denied.location.startsWith("/login?error=etoro_denied"), denied.location);
  const noCode = await processCallback({ code: "", state: "state1", rawCookie }, deps);
  assert.ok(noCode.location.startsWith("/login?error="), noCode.location);
  assert.equal(noCode.sessionCookie, null);
});

test("callback fails closed when token exchange returns no access token", async () => {
  const noToken: CallbackDeps = { ...deps, exchangeCode: async () => ({}) };
  const res = await processCallback({ code: "auth-code", state: "state1", rawCookie }, noToken);
  assert.ok(res.location.startsWith("/login?error="), res.location);
  assert.equal(res.sessionCookie, null);
});

test("callback fails closed when the ID token does not validate", async () => {
  const badId: CallbackDeps = {
    ...deps,
    validateIdToken: async () => {
      throw new Error("bad signature");
    },
  };
  const res = await processCallback({ code: "auth-code", state: "state1", rawCookie }, badId);
  assert.ok(res.location.startsWith("/login?error="), res.location);
  assert.equal(res.sessionCookie, null);
});

test("fernet encrypt/decrypt round-trips and rejects tampering", () => {
  const token = fernetEncrypt("hello session");
  assert.equal(fernetDecrypt(token), "hello session");
  const raw = Buffer.from(token, "base64url");
  raw[raw.length - 1] ^= 0xff; // flip a bit in the HMAC
  assert.throws(() => fernetDecrypt(raw.toString("base64url")));
  assert.throws(() => fernetDecrypt("not-a-token"));
});

test("signValue/verifySigned round-trip and reject tampering", () => {
  const sig = signValue("state.verifier");
  assert.equal(verifySigned("state.verifier", sig), true);
  assert.equal(verifySigned("state.other", sig), false);
  assert.equal(verifySigned("state.verifier", "short"), false);
});

test("pkcePair challenge is the S256 hash of the verifier", () => {
  const { verifier, challenge } = pkcePair();
  assert.ok(verifier.length >= 43);
  assert.equal(challenge, createHash("sha256").update(verifier).digest().toString("base64url"));
  assert.notEqual(pkcePair().verifier, verifier);
});

test("randomToken is url-safe and unique", () => {
  const a = randomToken();
  assert.match(a, /^[A-Za-z0-9_-]+$/);
  assert.notEqual(randomToken(), a);
});

test("etoroHumanError maps statuses to stable codes without leaking internals", () => {
  const rate = etoroHumanError(429, "portfolio");
  assert.ok(rate instanceof EtoroError);
  assert.equal(rate.status, 429);
  assert.equal(rate.code, "etoro_rate_limited");
  assert.equal(etoroHumanError(503, "portfolio").code, "etoro_unavailable");
  const auth = etoroHumanError(401, "portfolio");
  assert.equal(auth.status, 401);
  assert.match(auth.message, /sign in again/i);
  assert.match(auth.message, /nothing was traded/i);
});

test("readSession defaults legacy sessions to Real and keeps explicit Demo", () => {
  const base = { t: "tok", u: "hash", iat: 1, exp: Math.floor(Date.now() / 1000) + 3600 };
  assert.equal(readSession(fernetEncrypt(JSON.stringify(base)))?.a, "real");
  assert.equal(readSession(fernetEncrypt(JSON.stringify({ ...base, a: "demo" })))?.a, "demo");
  assert.equal(readSession(fernetEncrypt(JSON.stringify({ ...base, a: "junk" })))?.a, "real");
  assert.equal(readSession(fernetEncrypt(JSON.stringify({ ...base, exp: 1 }))), null);
});
