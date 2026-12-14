// Slice A — ETORO_OAUTH_NONCE A/B flag.
// Default ON: authorize carries `nonce`, the signed state payload
// stores it, and the callback validator receives it as the expected
// nonce. ETORO_OAUTH_NONCE=off: the authorize `nonce` parameter is
// dropped entirely and the expected nonce is null. Any other value
// (including typos) keeps the nonce on — fail safe, never silently
// disable a security check.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildOAuthAuthorizeParams,
  buildOAuthStatePayload,
  isValidOidcNonce,
  oauthNonceEnabled,
  oauthNonceForStart,
  parseOAuthStatePayload,
  processCallback,
  type CallbackDeps,
} from "../src/lib/callback.ts";

const authorize = (nonce: string | null): URLSearchParams =>
  buildOAuthAuthorizeParams({
    clientId: "client-1",
    scope: "openid",
    redirectUri: "https://youcisla-trade-bot.vercel.app/api/connect?action=callback",
    state: "state1",
    nonce,
    codeChallenge: "challenge1",
  });

test("flag parsing: default on, only exact 'off' disables", () => {
  for (const value of [undefined, null, "", "on", "ON", "true", "1", "0", "offf", "disabled", "garbage"])
    assert.equal(oauthNonceEnabled(value), true, `value=${String(value)} must keep nonce on`);
  for (const value of ["off", "OFF", "Off", " off ", "\toff\n"])
    assert.equal(oauthNonceEnabled(value), false, `value=${JSON.stringify(value)} must disable nonce`);
});

test("nonce for start: fresh valid nonce by default/on, null when off", () => {
  for (const value of [undefined, null, "", "on", "garbage"]) {
    const nonce = oauthNonceForStart(value);
    assert.ok(isValidOidcNonce(nonce), `value=${String(value)}`);
  }
  assert.notEqual(oauthNonceForStart(undefined), oauthNonceForStart(undefined));
  assert.equal(oauthNonceForStart("off"), null);
  assert.equal(oauthNonceForStart(" OFF "), null);
});

test("authorize params: nonce present by default, dropped entirely when off", () => {
  const nonce = oauthNonceForStart(undefined);
  assert.ok(nonce);
  const on = authorize(nonce);
  assert.equal(on.get("nonce"), nonce);
  assert.equal(on.get("client_id"), "client-1");
  assert.equal(on.get("response_type"), "code");
  assert.equal(on.get("scope"), "openid");
  assert.equal(
    on.get("redirect_uri"),
    "https://youcisla-trade-bot.vercel.app/api/connect?action=callback",
  );
  assert.equal(on.get("state"), "state1");
  assert.equal(on.get("code_challenge"), "challenge1");
  assert.equal(on.get("code_challenge_method"), "S256");

  const off = authorize(oauthNonceForStart("off"));
  assert.equal(off.has("nonce"), false);
  assert.equal(off.get("nonce"), null);
  assert.ok(!off.toString().includes("nonce"), off.toString());
  // Everything else is untouched by the flag.
  for (const key of ["client_id", "response_type", "scope", "redirect_uri", "state", "code_challenge", "code_challenge_method"])
    assert.equal(off.get(key), on.get(key), key);

  // A present-but-malformed nonce still fails closed at start.
  assert.throws(() => authorize("short"), /malformed/);
});

test("state payload: off stores expected null, on round-trips the nonce", () => {
  const offPayload = buildOAuthStatePayload({
    state: "state1", verifier: "verifier1", account: "demo", returnTo: "/markets",
    nonce: oauthNonceForStart("off"),
  });
  assert.equal(offPayload.split(".").length, 4, offPayload);
  assert.deepEqual(parseOAuthStatePayload(offPayload), {
    state: "state1", verifier: "verifier1", account: "demo", returnTo: "/markets", nonce: null,
  });

  const nonce = oauthNonceForStart("on");
  assert.ok(nonce);
  const onPayload = buildOAuthStatePayload({
    state: "state1", verifier: "verifier1", account: "real", returnTo: "/portfolio", nonce,
  });
  assert.equal(onPayload.split(".").length, 5, onPayload);
  assert.equal(parseOAuthStatePayload(onPayload)?.nonce, nonce);

  assert.throws(
    () => buildOAuthStatePayload({
      state: "s", verifier: "v", account: "real", returnTo: "/portfolio", nonce: "short",
    }),
    /malformed/,
  );
});

const fakeJwt = (claims: Record<string, unknown>): string =>
  `${Buffer.from('{"alg":"RS256"}').toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

function callbackDeps(
  idToken: string,
  seen: { nonce: string | null | undefined },
): CallbackDeps {
  return {
    exchangeCode: async () => ({ access_token: "access-token", id_token: idToken }),
    validateIdToken: async (_t, expectedNonce) => {
      seen.nonce = expectedNonce;
      return "subject-1";
    },
    encryptSession: (plain) => `enc(${plain})`,
    verifySigned: (_payload, sig) => sig === "sig",
    hashSubject: (sub) => `hash:${sub}`,
  };
}
const cookieFor = (payload: string): string => `${encodeURIComponent(payload)}.sig`;

test("callback with flag off: validator receives expected null, sign-in succeeds", async () => {
  const payload = buildOAuthStatePayload({
    state: "state1", verifier: "verifier1", account: "real", returnTo: "/portfolio",
    nonce: oauthNonceForStart("off"),
  });
  // Whether eToro returns no nonce claim or an unrelated one, there
  // is no expected nonce to check against when the flag is off.
  for (const claims of [{ sub: "subject-1" }, { sub: "subject-1", nonce: "n".repeat(16) }]) {
    const seen: { nonce: string | null | undefined } = { nonce: undefined };
    const res = await processCallback(
      { code: "auth-code", state: "state1", rawCookie: cookieFor(payload) },
      callbackDeps(fakeJwt(claims), seen),
    );
    assert.equal(res.location, "/portfolio?connected=1&account=real");
    assert.ok(res.sessionCookie);
    assert.equal(seen.nonce, null);
  }
});

test("callback with flag on (default): expected nonce enforced, mismatch fails", async () => {
  const nonce = oauthNonceForStart(undefined);
  assert.ok(nonce);
  const payload = buildOAuthStatePayload({
    state: "state1", verifier: "verifier1", account: "real", returnTo: "/portfolio", nonce,
  });

  const seenOk: { nonce: string | null | undefined } = { nonce: undefined };
  const ok = await processCallback(
    { code: "auth-code", state: "state1", rawCookie: cookieFor(payload) },
    callbackDeps(fakeJwt({ sub: "subject-1", nonce }), seenOk),
  );
  assert.equal(ok.location, "/portfolio?connected=1&account=real");
  assert.equal(seenOk.nonce, nonce);

  const seenBad: { nonce: string | null | undefined } = { nonce: undefined };
  const bad = await processCallback(
    { code: "auth-code", state: "state1", rawCookie: cookieFor(payload) },
    callbackDeps(fakeJwt({ sub: "subject-1", nonce: "n".repeat(16) }), seenBad),
  );
  assert.ok(bad.location.startsWith("/login?error=id_token_nonce_mismatch"), bad.location);
  assert.equal(bad.sessionCookie, null);
  assert.equal(seenBad.nonce, nonce);
});
