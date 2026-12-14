// Slice C: redacted stage diagnostics, cookie-persistence pre-check,
// and multi-tab-safe pending OAuth flows. Mocked token exchange only;
// no network, no real credentials.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildOAuthStatePayload,
  generateOidcNonce,
  isOAuthFlowCookieName,
  LEGACY_OAUTH_COOKIE,
  oauthFlowCookieName,
  parseOAuthFlowCookieName,
  planOAuthFlowCookiePrune,
  processCallback,
  type CallbackDeps,
} from "../src/lib/callback.ts";
import {
  categorizeIdTokenError,
  categorizeProviderError,
  categorizeTokenError,
  verifySessionCookieValue,
  type AuthDiagnosticEvent,
} from "../src/lib/auth-diagnostics.ts";
import { formatLogLine } from "../src/lib/log.ts";

function flowCookie(state: string, account: "real" | "demo" = "real", returnTo = "/portfolio") {
  const payload = buildOAuthStatePayload({
    state,
    verifier: `verifier-${state}`,
    account,
    returnTo,
    nonce: generateOidcNonce(),
  });
  return { name: oauthFlowCookieName(state), value: `${encodeURIComponent(payload)}.sig` };
}

function makeDeps(overrides: Partial<CallbackDeps> = {}) {
  const events: AuthDiagnosticEvent[] = [];
  const deps: CallbackDeps = {
    exchangeCode: async () => ({
      access_token: "tok-secret-value",
      // Decodable JWT with NO nonce claim: absent claim is accepted
      // explicitly (and logged claim_absent) until eToro echo is proven.
      id_token: `h.${Buffer.from(JSON.stringify({ sub: "x" })).toString("base64url")}.s`,
    }),
    validateIdToken: async () => "subject-secret-value",
    encryptSession: (plain) => `enc(${plain})`,
    verifySigned: (_payload, sig) => sig === "sig",
    hashSubject: () => "hashvalue",
    log: (e) => events.push(e),
    ...overrides,
  };
  return { deps, events };
}

const stages = (events: AuthDiagnosticEvent[]) =>
  events.map((e) => `${e.stage}:${e.outcome}:${e.failure_category ?? "-"}`);

// --- Failure categories -------------------------------------------------

test("provider/token/id-token errors map to allowlisted categories, raw never echoed", () => {
  assert.equal(categorizeProviderError("access_denied"), "provider_access_denied");
  assert.equal(categorizeProviderError("invalid_scope"), "provider_invalid_scope");
  assert.equal(categorizeProviderError("evil<script>"), "provider_error_other");
  assert.deepEqual(categorizeTokenError("invalid_grant"), {
    failure_category: "invalid_grant",
    http_status: null,
  });
  assert.deepEqual(categorizeTokenError("token_http_503"), {
    failure_category: "provider_http_5xx",
    http_status: 503,
  });
  assert.equal(categorizeTokenError("whatever-secret").failure_category, "provider_error_other");

  const jose = (code: string, claim?: string) =>
    Object.assign(new Error("raw provider detail"), { code, claim });
  assert.equal(categorizeIdTokenError(jose("ERR_JWT_EXPIRED")), "expired");
  assert.equal(categorizeIdTokenError(jose("ERR_JWS_SIGNATURE_VERIFICATION_FAILED")), "signature_invalid");
  assert.equal(categorizeIdTokenError(jose("ERR_JWT_CLAIM_VALIDATION_FAILED", "aud")), "audience_mismatch");
  assert.equal(categorizeIdTokenError(jose("ERR_JWT_CLAIM_VALIDATION_FAILED", "iss")), "issuer_mismatch");
  assert.equal(categorizeIdTokenError(jose("ERR_JWKS_NO_MATCHING_KEY")), "jwks_no_matching_key");
  assert.equal(categorizeIdTokenError(new Error("ID token nonce mismatch")), "claim_mismatch");
  assert.equal(categorizeIdTokenError(new Error("something with tok-secret-value")), "validation_failed_other");
});

// --- Multi-tab flows ------------------------------------------------------

test("two tabs: each callback consumes only its own flow cookie", async () => {
  const tabA = flowCookie("stateA", "real");
  const tabB = flowCookie("stateB", "demo");
  const { deps } = makeDeps();

  const a = await processCallback(
    { code: "codeA", state: "stateA", oauthCookies: [tabA, tabB] },
    deps,
  );
  assert.equal(a.location, "/portfolio?connected=1&account=real");
  assert.deepEqual(a.clearCookieNames, [tabA.name], "tab B flow must survive tab A callback");

  // Tab B still completes afterwards with its own Demo choice.
  const b = await processCallback(
    { code: "codeB", state: "stateB", oauthCookies: [tabB] },
    deps,
  );
  assert.equal(b.location, "/portfolio?connected=1&account=demo");
  assert.deepEqual(b.clearCookieNames, [tabB.name]);
});

test("unmatched callback clears nothing and is categorised state_mismatch", async () => {
  const tabB = flowCookie("stateB");
  const { deps, events } = makeDeps();
  const res = await processCallback(
    { code: "codeX", state: "stateStaleTab", oauthCookies: [tabB] },
    deps,
  );
  assert.ok(res.location.startsWith("/login?error=invalid_state"), res.location);
  assert.deepEqual(res.clearCookieNames, [], "must not kill the other tab's pending flow");
  assert.ok(stages(events).includes("state_check:failed:state_mismatch"), stages(events).join(","));
});

test("missing vs malformed flow cookie are distinct categories", async () => {
  const { deps, events } = makeDeps();
  const missing = await processCallback({ code: "c", state: "s", oauthCookies: [] }, deps);
  assert.equal(missing.diagnostic.failure_category, "flow_cookie_missing");
  const malformed = await processCallback(
    { code: "c", state: "s", oauthCookies: [{ name: oauthFlowCookieName("s"), value: "garbage" }] },
    deps,
  );
  assert.equal(malformed.diagnostic.failure_category, "flow_cookie_malformed");
  assert.equal(events.filter((e) => e.stage === "state_check").length, 2);
});

test("provider denial clears only the matched flow, category logged", async () => {
  const tabA = flowCookie("stateA", "demo", "/markets");
  const tabB = flowCookie("stateB");
  const { deps, events } = makeDeps();
  const res = await processCallback(
    { code: "", state: "stateA", oauthCookies: [tabA, tabB], providerError: "access_denied" },
    deps,
  );
  assert.ok(res.location.startsWith("/login?error=etoro_denied"), res.location);
  assert.ok(res.location.includes("account=demo"), res.location);
  assert.deepEqual(res.clearCookieNames, [tabA.name]);
  assert.ok(stages(events).includes("callback_received:failed:provider_access_denied"));
});

test("forged signature: category named, payload account/returnTo not trusted", async () => {
  const forged = flowCookie("stateA", "demo", "/markets");
  forged.value = forged.value.replace(/\.sig$/, ".forged");
  const { deps } = makeDeps();
  const res = await processCallback({ code: "c", state: "stateA", oauthCookies: [forged] }, deps);
  assert.equal(res.diagnostic.failure_category, "signature_invalid");
  assert.equal(res.account, "real", "unverified payload must not choose Demo");
  assert.equal(res.returnTo, "/portfolio");
  assert.deepEqual(res.clearCookieNames, [forged.name]);
});

test("legacy single cookie still works and is cleared only when consumed", async () => {
  const { deps } = makeDeps();
  const rawCookie = `${encodeURIComponent("state1.verifier1")}.sig`;
  const ok = await processCallback({ code: "c", state: "state1", rawCookie }, deps);
  assert.equal(ok.location, "/portfolio?connected=1&account=real");
  assert.deepEqual(ok.clearCookieNames, [LEGACY_OAUTH_COOKIE]);
});

test("flow cookie names hide the state and prune keeps newest flows", () => {
  const now = Date.now();
  const name = oauthFlowCookieName("state-secret-value", now);
  assert.ok(!name.includes("state-secret-value"));
  assert.ok(isOAuthFlowCookieName(name));
  assert.equal(parseOAuthFlowCookieName(name)?.issuedAtMs, now);

  const old = oauthFlowCookieName("old", now - 601_000);
  const fresh = [0, 1, 2, 3, 4, 5].map((i) => oauthFlowCookieName(`s${i}`, now - i * 1000));
  const prune = planOAuthFlowCookiePrune(
    [LEGACY_OAUTH_COOKIE, "unrelated", "ztt_oauth_garbage", old, ...fresh],
    now,
  );
  assert.ok(prune.includes(old), "expired flow pruned");
  assert.ok(prune.includes("ztt_oauth_garbage"), "malformed flow name pruned");
  assert.ok(!prune.includes(LEGACY_OAUTH_COOKIE), "legacy cookie never pruned at start");
  assert.ok(!prune.includes("unrelated"));
  // 6 fresh + new flow would exceed 5 pending: oldest 2 pruned.
  assert.ok(prune.includes(fresh[5]) && prune.includes(fresh[4]));
  assert.ok(!prune.includes(fresh[0]));
});

// --- Stage logging ---------------------------------------------------------

test("success emits every stage, and no credential value reaches an event or log line", async () => {
  const tab = flowCookie("stateA");
  const { deps, events } = makeDeps({
    verifySessionCookie: (value, account) =>
      verifySessionCookieValue("ztt_etoro", value, () => ({ a: account, exp: 9999999999 }), account),
  });
  const res = await processCallback({ code: "code-secret-value", state: "stateA", oauthCookies: [tab] }, deps);
  assert.ok(res.sessionCookie);
  assert.deepEqual(stages(events), [
    "callback_received:ok:-",
    "state_check:ok:-",
    "token_exchange:ok:-",
    "id_token_check:ok:-",
    "session_create:ok:-",
    "cookie_persistence_precheck:ok:-",
  ]);
  const rendered = events
    .map((e) => formatLogLine(e.outcome === "failed" ? "warn" : "info", "etoro_auth_stage", { ...e }))
    .join("\n");
  for (const secret of ["code-secret-value", "stateA", "tok-secret-value", "subject-secret-value", "verifier-stateA"])
    assert.ok(!rendered.includes(secret), `log line leaked ${secret}`);
  // Categories/counts survive the redacting logger (not [redacted]).
  assert.ok(rendered.includes('"stage":"token_exchange"'));
  assert.ok(!rendered.includes("[redacted]"), rendered);
});

test("token exchange failures: provider error, thrown timeout, missing value", async () => {
  const tab = flowCookie("stateA");
  const grant = makeDeps({ exchangeCode: async () => ({ error: "invalid_grant" }) });
  const r1 = await processCallback({ code: "c", state: "stateA", oauthCookies: [tab] }, grant.deps);
  assert.ok(r1.location.startsWith("/login?error=token_exchange_failed"));
  assert.equal(r1.diagnostic.failure_category, "invalid_grant");

  const timeout = makeDeps({
    exchangeCode: async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    },
  });
  const r2 = await processCallback({ code: "c", state: "stateA", oauthCookies: [tab] }, timeout.deps);
  assert.ok(r2.location.startsWith("/login?error=token_exchange_failed"), "not generic callback_failed");
  assert.equal(r2.diagnostic.failure_category, "timeout");

  const empty = makeDeps({ exchangeCode: async () => ({}) });
  const r3 = await processCallback({ code: "c", state: "stateA", oauthCookies: [tab] }, empty.deps);
  assert.equal(r3.diagnostic.failure_category, "access_value_missing");
});

test("id-token failures: missing, expired, nonce mismatch are distinct", async () => {
  const tab = flowCookie("stateA");
  const missing = makeDeps({ exchangeCode: async () => ({ access_token: "tok" }) });
  const r1 = await processCallback({ code: "c", state: "stateA", oauthCookies: [tab] }, missing.deps);
  assert.ok(r1.location.startsWith("/login?error=id_token_missing"));
  assert.equal(r1.diagnostic.failure_category, "id_value_missing");

  const expired = makeDeps({
    validateIdToken: async () => {
      throw Object.assign(new Error("exp"), { code: "ERR_JWT_EXPIRED" });
    },
  });
  const r2 = await processCallback({ code: "c", state: "stateA", oauthCookies: [tab] }, expired.deps);
  assert.ok(r2.location.startsWith("/login?error=id_token_invalid"));
  assert.equal(r2.diagnostic.failure_category, "expired");

  // Present-but-wrong nonce claim (validator passes, callback enforces).
  const wrongNonceJwt = `h.${Buffer.from(JSON.stringify({ nonce: "wrong-nonce-value-123" })).toString("base64url")}.s`;
  const nonce = makeDeps({
    exchangeCode: async () => ({ access_token: "tok", id_token: wrongNonceJwt }),
  });
  const r3 = await processCallback({ code: "c", state: "stateA", oauthCookies: [tab] }, nonce.deps);
  assert.ok(r3.location.startsWith("/login?error=id_token_nonce_mismatch"), r3.location);
  assert.equal(r3.diagnostic.failure_category, "claim_mismatch");
});

// --- Cookie persistence pre-check -------------------------------------------

test("session cookie check: size limit, unreadable, account mismatch, ok", () => {
  const future = Math.floor(Date.now() / 1000) + 3600;
  const read = () => ({ a: "real" as const, exp: future });
  assert.equal(verifySessionCookieValue("ztt_etoro", "x".repeat(25000), read, "real").failure_category, "value_too_large");
  assert.equal(verifySessionCookieValue("ztt_etoro", "", read, "real").failure_category, "value_missing");
  assert.equal(verifySessionCookieValue("ztt_etoro", "abc", () => null, "real").failure_category, "value_unreadable");
  assert.equal(verifySessionCookieValue("ztt_etoro", "abc", read, "demo").failure_category, "account_mismatch");
  assert.equal(verifySessionCookieValue("ztt_etoro", "abc", read, "real").ok, true);
});

test("pre-check failure redirects to login named, never connected landing", async () => {
  const tab = flowCookie("stateA");
  const { deps, events } = makeDeps({
    verifySessionCookie: () => ({ ok: false, failure_category: "value_too_large", value_bytes: 5000 }),
  });
  const res = await processCallback({ code: "c", state: "stateA", oauthCookies: [tab] }, deps);
  assert.ok(res.location.startsWith("/login?error=session_cookie_failed"), res.location);
  assert.equal(res.sessionCookie, null);
  assert.ok(stages(events).includes("cookie_persistence_precheck:failed:value_too_large"));
});

test("encrypt failure is session_create, not mislabelled id-token", async () => {
  const tab = flowCookie("stateA");
  const { deps } = makeDeps({
    encryptSession: () => {
      throw new Error("key problem");
    },
  });
  const res = await processCallback({ code: "c", state: "stateA", oauthCookies: [tab] }, deps);
  assert.ok(res.location.startsWith("/login?error=callback_failed"));
  assert.equal(res.diagnostic.stage, "session_create");
  assert.equal(res.diagnostic.failure_category, "encrypt_failed");
});
