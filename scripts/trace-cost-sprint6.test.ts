// Sprint 6 slice B: Sprint 5 review P1 fixes.
// (1) Prototype keys (constructor/__proto__/…) must not escape the
//     decision-trace status allowlist via Object.prototype lookup.
// (2) Garbage kind / empty symbol must not count as cost-eligible.
// P2: over-max latency/attempts are rejected (null), not clamped into
// a fabricated value — same rule as out-of-range HTTP statuses.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDecisionTrace,
  sanitizeDecisionLeg,
  sanitizeLegStatus,
  MAX_LEG_ATTEMPTS,
  MAX_LEG_LATENCY_MS,
} from "../src/lib/decision-trace.ts";
import { summarizeCostEligibility } from "../src/lib/cost-eligibility.ts";

test("P1 trace: prototype-key statuses collapse to unknown, never leak", () => {
  for (const bad of [
    "constructor", "__proto__", "toString", "hasOwnProperty",
    "valueOf", "prototype", "__defineGetter__", "Constructor",
    " __proto__ ", "isPrototypeOf", "toLocaleString",
  ]) {
    const status = sanitizeLegStatus(bad);
    assert.equal(typeof status, "string", bad);
    assert.equal(status, "unknown", bad);
  }
  // Legit aliases still map.
  assert.equal(sanitizeLegStatus("success"), "ok");
  assert.equal(sanitizeLegStatus(429), "rate_limited");
  assert.equal(sanitizeLegStatus("not_run"), "not_run");

  const trace = buildDecisionTrace({
    legs: [
      { leg: "yahoo", status: "constructor" },
      { leg: "news", status: "__proto__" },
      { leg: "jev", status: "ok" },
    ],
  });
  assert.deepEqual(trace.legs.map((l) => l.status), ["unknown", "unknown", "ok"]);
  assert.deepEqual(trace.status_counts, { unknown: 2, ok: 1 });
  // Stored form round-trips as plain strings only.
  const stored = JSON.parse(JSON.stringify(trace));
  assert.deepEqual(stored.legs.map((l: { status: unknown }) => l.status),
    ["unknown", "unknown", "ok"]);
});

test("P2 trace: over-max latency/attempts rejected as null, not clamped", () => {
  const atMax = sanitizeDecisionLeg({
    leg: "yahoo", status: "ok",
    latencyMs: MAX_LEG_LATENCY_MS, attempts: MAX_LEG_ATTEMPTS,
  });
  assert.equal(atMax.latency_ms, MAX_LEG_LATENCY_MS);
  assert.equal(atMax.attempts, MAX_LEG_ATTEMPTS);
  for (const over of [MAX_LEG_LATENCY_MS + 1, 10 ** 12]) {
    assert.equal(
      sanitizeDecisionLeg({ leg: "yahoo", status: "ok", latencyMs: over }).latency_ms,
      null, String(over),
    );
  }
  assert.equal(
    sanitizeDecisionLeg({ leg: "yahoo", status: "ok", attempts: MAX_LEG_ATTEMPTS + 1 }).attempts,
    null,
  );
  assert.equal(
    sanitizeDecisionLeg({ leg: "yahoo", status: "ok", attempts: 999 }).attempts,
    null,
  );
});

// Otherwise-eligible row: EUR ETF passes the gate at 15 bps.
const ELIGIBLE = { symbol: "IWDA.AS", category: "etfs", currency: "EUR" };

test("P1 cost: garbage kind never counts eligible (fail closed)", () => {
  for (const kind of [42, true, {}, [], "", "   ", "garbage-kind", "constructor", "__proto__"]) {
    const s = summarizeCostEligibility([{ ...ELIGIBLE, kind } as never]);
    assert.equal(s.eligible, 0, JSON.stringify(kind));
    assert.equal(s.complete, 0, JSON.stringify(kind));
    assert.equal(s.by_reason.kind_unknown, 1, JSON.stringify(kind));
    assert.deepEqual(s.eligible_symbols, [], JSON.stringify(kind));
    assert.equal(s.complete_cost_bps.count, 0, JSON.stringify(kind));
  }
  // Absent/null kind is a plain instrument: still eligible.
  for (const kind of [undefined, null]) {
    const s = summarizeCostEligibility([{ ...ELIGIBLE, kind }]);
    assert.equal(s.eligible, 1, String(kind));
  }
  // Known excluded kinds keep their deliberate reason, case/space tolerant.
  const excluded = summarizeCostEligibility([{ ...ELIGIBLE, kind: " Meme-Coin " }]);
  assert.equal(excluded.eligible, 0);
  assert.equal(excluded.by_reason.kind_excluded, 1);
});

test("P1 cost: empty/missing/non-string symbol never counts eligible", () => {
  for (const symbol of ["", "   ", undefined, null, 42, {}]) {
    const s = summarizeCostEligibility([{ ...ELIGIBLE, symbol } as never]);
    assert.equal(s.eligible, 0, JSON.stringify(symbol));
    assert.equal(s.complete, 0, JSON.stringify(symbol));
    assert.equal(s.by_reason.symbol_unknown, 1, JSON.stringify(symbol));
    assert.deepEqual(s.eligible_symbols, [], JSON.stringify(symbol));
    assert.equal(s.complete_cost_bps.count, 0, JSON.stringify(symbol));
  }
  // Symbol identity is the more fundamental blocker than a garbage kind.
  const both = summarizeCostEligibility([{ ...ELIGIBLE, symbol: "", kind: 42 } as never]);
  assert.equal(both.by_reason.symbol_unknown, 1);
  assert.equal(both.eligible, 0);
  // A real symbol still passes; reasons still sum to total in a mix.
  const mixed = summarizeCostEligibility([
    ELIGIBLE,
    { ...ELIGIBLE, symbol: "" },
    { ...ELIGIBLE, symbol: "AI.PA", kind: "garbage" },
  ]);
  assert.equal(mixed.eligible, 1);
  assert.deepEqual(mixed.eligible_symbols, ["IWDA.AS"]);
  assert.equal(
    Object.values(mixed.by_reason).reduce((a, b) => a + (b ?? 0), 0),
    mixed.total,
  );
});

test("P1 cost: prototype-key category is an own key, not prototype pollution", () => {
  const s = summarizeCostEligibility([
    { symbol: "XYZ", category: "__proto__", currency: "EUR" },
    { symbol: "ABC", category: "constructor", currency: "EUR" },
  ]);
  assert.equal(s.total, 2);
  assert.equal(s.eligible, 0);
  assert.ok(Object.prototype.hasOwnProperty.call(s.by_category, "__proto__"));
  assert.equal(s.by_category["__proto__"].total, 1);
  assert.equal(s.by_category["constructor"].total, 1);
  const stored = JSON.parse(JSON.stringify(s));
  assert.equal(stored.by_category["__proto__"].total, 1);
  assert.equal({}.polluted, undefined);
});

test("P2 trace review: non-integer latency/attempts rejected, no rounding into range", () => {
  // The review probes: just over the bound by a fraction.
  assert.equal(
    sanitizeDecisionLeg({ leg: "yahoo", status: "ok", latencyMs: 600_000.4 }).latency_ms,
    null,
  );
  assert.equal(
    sanitizeDecisionLeg({ leg: "yahoo", status: "ok", attempts: 10.4 }).attempts,
    null,
  );
  // Any non-integer is rejected, in-range or not: no rounded fabrication.
  for (const bad of [120.4, 599_999.6, -0.4, 0.5]) {
    assert.equal(
      sanitizeDecisionLeg({ leg: "yahoo", status: "ok", latencyMs: bad }).latency_ms,
      null, String(bad),
    );
  }
  for (const bad of [1.5, 9.6, -0.1]) {
    assert.equal(
      sanitizeDecisionLeg({ leg: "yahoo", status: "ok", attempts: bad }).attempts,
      null, String(bad),
    );
  }
  // Exact integers at the bounds still pass.
  const atBounds = sanitizeDecisionLeg({
    leg: "yahoo", status: "ok", latencyMs: 0, attempts: 0,
  });
  assert.equal(atBounds.latency_ms, 0);
  assert.equal(atBounds.attempts, 0);
});

test("P1 cost review: garbage symbols never eligible and never echoed", () => {
  const garbage = [
    "__proto__", "constructor", "prototype", "user@example.com",
    '"><script>alert(1)</script>', "A".repeat(33), "A B", "-ABC",
    "ABC@", "_ABC", "ABC$", "iwda.as ", // trailing space trims: valid, see below
  ];
  for (const symbol of garbage.slice(0, -1)) {
    const s = summarizeCostEligibility([{ ...ELIGIBLE, symbol }]);
    assert.equal(s.eligible, 0, symbol);
    assert.equal(s.complete, 0, symbol);
    assert.equal(s.by_reason.symbol_unknown, 1, symbol);
    assert.deepEqual(s.eligible_symbols, [], symbol);
    assert.equal(s.complete_cost_bps.count, 0, symbol);
    assert.ok(!JSON.stringify(s).includes(symbol.trim()), symbol);
  }
  // Real Yahoo shapes from the universe stay valid identities:
  // index (^), forex/futures (=), dotted and hyphenated tickers.
  for (const [symbol, category] of [
    ["^GSPC", "indices"], ["EURUSD=X", "forex"], ["GC=F", "commodities"],
    ["BTC-USD", "crypto"], ["AI.PA", "companies"],
  ] as const) {
    const s = summarizeCostEligibility([{ symbol, category, currency: "EUR" }]);
    assert.equal(s.by_reason.symbol_unknown, undefined, symbol);
  }
  const lower = summarizeCostEligibility([{ ...ELIGIBLE, symbol: " iwda.as " }]);
  assert.equal(lower.eligible, 1);
  assert.deepEqual(lower.eligible_symbols, ["IWDA.AS"]);
});

test("P1 cost review: category echo bounded by length/charset", () => {
  const long = "a".repeat(100);
  const s = summarizeCostEligibility([
    { symbol: "IWDA.AS", category: "user@example.com", currency: "EUR" },
    { symbol: "IWDA.AS", category: '"><script>alert(1)</script>', currency: "EUR" },
    { symbol: "IWDA.AS", category: long, currency: "EUR" },
    { symbol: "IWDA.AS", category: "my category", currency: "EUR" },
    { symbol: "IWDA.AS", category: "b".repeat(33), currency: "EUR" },
    { ...ELIGIBLE, category: " ETFs " },
  ]);
  // Every garbage category collapses to the bounded "unknown" key.
  assert.deepEqual(Object.keys(s.by_category).sort(), ["etfs", "unknown"]);
  assert.equal(s.by_category.unknown.total, 5);
  assert.equal(s.by_category.etfs.eligible, 1);
  const json = JSON.stringify(s);
  for (const payload of ["user@example.com", "script", long, "my category"]) {
    assert.ok(!json.includes(payload), payload);
  }
  // Bounded labels incl. prototype keys remain own keys (prior P1).
  const proto = summarizeCostEligibility([
    { symbol: "XYZ", category: "__proto__", currency: "EUR" },
  ]);
  assert.ok(Object.prototype.hasOwnProperty.call(proto.by_category, "__proto__"));
});
