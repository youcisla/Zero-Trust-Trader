// Sprint 7 slice TRACE: decision-trace leg latencies wired
// (OBS-02 remainder from Sprint 6: "leg latencies wired") plus
// sanitised request_id from inbound headers. Measured only:
// unusable clock readings and legs that never run stay null,
// never 0/clamped/invented; secret-shaped request ids become null.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  legLatencyMs,
  measureLeg,
  requestIdFromHeaders,
  MAX_LEG_LATENCY_MS,
} from "../src/lib/decision-trace.ts";
import { estimateCosts } from "../src/lib/costs.ts";
import {
  buildDecisionRow,
  plainReasonForGate,
  type GateRecord,
} from "../src/lib/ledger.ts";

// Synthetic secret/PII-shaped fixtures built at runtime (fake values).
const FAKE_SK = "s" + "k-" + "x".repeat(16);
const FAKE_JWT = ["ey" + "J" + "a".repeat(12), "b".repeat(12), "c".repeat(8)].join(".");
const FAKE_EMAIL = "owner" + "@" + "example.com";

const headers = (rec: Record<string, string>) => ({
  get: (name: string) => rec[name.toLowerCase()] ?? null,
});

test("S7 TRACE: measureLeg returns value untouched with measured whole-ms latency", async () => {
  const readings = [1000.9, 1120.4];
  const leg = await measureLeg(async () => ({ ok: true }), () => readings.shift()!);
  assert.deepEqual(leg.value, { ok: true });
  assert.equal(leg.latency_ms, 119); // floor of 119.5, never rounded up

  const instant = await measureLeg(() => "sync", () => 42);
  assert.equal(instant.value, "sync");
  assert.equal(instant.latency_ms, 0); // measured zero is honest
});

test("S7 TRACE: measureLeg propagates leg errors unchanged (timing never swallows)", async () => {
  await assert.rejects(
    measureLeg(async () => { throw new Error("provider down"); }),
    /provider down/,
  );
});

test("S7 TRACE: unusable clock readings are null, never clamped or invented", () => {
  assert.equal(legLatencyMs(0, MAX_LEG_LATENCY_MS), MAX_LEG_LATENCY_MS);
  for (const [start, end] of [
    [100, 99], // clock went backwards
    [0, MAX_LEG_LATENCY_MS + 1], // over bound: rejected, not clamped
    [Number.NaN, 10], [0, Number.NaN],
    [0, Number.POSITIVE_INFINITY], [Number.NEGATIVE_INFINITY, 0],
    ["0", 10], [0, "10"], [null, 10], [0, undefined],
  ] as const) {
    assert.equal(legLatencyMs(start, end), null, `${String(start)} -> ${String(end)}`);
  }
});

test("S7 TRACE: request_id from headers is sanitised, correlation id wins", () => {
  assert.equal(
    requestIdFromHeaders(headers({ "x-correlation-id": "cid-7", "x-request-id": "req-9" })),
    "cid-7",
  );
  assert.equal(requestIdFromHeaders(headers({ "x-request-id": "req-9_ABC.def:1" })), "req-9_ABC.def:1");
  // Invalid correlation id falls through to a valid request id.
  assert.equal(
    requestIdFromHeaders(headers({ "x-correlation-id": FAKE_SK, "x-request-id": "req-9" })),
    "req-9",
  );
});

test("S7 TRACE: secret/PII/malformed request ids become null, never echoed", () => {
  for (const bad of [
    FAKE_SK, FAKE_JWT, FAKE_EMAIL, "Bearer abc", "has space",
    "line\r\ninjected: 1", "x".repeat(129), "", "  ",
  ]) {
    assert.equal(
      requestIdFromHeaders(headers({ "x-correlation-id": bad, "x-request-id": bad })),
      null, JSON.stringify(bad),
    );
  }
  assert.equal(requestIdFromHeaders(headers({})), null); // absent: null, not minted
  assert.equal(requestIdFromHeaders(null), null);
  assert.equal(requestIdFromHeaders(undefined), null);
  assert.equal(requestIdFromHeaders({ get: () => { throw new Error("boom"); } }), null);
});

function gate(id: string, status: GateRecord["status"]): GateRecord {
  return {
    id, name: id, applicable: status !== "not_applicable", status,
    value: null, threshold: null, detail: `${id} detail`,
    plain: plainReasonForGate({ id, status }),
  };
}

test("S7 TRACE: ledger row stores measured latencies + sanitised request_id; not-run stays null", () => {
  const row = buildDecisionRow({
    symbol: "IWDA.AS", category: "etfs", kind: null,
    selected_strategy_id: "test", amount_eur: 50,
    measurement_notional_eur: 1000, price_at_decision: 100,
    price_as_of: "2026-12-01T00:00:00.000Z", currency: "EUR", bars: 252,
    gates: [gate("scan", "pass"), gate("news", "pass"), gate("deepseek", "not_run")],
    deterministic_pass: true,
    deepseek: { verdict: "not_run", model: "deepseek-flash", prompt_version: "v-test", text_sha256: null },
    jev: {
      verdict: "not_run", model: "typesafe/jev-1.14", prompt_version: "v-test",
      p: null, p_min: 0.55, base_rate_in_context: null,
      event_definition: "price up more than 5% in the next 30 calendar days",
    },
    verdict: "NO_TRADE",
    cost_paper: estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 50 }),
    cost_measurement: estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 1000 }),
    context_sha256: "abc",
    news: { total: 3, sentiment: 1, headlines_sha256: "def" },
    fundamentals_status: "not_applicable", durability: "ephemeral",
    created_at: "2026-12-01T12:00:00.000Z",
    trace: {
      env: null,
      // Even if a caller bypasses requestIdFromHeaders, the ledger
      // sanitiser must keep a secret-shaped id out of storage.
      requestId: FAKE_SK,
      legs: [
        { leg: "scan", status: "pass", latencyMs: 120 },
        { leg: "news", status: "pass", latencyMs: 45 },
        { leg: "deepseek", status: "not_run", latencyMs: null },
      ],
    },
  });
  const t = row.decision_trace!;
  assert.equal(t.request_id, null);
  assert.deepEqual(t.legs.map((l) => l.latency_ms), [120, 45, null]);
  assert.equal(t.legs_total_latency_ms, 165); // not-run leg excluded, not 0-filled into a claim
  assert.deepEqual(t.slowest_leg, { leg: "scan", latency_ms: 120 });
  assert.ok(!JSON.stringify(t).includes(FAKE_SK));
});

test("S7 TRACE: decision route wires measured latencies + sanitised request_id into the trace", () => {
  const route = readFileSync(
    new URL("../src/app/api/decision/route.ts", import.meta.url), "utf8",
  );
  // Every async leg is timed; AI legs only inside the run branch, so
  // not_run votes keep their null initialisers.
  for (const timed of [
    "measureLeg(() => loadRiskState())",
    "measureLeg(async () => {", // scan leg
    "measureLeg(() => getFundamentals(ticker, category))",
    "measureLeg(() => newsFor(ticker, 5))",
    "const leg = await measureLeg(call)",
    'observe("deepseek", () => deepseekVerdict(context',
    'observe("jev", () => jevVerdict(context',
  ]) {
    assert.ok(route.includes(timed), `route times leg: ${timed}`);
  }
  assert.ok(route.includes("let deepseekLatencyMs: number | null = null;"));
  assert.ok(route.includes("let jevLatencyMs: number | null = null;"));
  assert.ok(route.includes("requestId: requestIdFromHeaders(req.headers)"));
  for (const leg of ["scanLatencyMs", "fundLatencyMs", "newsLatencyMs",
    "riskLoadLatencyMs", "deepseekLatencyMs", "jevLatencyMs", "riskRecheckLatencyMs"]) {
    assert.ok(route.includes(`latencyMs:`) && route.includes(leg), `trace carries ${leg}`);
  }
  // The Sprint 6 status-only trace is gone.
  assert.ok(!route.includes("latency not measured here"));
});
