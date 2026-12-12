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

const rawCookie = `${encodeURIComponent("state1.verifier1")}.sig`;
const ok = await processCallback({ code: "auth-code", state: "state1", rawCookie }, deps);
assert.equal(ok.location, "/?connected=1#portfolio", "success must 302 to dashboard");
assert.ok(ok.sessionCookie?.includes("tok123"), "session cookie must be set");

const bad = await processCallback({ code: "auth-code", state: "wrong", rawCookie }, deps);
assert.equal(bad.location, "/?error=invalid_state#connect");
assert.equal(bad.sessionCookie, null);

const denied = await processCallback(
  { code: "", state: "", rawCookie: "", providerError: "access_denied" },
  deps,
);
assert.equal(denied.location, "/?error=etoro_denied#connect");

console.log("test-callback: PASS (success -> /?connected=1#portfolio + cookie; failures -> /?error=…)");
