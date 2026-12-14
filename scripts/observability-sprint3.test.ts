// Sprint 3 slice B: correlation ids (OBS-01) + alert evaluation
// (OBS-03 / AUTO-12 / SEC-12). Pure helpers from src/lib/log.ts only.
import test from "node:test";
import assert from "node:assert/strict";
import {
  correlationIdFromHeaders,
  correlationResponseHeaders,
  createLogger,
  evaluateAlerts,
  formatLogLine,
  redactForLog,
  sanitizeCorrelationId,
  summarizeAlerts,
  type AlertInput,
} from "../src/lib/log.ts";


// Synthetic secret-shaped fixtures are constructed at runtime so secret
// scanners do not flag test data; values are obviously fake.
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const FAKE_JWT = [b64url({ alg: "HS256", typ: "JWT" }), b64url({ sub: "1234567890" }), "sig" + "nature123"].join(".");
const FAKE_JWT_SHORT = [b64url({ alg: "HS256" }), b64url({ sub: "1" }), "sig" + "nature123"].join(".");
const FAKE_SK = ["sk", "livekey123456"].join("-");
const FAKE_SK_SECRET = ["sk", "secret123"].join("-");
const FAKE_BEARER = "Bearer " + "abc123" + "secret";

const HEALTHY: AlertInput = {
  durableStoreConfigured: true,
  riskDurability: "durable",
  cronSecretConfigured: true,
  appSecretConfigured: true,
};

test("OBS-01: valid inbound ids are preserved, x-correlation-id wins", () => {
  const h = new Headers({ "x-correlation-id": "req-123_ABC.def:1", "x-request-id": "other-1" });
  assert.equal(correlationIdFromHeaders(h), "req-123_ABC.def:1");
  assert.equal(
    correlationIdFromHeaders(new Headers({ "x-request-id": "fallback-9" })),
    "fallback-9",
  );
  // Plain-record headers (case-insensitive) work for non-Headers callers.
  assert.equal(correlationIdFromHeaders({ "X-Correlation-Id": "rec-1" }), "rec-1");
  assert.equal(correlationIdFromHeaders({ "x-request-id": ["arr-1", "arr-2"] }), "arr-1");
});

test("OBS-01: hostile/oversized ids are discarded, never echoed or truncated", () => {
  const gen = () => "generated-1";
  for (const bad of [
    "a\r\nInjected: header", "has space", "owner@example.com", FAKE_BEARER,
    FAKE_SK, "-leading-dash", "x".repeat(129), "", "   ", "semi;colon",
    // JWT-shaped: realistic eyJ header and generic three-segment form.
    FAKE_JWT,
    "aaaBBB111.cccDDD222.eeeFFF333",
  ]) {
    assert.equal(sanitizeCorrelationId(bad), null, JSON.stringify(bad));
    // Record form: the Headers constructor itself rejects CRLF values.
    assert.equal(
      correlationIdFromHeaders({ "x-correlation-id": bad }, { generate: gen }),
      "generated-1",
    );
  }
  assert.equal(sanitizeCorrelationId(undefined), null);
  assert.equal(sanitizeCorrelationId(42), null);
  assert.equal(sanitizeCorrelationId("x".repeat(128))?.length, 128);
  // Invalid correlation id falls through to a valid request id.
  assert.equal(
    correlationIdFromHeaders(
      new Headers({ "x-correlation-id": "bad id", "x-request-id": "good-2" }),
      { generate: gen },
    ),
    "good-2",
  );
  // No headers at all -> generated (real generator: non-empty, unique).
  const a = correlationIdFromHeaders(new Headers());
  const b = correlationIdFromHeaders(new Headers());
  assert.ok(a.length > 0 && a !== b);
});

test("OBS-01: response header helper merges and never echoes an invalid id", () => {
  assert.deepEqual(
    correlationResponseHeaders("cid-7", { "Cache-Control": "private, no-store" }),
    { "Cache-Control": "private, no-store", "x-correlation-id": "cid-7" },
  );
  const replaced = correlationResponseHeaders("bad\r\nid");
  assert.notEqual(replaced["x-correlation-id"], "bad\r\nid");
  assert.equal(sanitizeCorrelationId(replaced["x-correlation-id"]), replaced["x-correlation-id"]);
  // A JWT passed as the id is replaced, never echoed in the header.
  const jwt = FAKE_JWT_SHORT;
  assert.notEqual(correlationResponseHeaders(jwt)["x-correlation-id"], jwt);
});

test("OBS-03/AUTO-12: healthy inputs produce no alerts", () => {
  assert.deepEqual(evaluateAlerts(HEALTHY), []);
  assert.deepEqual(summarizeAlerts([]), {
    total: 0, highest_severity: null,
    by_severity: { critical: 0, high: 0, medium: 0, low: 0 }, codes: [],
  });
});

test("OBS-03: ephemeral ledger, non-durable risk, missing cron/app secrets alert", () => {
  const alerts = evaluateAlerts({
    durableStoreConfigured: false,
    riskDurability: "ephemeral",
    cronSecretConfigured: false,
    appSecretConfigured: false,
    providersNotConfigured: ["deepseek"],
  });
  const byCode = new Map(alerts.map((a) => [a.code, a]));
  assert.equal(byCode.get("ledger_ephemeral")?.severity, "high");
  assert.equal(byCode.get("risk_state_not_durable")?.severity, "high");
  assert.equal(byCode.get("cron_secret_missing")?.severity, "medium");
  assert.equal(byCode.get("app_secret_missing")?.severity, "high");
  assert.equal(byCode.get("provider_not_configured")?.severity, "low");
  assert.equal(byCode.get("provider_not_configured")?.component, "deepseek");
  // Severity-sorted: highs first, low last.
  assert.equal(alerts[alerts.length - 1].severity, "low");
  const summary = summarizeAlerts(alerts);
  assert.equal(summary.total, 5);
  assert.equal(summary.highest_severity, "high");
  assert.equal(summary.by_severity.high, 3);
  assert.deepEqual(summary.codes, alerts.map((a) => a.code));
});

test("AUTO-12: AI cap exhausted / near-limit, explicit flag and counters", () => {
  const exhausted = evaluateAlerts({ ...HEALTHY, aiCap: { used: 200, limit: 200 } });
  assert.equal(exhausted[0]?.code, "ai_daily_cap_exhausted");
  assert.equal(exhausted[0]?.severity, "medium");
  assert.deepEqual(exhausted[0]?.details, { used: 200, limit: 200 });
  assert.equal(
    evaluateAlerts({ ...HEALTHY, aiCap: { exhausted: true } })[0]?.code,
    "ai_daily_cap_exhausted",
  );
  // Explicit zero cap = no AI calls allowed = exhausted from the start.
  assert.equal(
    evaluateAlerts({ ...HEALTHY, aiCap: { used: 0, limit: 0 } })[0]?.code,
    "ai_daily_cap_exhausted",
  );
  const near = evaluateAlerts({ ...HEALTHY, aiCap: { used: 180, limit: 200 } });
  assert.equal(near[0]?.code, "ai_daily_cap_near_limit");
  assert.equal(near[0]?.severity, "low");
  assert.deepEqual(evaluateAlerts({ ...HEALTHY, aiCap: { used: 10, limit: 200 } }), []);
});

test("OBS-03/SEC-12: provider errors and staleness, codes allowlisted, no raw detail", () => {
  const alerts = evaluateAlerts({
    ...HEALTHY,
    providerErrors: [
      { provider: "yahoo", code: "429", count: 2 },
      { provider: "deepseek", code: "HTTP 500 https://api.example/?key=" + FAKE_SK_SECRET + "", count: 7 },
      { provider: "jev", code: "provider_timeout" },
    ],
    providerStale: [
      { provider: "yahoo", ageSeconds: 3600, staleAfterSeconds: 900 },
      { provider: "etoro", ageSeconds: 60, staleAfterSeconds: 900 },
      { provider: "news", stale: true },
    ],
  });
  const byComponent = new Map(alerts.map((a) => [`${a.component}:${a.code}`, a]));
  assert.equal(byComponent.get("yahoo:provider_rate_limited")?.severity, "medium");
  // Raw upstream detail collapses to the stable code; count escalates.
  assert.equal(byComponent.get("deepseek:provider_error")?.severity, "high");
  assert.equal(byComponent.get("jev:provider_timeout")?.details.error_count, 1);
  assert.deepEqual(byComponent.get("yahoo:provider_data_stale")?.details,
    { age_seconds: 3600, stale_after_seconds: 900 });
  assert.ok(byComponent.has("news:provider_data_stale"));
  assert.ok(!alerts.some((a) => a.component === "etoro")); // fresh: no alert
  const serialised = JSON.stringify(alerts);
  for (const leak of [FAKE_SK_SECRET, "api.example", "HTTP 500"])
    assert.ok(!serialised.includes(leak), leak);
});

test("SEC-12: hostile labels/counts in alert inputs are sanitised", () => {
  const alerts = evaluateAlerts({
    ...HEALTHY,
    riskDurability: "ephemeral\r\nInjected: x",
    providerErrors: [{ provider: "evil provider\r\nX: y", code: "boom", count: -3 }],
  });
  const serialised = JSON.stringify(alerts);
  assert.ok(!serialised.includes("\r") && !serialised.includes("Injected"));
  const err = alerts.find((a) => a.code === "provider_error");
  assert.equal(err?.details.error_count, 1); // negative count -> single error
  assert.match(err?.component ?? "", /^[a-z0-9._-]+$/);
});

test("OBS-01/SEC-12: OAuth/OIDC credential keys redact at any depth, lookalikes stay", () => {
  const secretKeys = [
    "code", "auth_code", "authorization_code", "verification_code",
    "authCode", "code_verifier", "verifier", "codeVerifier", "nonce",
    // Concatenated lowercase forms (no segment boundary to match on).
    "authcode", "oauthcode", "verificationcode", "otpcode", "AUTHCODE",
    "oidc_nonce", "sub", "owner_sub", "OWNER_ETORO_SUB", "ownerSub",
    "subject", "pin", "user_pin", "otp", "otp_code", "totp",
    "oauth_state", "csrf_token", "client_secret", "refresh_token",
    "id_token", "access_token", "signature", "email", "account_id",
    "user_id", "api_key", "private_key", "session_cookie",
  ];
  const fields: Record<string, unknown> = { nested: {} };
  for (const k of secretKeys) {
    fields[k] = `leak-${k}`;
    (fields.nested as Record<string, unknown>)[k] = `nested-leak-${k}`;
  }
  const out = redactForLog(fields) as Record<string, unknown>;
  const serialised = JSON.stringify(out);
  assert.ok(!serialised.includes("leak-"), serialised);
  for (const k of secretKeys) {
    assert.equal(out[k], "[redacted]", k);
    assert.equal((out.nested as Record<string, unknown>)[k], "[redacted]", `nested.${k}`);
  }
  // Benign lookalikes segment matching must not swallow.
  const benign = redactForLog({
    status_code: 502, error_code: "provider_unavailable",
    provider_code: "429", pinned_model: "jev-1.14", shipping: "n/a",
    subscription: "free", account: "real", state: "ephemeral",
    ticker: "AAPL", count: 3,
    // Anchored matching: benign concatenations are not swallowed.
    statuscode: 502, errorcode: "provider_unavailable",
  }) as Record<string, unknown>;
  assert.deepEqual(benign, {
    status_code: 502, error_code: "provider_unavailable",
    provider_code: "429", pinned_model: "jev-1.14", shipping: "n/a",
    subscription: "free", account: "real", state: "ephemeral",
    ticker: "AAPL", count: 3,
    statuscode: 502, errorcode: "provider_unavailable",
  });
});

test("OBS-01: event name is redacted and cannot forge a second log line", () => {
  const line = formatLogLine(
    "info",
    "login " + FAKE_BEARER + "secret owner@example.com " + FAKE_SK + "\r\n{\"level\":\"error\"}",
    { code: "auth-code-value", event: "spoofed", correlation_id: "spoofed" },
    { correlationId: "cid-42", now: () => new Date("2026-12-14T00:00:00Z") },
  );
  assert.ok(!line.includes("\n") && !line.includes("\r"));
  for (const leak of ["abc123" + "secret", "owner@example.com", FAKE_SK, "auth-code-value"])
    assert.ok(!line.includes(leak), leak);
  const j = JSON.parse(line);
  assert.match(j.event, /\[redacted\]/);
  assert.notEqual(j.event, "spoofed");
  assert.equal(j.code, "[redacted]");
  assert.equal(j.correlation_id, "cid-42");
});

test("OBS-01: formatLogLine/createLogger sanitise an untrusted correlation id", () => {
  for (const bad of ["bad\r\nInjected: x", "has space", "owner@example.com",
    FAKE_SK, FAKE_BEARER, "x".repeat(129), "",
    FAKE_JWT]) {
    const j = JSON.parse(formatLogLine("info", "status.checked", {}, { correlationId: bad }));
    assert.notEqual(j.correlation_id, bad, JSON.stringify(bad));
    assert.equal(sanitizeCorrelationId(j.correlation_id), j.correlation_id);
  }
  // Valid ids pass through unchanged.
  const ok = JSON.parse(formatLogLine("info", "status.checked", {}, { correlationId: "req-123_ABC" }));
  assert.equal(ok.correlation_id, "req-123_ABC");
  // Logger mints one replacement and reuses it on every line.
  const lines: string[] = [];
  const log = createLogger({ correlationId: "bad id", sink: (l) => lines.push(l) });
  log.info("status.checked");
  log.child({ leg: "status" }).warn("status.degraded");
  const ids = lines.map((l) => JSON.parse(l).correlation_id);
  assert.equal(ids[0], log.correlationId);
  assert.equal(ids[1], log.correlationId);
  assert.equal(sanitizeCorrelationId(log.correlationId), log.correlationId);
});
