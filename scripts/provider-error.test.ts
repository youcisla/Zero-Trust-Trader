// Provider error surfacing: eToro's OAuth code/description may reach
// the login page only after sanitising. These tests pin both halves:
// ordinary provider messages survive, and anything secret-shaped,
// contact-shaped, or markup-shaped is dropped whole.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  providerErrorLine,
  safeProviderError,
  sanitizeProviderErrorCode,
  sanitizeProviderErrorDescription,
} from "../src/lib/provider-error.ts";
import { processCallback, type CallbackDeps } from "../src/lib/callback.ts";

test("ordinary OAuth codes survive; anything else is dropped", () => {
  for (const code of ["access_denied", "invalid_scope", "invalid_grant", "invalid_token", "server_error", "temporarily_unavailable", "token_http_500"]) {
    assert.equal(sanitizeProviderErrorCode(code), code);
  }
  for (const bad of ["", "Access Denied", "INVALID_SCOPE", "a", "x".repeat(65), "invalid scope", "<script>", "client_secret", "password_expired", null, undefined, 42, {}]) {
    assert.equal(sanitizeProviderErrorCode(bad), null, JSON.stringify(bad));
  }
});

test("plain provider descriptions survive, tidied", () => {
  assert.equal(
    sanitizeProviderErrorDescription("  The requested scope is not allowed for this app  "),
    "The requested scope is not allowed for this app",
  );
  assert.equal(
    sanitizeProviderErrorDescription("Scope etoro-public:trade.real:read is not registered"),
    "Scope etoro-public:trade.real:read is not registered",
  );
  assert.equal(sanitizeProviderErrorDescription("The authorization code has expired."), "The authorization code has expired.");
});

test("secret-shaped, contact-shaped and markup descriptions are dropped whole", () => {
  const bad = [
    "client_secret=abc123",
    "Your password has expired, enter it again",
    "Bearer abcdefghijklmnopqrstuvwxyz",
    "token: abcdefghijklmnopqrstuvwxyz0123456789",
    ["ey" + "J" + "fakeheader", "fakepayload", "fakesignature"].join("."),
    "Visit https://example.com/reset to continue",
    "Go to www.example.com for help",
    "Contact support@example.com",
    "Call 0800 123 456 for help",
    "Account 12345678 is locked",
    "<b>Sign in failed</b>",
    'Error "invalid" request',
    "Line one\nLine two",
    "x".repeat(201),
    "a".repeat(30),
    "",
    "   ",
  ];
  for (const value of bad) {
    assert.equal(sanitizeProviderErrorDescription(value), null, JSON.stringify(value));
  }
  for (const value of [null, undefined, 42, {}, []]) {
    assert.equal(sanitizeProviderErrorDescription(value), null);
  }
});

test("providerErrorLine reads like a person wrote it, or says nothing", () => {
  assert.equal(
    providerErrorLine("invalid_scope", "The requested scope is not allowed for this app"),
    "eToro reported: invalid_scope. The requested scope is not allowed for this app.",
  );
  assert.equal(providerErrorLine("access_denied", null), "eToro reported: access_denied.");
  assert.equal(
    providerErrorLine(null, "The authorization code has expired."),
    "eToro reported an error. The authorization code has expired.",
  );
  // A crafted login link cannot put its own words on the page: the
  // secret/contact/markup halves drop out, leaving nothing to render.
  assert.equal(providerErrorLine("<script>", "Call 0800 123 456 now"), null);
  assert.equal(providerErrorLine(null, null), null);
  assert.deepEqual(safeProviderError("invalid_grant", "secret=hunter2"), {
    code: "invalid_grant",
    description: null,
  });
});

const deps: CallbackDeps = {
  exchangeCode: async () => ({ access_token: "tok", id_token: "id" }),
  validateIdToken: async () => "subject-1",
  encryptSession: (plain) => `enc(${plain})`,
  verifySigned: (_payload, sig) => sig === "sig",
  hashSubject: (sub) => `hash:${sub}`,
};
const demoCookie = `${encodeURIComponent(`state1.verifier1.demo.${Buffer.from("/markets").toString("base64url")}`)}.sig`;

test("callback: only access_denied is a cancel; other provider errors keep their detail", async () => {
  const scope = await processCallback(
    {
      code: "",
      state: "",
      rawCookie: demoCookie,
      providerError: "invalid_scope",
      providerErrorDescription: "The requested scope is not allowed for this app",
    },
    deps,
  );
  const q = new URLSearchParams(scope.location.split("?")[1]);
  assert.equal(q.get("error"), "etoro_provider_error");
  assert.equal(q.get("provider_error"), "invalid_scope");
  assert.equal(q.get("provider_detail"), "The requested scope is not allowed for this app");
  assert.equal(q.get("account"), "demo");
  assert.equal(scope.sessionCookie, null);

  const denied = await processCallback(
    { code: "", state: "", rawCookie: "", providerError: "access_denied" },
    deps,
  );
  assert.ok(denied.location.startsWith("/login?error=etoro_denied"), denied.location);
  assert.ok(denied.location.includes("provider_error=access_denied"), denied.location);
});

test("callback: a credential-echoing description never reaches the redirect", async () => {
  const res = await processCallback(
    {
      code: "",
      state: "",
      rawCookie: "",
      providerError: "invalid_client",
      providerErrorDescription: "client_secret=hunter2 was rejected",
    },
    deps,
  );
  assert.ok(!res.location.includes("hunter2"), res.location);
  assert.ok(!res.location.includes("provider_detail"), res.location);
  assert.ok(res.location.includes("provider_error=invalid_client"), res.location);
});

test("callback: token-endpoint errors surface sanitised; a thrown exchange keeps the retry context", async () => {
  const grant: CallbackDeps = {
    ...deps,
    exchangeCode: async () => ({
      error: "invalid_grant",
      error_description: "The authorization code has expired",
    }),
  };
  const res = await processCallback({ code: "auth-code", state: "state1", rawCookie: demoCookie }, grant);
  const q = new URLSearchParams(res.location.split("?")[1]);
  assert.equal(q.get("error"), "token_exchange_failed");
  assert.equal(q.get("provider_error"), "invalid_grant");
  assert.equal(q.get("provider_detail"), "The authorization code has expired");
  assert.equal(q.get("account"), "demo");

  const throwing: CallbackDeps = {
    ...deps,
    exchangeCode: async () => {
      throw new Error("fetch failed with secret=hunter2");
    },
  };
  const thrown = await processCallback({ code: "auth-code", state: "state1", rawCookie: demoCookie }, throwing);
  assert.ok(thrown.location.startsWith("/login?error=token_exchange_failed"), thrown.location);
  assert.ok(thrown.location.includes("account=demo"), thrown.location);
  assert.ok(!thrown.location.includes("hunter2"), thrown.location);
  assert.equal(thrown.sessionCookie, null);
});
