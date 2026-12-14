// Sprint 6 slice C: sanitised decision trace recorded on ledger rows
// (OBS-02 wiring). Ledger path only: buildDecisionRow `trace` input,
// optional DecisionRow.decision_trace, append-time re-sanitisation in
// both stores. Backwards compatible: no trace input => no field, and
// pre-Sprint-6 rows (no decision_trace) still count/export.
import test from "node:test";
import assert from "node:assert/strict";
import { estimateCosts } from "../src/lib/costs.ts";
import {
  buildDecisionRow,
  createEphemeralStore,
  createRedisStore,
  decisionsToCsv,
  evidenceSummary,
  plainReasonForGate,
  sanitizeLedgerDecisionTrace,
  type DecisionRow,
  type GateRecord,
} from "../src/lib/ledger.ts";

// Synthetic secret/PII-shaped fixtures built at runtime (fake values).
const FAKE_SK = "s" + "k-" + "x".repeat(16);
const FAKE_JWT = ["ey" + "J" + "a".repeat(12), "b".repeat(12), "c".repeat(8)].join(".");
const FAKE_EMAIL = "owner" + "@" + "example.com";
const FAKE_SHA = "0123456789abcdef".repeat(2) + "01234567"; // 40 hex

function gate(id: string, status: GateRecord["status"]): GateRecord {
  return {
    id, name: id, applicable: status !== "not_applicable", status,
    value: null, threshold: null, detail: `${id} detail`,
    plain: plainReasonForGate({ id, status }),
  };
}

function makeRow(over: Partial<Parameters<typeof buildDecisionRow>[0]> = {}): DecisionRow {
  return buildDecisionRow({
    symbol: "IWDA.AS", category: "etfs", kind: null,
    selected_strategy_id: "test", amount_eur: 50,
    measurement_notional_eur: 1000, price_at_decision: 100,
    price_as_of: "2026-12-01T00:00:00.000Z", currency: "EUR", bars: 252,
    gates: [gate("scan", "pass"), gate("fundamentals", "not_applicable"), gate("cost", "pass")],
    deterministic_pass: true,
    deepseek: { verdict: "BUY", model: "deepseek-chat", prompt_version: "v-test", text_sha256: null },
    jev: {
      verdict: "run", model: "typesafe/jev-1.14", prompt_version: "v-test",
      p: 0.7, p_min: 0.55, base_rate_in_context: "not in context",
      event_definition: "price up more than 5% in the next 30 calendar days",
    },
    verdict: "BUY",
    cost_paper: estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 50 }),
    cost_measurement: estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 1000 }),
    context_sha256: "abc",
    news: { total: 3, sentiment: 1, headlines_sha256: "def" },
    fundamentals_status: "not_applicable", durability: "ephemeral",
    created_at: "2026-12-01T12:00:00.000Z",
    ...over,
  });
}

test("S6-C: trace input is recorded sanitised on the row (allowlist-only)", () => {
  const row = makeRow({
    trace: {
      requestId: "req-123_ABC",
      env: {
        APP_VERSION: "6.0.0", VERCEL_GIT_COMMIT_SHA: FAKE_SHA.toUpperCase(),
        APP_SECRET: FAKE_SK, OWNER_ETORO_SUB: "sub-should-never-appear",
      },
      legs: [
        { leg: "yahoo", status: "ok", latencyMs: 120, httpStatus: 200, attempts: 1,
          apiKey: FAKE_SK, email: FAKE_EMAIL, raw_payload: "x".repeat(5000) },
        { leg: "deepseek", status: "timeout", latencyMs: 5000, errorCode: "provider_timeout" },
        { leg: "jev", status: "not_run" },
      ],
      ...({ apiKey: FAKE_SK, account_id: "acct-123" } as object),
    },
  });
  const t = row.decision_trace;
  assert.ok(t);
  assert.equal(t.schema_version, 1);
  assert.equal(t.app_version, "6.0.0");
  assert.equal(t.commit_sha, FAKE_SHA);
  assert.equal(t.request_id, "req-123_ABC");
  assert.deepEqual(t.legs[0], {
    leg: "yahoo", status: "ok", latency_ms: 120, http_status: 200,
    attempts: 1, error_code: null,
  });
  assert.equal(t.leg_count, 3);
  assert.equal(t.legs_total_latency_ms, 5120);
  assert.deepEqual(t.slowest_leg, { leg: "deepseek", latency_ms: 5000 });
  assert.deepEqual(t.status_counts, { ok: 1, timeout: 1, not_run: 1 });
  assert.equal(t.replay.mode, "hash_only");
  assert.equal(t.replay.exact_replay_possible, false);
  const json = JSON.stringify(row);
  for (const leak of [FAKE_SK, FAKE_EMAIL, "acct-123", "sub-should-never-appear", "raw_payload", "apiKey"])
    assert.ok(!json.includes(leak), leak);
});

test("S6-C: secret-shaped build/request/leg values become null/unknown, never echoes", () => {
  const row = makeRow({
    trace: {
      appVersion: FAKE_SK, commitSha: FAKE_JWT, requestId: FAKE_EMAIL, env: null,
      legs: [{ leg: FAKE_EMAIL, status: `error ${FAKE_SK}`, errorCode: `https://x.test/?k=${FAKE_SK}` }],
    },
  });
  const t = row.decision_trace!;
  assert.equal(t.app_version, null);
  assert.equal(t.commit_sha, null);
  assert.equal(t.request_id, null);
  assert.equal(t.legs[0].leg, "unknown_leg");
  assert.equal(t.legs[0].status, "unknown");
  assert.equal(t.legs[0].error_code, "unknown_error");
  const json = JSON.stringify(t);
  assert.ok(!json.includes(FAKE_SK) && !json.includes(FAKE_JWT) && !json.includes(FAKE_EMAIL));
});

test("S6-C: prototype-shaped leg statuses collapse to unknown (no pollution)", () => {
  const t = sanitizeLedgerDecisionTrace({
    env: null,
    legs: ["constructor", "__proto__", "toString", "hasOwnProperty"].map((status) => ({
      leg: "yahoo", status, latencyMs: 1,
    })),
  });
  assert.deepEqual(t.legs.map((l) => l.status), ["unknown", "unknown", "unknown", "unknown"]);
  assert.deepEqual(t.status_counts, { unknown: 4 });
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  // Stored form is plain JSON with no function values dropped silently.
  assert.deepEqual(JSON.parse(JSON.stringify(t)), t);
});

test("S6-C: backwards compatible — no trace input, no field; old rows still count/export", () => {
  const row = makeRow();
  assert.ok(!("decision_trace" in row));
  assert.ok(!("decision_trace" in makeRow({ trace: null })));
  // A pre-Sprint-6 row as read back from storage (JSON round-trip).
  const old = JSON.parse(JSON.stringify(row)) as DecisionRow;
  const s = evidenceSummary([old, makeRow({ id: "dec_traced", trace: { env: null, legs: [] } })], []);
  assert.equal(s.n_decisions, 2);
  assert.equal(s.n_buy, 2);
  assert.equal(s.corrupt_rows_excluded, 0);
  const csv = decisionsToCsv([old]);
  assert.match(csv, /IWDA\.AS/);
});

test("S6-C: raw decision_trace injection is stripped; only `trace` input counts", () => {
  const row = makeRow({
    ...({ decision_trace: { request_id: FAKE_SK, legs: [{ leg: "yahoo", status: "ok" }] } } as object),
  });
  assert.ok(!("decision_trace" in row));
  assert.ok(!JSON.stringify(row).includes(FAKE_SK));
});

test("S6-C: sanitiser is idempotent on a stored trace and preserves legs_truncated", () => {
  const once = sanitizeLedgerDecisionTrace({
    env: null, requestId: "req-1",
    legs: Array.from({ length: 20 }, () => ({ leg: "yahoo", status: "ok", latencyMs: 2 })),
  });
  assert.equal(once.leg_count, 16);
  assert.equal(once.legs_truncated, 4);
  assert.deepEqual(sanitizeLedgerDecisionTrace(once), once);
  // Garbage input degrades to the honest empty trace, never throws.
  for (const bad of [null, undefined, "yahoo", 42, [], { legs: "nope" }, { env: "nope" }]) {
    const t = sanitizeLedgerDecisionTrace(bad);
    assert.equal(t.leg_count, 0);
    assert.equal(t.app_version, null);
    assert.equal(t.request_id, null);
  }
});

test("S6-C: ephemeral store re-sanitises a hand-built row's trace on append", async () => {
  const store = createEphemeralStore();
  const row = makeRow({ id: "dec_hand" });
  (row as Record<string, unknown>).decision_trace = {
    app_version: "6.0.0", request_id: FAKE_SK,
    legs: [{ leg: "yahoo", status: "constructor", latency_ms: 5, apiKey: FAKE_SK }],
    extra_secret: FAKE_SK,
  };
  assert.equal((await store.appendDecision(row)).ok, true);
  const [stored] = await store.listDecisions();
  assert.equal(stored.decision_trace?.app_version, "6.0.0");
  assert.equal(stored.decision_trace?.request_id, null);
  assert.equal(stored.decision_trace?.legs[0].status, "unknown");
  assert.ok(!JSON.stringify(stored).includes(FAKE_SK));
  assert.ok(!("extra_secret" in (stored.decision_trace as object)));
});

test("S6-C: durable store sends only the sanitised trace in the append payload", async () => {
  const calls: unknown[][] = [];
  const fakeFetch = (async (_url: string, init: { body: string }) => {
    calls.push(JSON.parse(init.body) as unknown[]);
    return { ok: true, status: 200, json: async () => ({ result: 1 }) };
  }) as unknown as typeof fetch;
  const store = createRedisStore("https://example.upstash.io", "tok", fakeFetch);
  const row = makeRow({
    id: "dec_durable",
    trace: {
      env: null, requestId: "req-9",
      legs: [{ leg: "news", status: "ok", latencyMs: 30, email: FAKE_EMAIL }],
    },
  });
  assert.equal((await store.appendDecision(row)).ok, true);
  assert.equal(calls[0][0], "EVAL");
  const payload = String(calls[0][6]);
  const stored = JSON.parse(payload) as DecisionRow;
  assert.equal(stored.decision_trace?.request_id, "req-9");
  assert.equal(stored.decision_trace?.legs[0].leg, "news");
  assert.ok(!payload.includes(FAKE_EMAIL));
});

test("S6-C: trace.env omitted falls back to named process.env build keys only", () => {
  const prevSha = process.env.VERCEL_GIT_COMMIT_SHA;
  const prevSecret = process.env.APP_SECRET;
  process.env.VERCEL_GIT_COMMIT_SHA = FAKE_SHA;
  process.env.APP_SECRET = FAKE_SK;
  try {
    const row = makeRow({ trace: { legs: [{ leg: "risk", status: "pass" }] } });
    assert.equal(row.decision_trace?.commit_sha, FAKE_SHA);
    assert.ok(!JSON.stringify(row).includes(FAKE_SK));
    // Explicit env: null records no build identity.
    const bare = makeRow({ trace: { env: null, legs: [] } });
    assert.equal(bare.decision_trace?.commit_sha, null);
    assert.equal(bare.decision_trace?.app_version, null);
  } finally {
    if (prevSha === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA;
    else process.env.VERCEL_GIT_COMMIT_SHA = prevSha;
    if (prevSecret === undefined) delete process.env.APP_SECRET;
    else process.env.APP_SECRET = prevSecret;
  }
});

// Coordinator integration: traced rows must survive backup validation,
// unsanitised traces must reject (OBS-02 + REL-06).
import { createBackup, validateBackup, computeBackupChecksum, type LedgerBackup } from "../src/lib/ledger-backup.ts";

test("S6: traced row backup round-trips; tampered trace rejects", () => {
  const row = makeRow({ trace: { legs: [{ leg: "scan", status: "pass" }] } });
  const b = createBackup({ decisions: [row], outcomes: [], exported_at: "2026-12-14T00:00:00.000Z" });
  assert.equal(validateBackup(JSON.parse(JSON.stringify(b))).ok, true);
  const bad = JSON.parse(JSON.stringify(b)) as LedgerBackup;
  (bad.rows.decisions[0] as unknown as Record<string, unknown>).decision_trace = { request_id: FAKE_EMAIL };
  const rest = { ...bad } as Partial<LedgerBackup>; delete rest.checksum;
  const resealed = { ...rest, checksum: { algorithm: "sha256", value: computeBackupChecksum(rest as Omit<LedgerBackup, "checksum">) } };
  const v = validateBackup(resealed);
  assert.equal(v.ok, false);
  assert.match(v.errors.join(" "), /decision_trace/);
});
