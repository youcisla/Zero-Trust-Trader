// Integration of the three sign-in diagnostic slices: nonce A/B
// flag (A), sanitised provider errors (B), stage diagnostics and
// multi-tab flows (C). These tests pin the seams where the slices
// meet, which no single slice's tests could see.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildOAuthStatePayload,
  generateOidcNonce,
  oauthFlowCookieName,
  oauthNonceForStart,
  processCallback,
  type CallbackDeps,
} from "../src/lib/callback.ts";
import type { AuthDiagnosticEvent } from "../src/lib/auth-diagnostics.ts";
import { formatLogLine } from "../src/lib/log.ts";

function flow(state: string, account: "real" | "demo", nonce: string | null) {
  const payload = buildOAuthStatePayload({
    state,
    verifier: `verifier-${state}`,
    account,
    returnTo: "/markets",
    nonce,
  });
  return { name: oauthFlowCookieName(state), value: `${encodeURIComponent(payload)}.sig` };
}

function makeDeps() {
  const events: AuthDiagnosticEvent[] = [];
  const deps: CallbackDeps = {
    exchangeCode: async () => ({
      access_token: "tok",
      id_token: `h.${Buffer.from(JSON.stringify({ sub: "s" })).toString("base64url")}.s`,
    }),
    validateIdToken: async () => "subject-1",
    encryptSession: (plain) => `enc(${plain})`,
    verifySigned: (_payload, sig) => sig === "sig",
    hashSubject: () => "hashvalue",
    log: (e) => events.push(e),
  };
  return { deps, events };
}

test("provider error with no state: the one pending flow keeps its Demo choice", async () => {
  const demo = flow("stateA", "demo", generateOidcNonce());
  const { deps } = makeDeps();
  const res = await processCallback(
    {
      code: "",
      state: "",
      oauthCookies: [demo],
      providerError: "invalid_scope",
      providerErrorDescription: "The requested scope is not allowed for this app",
    },
    deps,
  );
  const q = new URLSearchParams(res.location.split("?")[1]);
  assert.equal(q.get("error"), "etoro_provider_error");
  assert.equal(q.get("account"), "demo", "Demo choice must not silently reset to Real");
  assert.equal(q.get("returnTo"), "/markets");
  assert.equal(q.get("provider_error"), "invalid_scope");
  assert.deepEqual(res.clearCookieNames, [demo.name]);
});

test("provider error with no state and two pending flows: nothing guessed, nothing cleared", async () => {
  const a = flow("stateA", "demo", generateOidcNonce());
  const b = flow("stateB", "real", generateOidcNonce());
  const { deps } = makeDeps();
  const res = await processCallback(
    { code: "", state: "", oauthCookies: [a, b], providerError: "server_error" },
    deps,
  );
  const q = new URLSearchParams(res.location.split("?")[1]);
  assert.equal(q.get("error"), "etoro_provider_error");
  assert.equal(q.get("account"), "real");
  assert.deepEqual(res.clearCookieNames, [], "both tabs keep their pending flows");
});

test("nonce flag off inside a multi-tab flow: sign-in works, logs say claim not expected", async () => {
  const tab = flow("stateA", "demo", oauthNonceForStart("off"));
  const other = flow("stateB", "real", generateOidcNonce());
  const { deps, events } = makeDeps();
  const res = await processCallback(
    { code: "codeA", state: "stateA", oauthCookies: [tab, other] },
    deps,
  );
  assert.equal(res.location, "/markets?connected=1&account=demo");
  assert.deepEqual(res.clearCookieNames, [tab.name]);
  const idCheck = events.find((e) => e.stage === "id_token_check");
  assert.equal(idCheck?.outcome, "ok");
  assert.equal(idCheck?.claim_expected, false);
  assert.equal(idCheck?.legacy_flow, false, "flag-off is not a legacy cookie");
  // The diagnostic fields survive the redacting logger.
  const line = formatLogLine("info", "etoro_auth_stage", { ...idCheck });
  assert.ok(line.includes('"claim_expected":false'), line);
  assert.ok(!line.includes("[redacted]"), line);
});
