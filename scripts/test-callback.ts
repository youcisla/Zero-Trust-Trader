// Run: node scripts/test-callback.ts   (Node >= 22, type stripping)
// Mocks the eToro token exchange: a successful callback must redirect
// to the dashboard with a session cookie, never return raw JSON.
import assert from "node:assert";
import { processCallback } from "../src/lib/callback.ts";

const deps = {
  exchangeCode: async (code: string, verifier: string) => {
    assert.equal(code, "auth-code");
    assert.equal(verifier, "verifier1");
    return { access_token: "tok123", id_token: "id-token", id_token: "idtok" };
  },
  validateIdToken: async () => "subject-1",
  encryptSession: (plain: string) => `enc(${plain})`,
  verifySigned: (_payload: string, sig: string) => sig === "sig",
  hashSubject: (sub: string) => `hash:${sub}`,
};

// No account in the signed payload (older flow) defaults to Real.
const rawCookie = `${encodeURIComponent("state1.verifier1")}.sig`;
const ok = await processCallback({ code: "auth-code", state: "state1", rawCookie }, deps);
assert.equal(ok.location, "/portfolio?connected=1&account=real", "success must 302 to portfolio, Real by default");
assert.ok(ok.sessionCookie?.includes("tok123"), "session cookie must be set");
assert.ok(decodeURIComponent(ok.sessionCookie ?? "").includes('"a":"real"'), "session must store the Real default");

// Explicit Demo choice survives the OAuth redirect, labelled Demo.
const demoCookie = `${encodeURIComponent("state1.verifier1.demo")}.sig`;
const demo = await processCallback({ code: "auth-code", state: "state1", rawCookie: demoCookie }, deps);
assert.equal(demo.location, "/portfolio?connected=1&account=demo");
assert.ok(decodeURIComponent(demo.sessionCookie ?? "").includes('"a":"demo"'), "session must store the explicit Demo choice");

// Garbage account in the payload falls back to Real, never silent Demo.
const junkCookie = `${encodeURIComponent("state1.verifier1.junk")}.sig`;
const junk = await processCallback({ code: "auth-code", state: "state1", rawCookie: junkCookie }, deps);
assert.equal(junk.location, "/portfolio?connected=1&account=real");

const bad = await processCallback({ code: "auth-code", state: "wrong", rawCookie }, deps);
assert.equal(bad.location, "/login?error=invalid_state&returnTo=%2Fportfolio&account=real");
assert.equal(bad.sessionCookie, null);

const denied = await processCallback(
  { code: "", state: "", rawCookie: "", providerError: "access_denied" },
  deps,
);
assert.equal(denied.location, "/login?error=etoro_denied&returnTo=%2Fportfolio&account=real&provider_error=access_denied");

console.log("test-callback: PASS (success -> /portfolio?connected=1&account=real|demo + cookie; failures -> /login?error=…)");
