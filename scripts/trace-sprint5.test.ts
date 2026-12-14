// Sprint 5 slice B: decision-reconstruction metadata (OBS-02).
// Pure helper from src/lib/decision-trace.ts only.
import test from "node:test";
import assert from "node:assert/strict";
import {
  appBuildInfoFromEnv,
  buildDecisionTrace,
  sanitizeAppVersion,
  sanitizeCommitSha,
  sanitizeDecisionLeg,
  sanitizeLegStatus,
  sanitizeRequestId,
  MAX_TRACE_LEGS,
  REPLAY_LIMITS,
} from "../src/lib/decision-trace.ts";

// Synthetic secret-shaped fixtures built at runtime so secret
// scanners do not flag test data; values are obviously fake.
const FAKE_SK = "s" + "k-" + "x".repeat(16);
const FAKE_JWT = ["ey" + "J" + "a".repeat(12), "b".repeat(12), "c".repeat(8)].join(".");
const FAKE_EMAIL = "owner" + "@" + "example.com";
const FAKE_SHA = "0123456789abcdef".repeat(2) + "01234567"; // 40 hex

test("OBS-02: trace carries build, request id, leg latencies/statuses", () => {
  const trace = buildDecisionTrace({
    appVersion: "6.0.0",
    commitSha: FAKE_SHA.toUpperCase(),
    requestId: "req-123_ABC.def:1",
    legs: [
      { leg: "yahoo", status: "ok", latencyMs: 120, httpStatus: 200, attempts: 1 },
      { leg: "news", status: "timeout", latency_ms: 5000, error_code: "provider_timeout" },
      { leg: "deepseek", status: "not_run" },
      { leg: "jev", status: "rate_limited", latencyMs: 42, httpStatus: 429, attempts: 2 },
    ],
  });
  assert.equal(trace.schema_version, 1);
  assert.equal(trace.app_version, "6.0.0");
  assert.equal(trace.commit_sha, FAKE_SHA); // normalised lowercase
  assert.equal(trace.request_id, "req-123_ABC.def:1");
  assert.deepEqual(trace.legs[0], {
    leg: "yahoo", status: "ok", latency_ms: 120, http_status: 200,
    attempts: 1, error_code: null,
  });
  assert.equal(trace.legs[1].error_code, "provider_timeout");
  assert.equal(trace.legs[2].latency_ms, null); // absent stays null
  assert.equal(trace.leg_count, 4);
  assert.equal(trace.legs_truncated, 0);
  assert.equal(trace.legs_total_latency_ms, 120 + 5000 + 42);
  assert.deepEqual(trace.slowest_leg, { leg: "news", latency_ms: 5000 });
  assert.deepEqual(trace.status_counts, { ok: 1, timeout: 1, not_run: 1, rate_limited: 1 });
});

test("OBS-02: build identity falls back to named env keys only", () => {
  const env = {
    VERCEL_GIT_COMMIT_SHA: FAKE_SHA,
    npm_package_version: "6.0.0",
    APP_SECRET: FAKE_SK,
    OWNER_ETORO_SUB: "sub-should-never-appear",
  };
  assert.deepEqual(appBuildInfoFromEnv(env), { app_version: "6.0.0", commit_sha: FAKE_SHA });
  const trace = buildDecisionTrace({ env, legs: [] });
  assert.equal(trace.app_version, "6.0.0");
  assert.equal(trace.commit_sha, FAKE_SHA);
  const json = JSON.stringify(trace);
  assert.ok(!json.includes(FAKE_SK) && !json.includes("sub-should-never-appear"));
  // Explicit input wins over env; invalid explicit falls back to env.
  assert.equal(buildDecisionTrace({ env, appVersion: "7.1.0" }).app_version, "7.1.0");
  assert.equal(buildDecisionTrace({ env, appVersion: FAKE_SK }).app_version, "6.0.0");
  assert.deepEqual(appBuildInfoFromEnv(undefined), { app_version: null, commit_sha: null });
  assert.deepEqual(appBuildInfoFromEnv({}), { app_version: null, commit_sha: null });
});

test("OBS-02: version/commit/request-id shapes are strict, never truncated echoes", () => {
  assert.equal(sanitizeAppVersion("v6.0.0-beta.1+build.3"), "v6.0.0-beta.1+build.3");
  for (const bad of [FAKE_SK, FAKE_JWT, FAKE_EMAIL, "latest", "6.0.0; rm -rf", "a".repeat(33), "", 6, null])
    assert.equal(sanitizeAppVersion(bad), null, JSON.stringify(bad));
  assert.equal(sanitizeCommitSha("ABC1234"), "abc1234"); // short sha ok
  for (const bad of ["abc123", "g".repeat(40), FAKE_SK, FAKE_SHA + "0", "", 42, null])
    assert.equal(sanitizeCommitSha(bad), null, JSON.stringify(bad));
  assert.equal(sanitizeRequestId("cid-7"), "cid-7");
  for (const bad of [FAKE_SK, FAKE_JWT, FAKE_EMAIL, "a\r\nInjected: x", "has space", "x".repeat(129), "", null])
    assert.equal(sanitizeRequestId(bad), null, JSON.stringify(bad));
});

test("OBS-02: leg statuses map through an allowlist; raw text never echoes", () => {
  assert.equal(sanitizeLegStatus("success"), "ok");
  assert.equal(sanitizeLegStatus("FAILED"), "fail");
  assert.equal(sanitizeLegStatus("timed-out"), "timeout");
  assert.equal(sanitizeLegStatus(429), "rate_limited");
  assert.equal(sanitizeLegStatus("not applicable"), "not_applicable");
  assert.equal(sanitizeLegStatus(`error: ${FAKE_SK}`), "unknown");
  assert.equal(sanitizeLegStatus(undefined), "unknown");
  // Hostile leg labels / error codes collapse, preserving existence only.
  const leg = sanitizeDecisionLeg({
    leg: FAKE_EMAIL, status: "error", errorCode: `https://x.test/?key=${FAKE_SK}`,
  });
  assert.equal(leg.leg, "unknown_leg");
  assert.equal(leg.error_code, "unknown_error");
  assert.ok(!JSON.stringify(leg).includes(FAKE_SK));
  assert.ok(!JSON.stringify(leg).includes(FAKE_EMAIL));
  assert.equal(sanitizeDecisionLeg(null).leg, "unknown_leg");
  assert.equal(sanitizeDecisionLeg("yahoo").status, "unknown");
});

test("OBS-02: latencies/attempts/http statuses are bounded or null, not invented", () => {
  const leg = sanitizeDecisionLeg({
    leg: "yahoo", status: "ok", latencyMs: 10 ** 12, attempts: 999, httpStatus: 200,
  });
  // Sprint 6 P2: over-max values are rejected, not clamped into a
  // fabricated latency/attempt count.
  assert.equal(leg.latency_ms, null);
  assert.equal(leg.attempts, null);
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, "120", null]) {
    const l = sanitizeDecisionLeg({ leg: "yahoo", status: "ok", latencyMs: bad, attempts: bad });
    assert.equal(l.latency_ms, null, String(bad));
    assert.equal(l.attempts, null, String(bad));
  }
  // Out-of-range HTTP status is rejected, not clamped to a fake 599.
  assert.equal(sanitizeDecisionLeg({ httpStatus: 600 }).http_status, null);
  assert.equal(sanitizeDecisionLeg({ httpStatus: 99 }).http_status, null);
  assert.equal(sanitizeDecisionLeg({ httpStatus: 200.5 }).http_status, null);
});

test("OBS-02: trace is bounded and ignores non-allowlisted fields entirely", () => {
  const legs = Array.from({ length: 1000 }, (_, i) => ({
    leg: `leg_${i}`, status: "ok", latencyMs: 1,
    apiKey: FAKE_SK, email: FAKE_EMAIL, account_id: "acct-123",
    raw_payload: "x".repeat(10_000),
  }));
  const trace = buildDecisionTrace({
    requestId: "req-1", legs,
    // Extra top-level fields must not pass through.
    ...({ apiKey: FAKE_SK, email: FAKE_EMAIL } as object),
  });
  assert.equal(trace.legs.length, MAX_TRACE_LEGS);
  assert.equal(trace.leg_count, MAX_TRACE_LEGS);
  assert.equal(trace.legs_truncated, 1000 - MAX_TRACE_LEGS);
  const json = JSON.stringify(trace);
  assert.ok(json.length < 4000, `trace JSON bounded, got ${json.length}`);
  for (const leak of [FAKE_SK, FAKE_EMAIL, "acct-123", "raw_payload", "apiKey"])
    assert.ok(!json.includes(leak), leak);
});

test("OBS-02: empty trace is honest nulls + hash-only replay limits", () => {
  const trace = buildDecisionTrace();
  assert.equal(trace.app_version, null);
  assert.equal(trace.commit_sha, null);
  assert.equal(trace.request_id, null);
  assert.deepEqual(trace.legs, []);
  assert.equal(trace.legs_total_latency_ms, null);
  assert.equal(trace.slowest_leg, null);
  assert.deepEqual(trace.status_counts, {});
  assert.equal(trace.replay.mode, "hash_only");
  assert.equal(trace.replay.exact_replay_possible, false);
  assert.deepEqual(trace.replay.limits, [...REPLAY_LIMITS]);
  assert.ok(trace.replay.limits.some((l) => l.includes("hash_only")));
  // Returned limits are a copy: mutating one trace cannot poison the next.
  trace.replay.limits.push("mutated");
  assert.ok(!buildDecisionTrace().replay.limits.includes("mutated"));
  // Non-array legs input degrades to empty, never throws.
  assert.deepEqual(buildDecisionTrace({ legs: "yahoo" as never }).legs, []);
});
