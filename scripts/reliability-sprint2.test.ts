// Sprint 2 slice D: provider reliability (AUTO-05/REL-04), boundary
// validation (ARCH-11), structured logs (OBS-01), readiness (OBS-03).
// Fake fetch + fake clock + recorded sleeps: fully deterministic, no
// network. Each test injects a fresh fake fetch, which also scopes
// the coalescing/negative caches (see scopeFor in yahoo.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchCloses, ohlcvFor, parseYahooChart, type YahooDeps } from "../src/lib/yahoo.ts";
import { buildReadiness, createLogger, formatLogLine, providerErrorCode, redactForLog } from "../src/lib/log.ts";

function chartPayload(n = 40, close: unknown[] | null = null) {
  const ts = Array.from({ length: n }, (_, i) => 1_700_000_000 + i * 86_400);
  const closes = close ?? Array.from({ length: n }, (_, i) => 100 + i);
  return {
    chart: {
      result: [{
        meta: { currency: "USD" },
        timestamp: ts,
        indicators: {
          quote: [{ open: closes, high: closes, low: closes, close: closes, volume: Array(n).fill(1000) }],
          adjclose: [{ adjclose: closes }],
        },
      }],
      error: null,
    },
  };
}

type FakeRes = { ok: boolean; status: number; headers: { get: (k: string) => string | null }; json: () => Promise<unknown> };
const res = (status: number, body: unknown = chartPayload(), headers: Record<string, string> = {}): FakeRes => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body,
});

/** deps with recorded sleeps; random()=0.5 makes backoff == base delay. */
function harness(handler: (call: number, url: string) => Promise<FakeRes> | FakeRes) {
  let calls = 0;
  let t = 1_700_100_000_000;
  const sleeps: number[] = [];
  const lines: string[] = [];
  const fetchFn = (async (url: string) => handler(++calls, String(url))) as unknown as typeof fetch;
  const deps: YahooDeps = {
    fetchFn,
    now: () => t,
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
    correlationId: "test-cid",
    logSink: (l) => lines.push(l),
  };
  return { deps, sleeps, lines, calls: () => calls, advance: (ms: number) => { t += ms; } };
}

test("429 then success: one bounded retry with backoff, real bars returned", async () => {
  const h = harness((c) => (c === 1 ? res(429) : res(200)));
  const r = await fetchCloses("AAPL", h.deps);
  assert.equal(r.error, null);
  assert.equal(r.closes.length, 40);
  assert.equal(h.calls(), 2);
  assert.deepEqual(h.sleeps, [250]);
  const retry = JSON.parse(h.lines[0]);
  assert.equal(retry.event, "yahoo.retry");
  assert.equal(retry.correlation_id, "test-cid");
  assert.equal(retry.error, "HTTP 429");
});

test("persistent 503 exhausts at 3 attempts, error code only, no invented bars", async () => {
  const h = harness(() => res(503));
  const r = await fetchCloses("AAPL", h.deps);
  assert.equal(r.error, "HTTP 503");
  assert.deepEqual(r.closes, []);
  assert.equal(h.calls(), 3);
  assert.deepEqual(h.sleeps, [250, 750]);
});

test("non-transient 404 is not retried", async () => {
  const h = harness(() => res(404));
  const r = await fetchCloses("NOPE", h.deps);
  assert.equal(r.error, "HTTP 404");
  assert.equal(h.calls(), 1);
  assert.deepEqual(h.sleeps, []);
});

test("Retry-After is honoured but capped", async () => {
  const h = harness((c) => (c === 1 ? res(429, {}, { "retry-after": "60" }) : res(200)));
  const r = await fetchCloses("AAPL", h.deps);
  assert.equal(r.error, null);
  assert.deepEqual(h.sleeps, [2000]);
});

test("network throw retries; timeout maps to a stable code, raw message never surfaces", async () => {
  const h = harness((c) => {
    if (c === 1) throw new Error("socket reset https://x/?token=sekret");
    return res(200);
  });
  assert.equal((await fetchCloses("AAPL", h.deps)).error, null);
  assert.equal(h.calls(), 2);

  const h2 = harness(() => { const e = new Error("timed out token=sekret"); e.name = "TimeoutError"; throw e; });
  const r = await fetchCloses("MSFT", h2.deps);
  assert.equal(r.error, "provider_timeout");
  assert.ok(!JSON.stringify(r).includes("sekret"));
  assert.ok(!h2.lines.join("").includes("sekret"));
  assert.equal(providerErrorCode(new Error("x")), "provider_unavailable");
});

test("identical in-flight calls coalesce into one upstream request", async () => {
  let release!: (v: FakeRes) => void;
  const gate = new Promise<FakeRes>((r) => { release = r; });
  const h = harness(() => gate);
  const p1 = fetchCloses("AAPL", h.deps);
  const p2 = fetchCloses("AAPL", h.deps);
  const p3 = fetchCloses("MSFT", h.deps);
  release(res(200));
  const [a, b] = await Promise.all([p1, p2, p3]);
  assert.equal(h.calls(), 2); // AAPL once + MSFT once
  assert.deepEqual(a.closes, b.closes);
});

test("failures are negative-cached 30s as error codes only, then recovery is seen", async () => {
  const h = harness((c) => (c === 1 ? res(404) : res(200)));
  assert.equal((await fetchCloses("AAPL", h.deps)).error, "HTTP 404");
  const cached = await fetchCloses("AAPL", h.deps);
  assert.equal(cached.error, "HTTP 404");
  assert.deepEqual(cached.closes, []); // failure never masquerades as data
  assert.equal(h.calls(), 1);
  h.advance(30_001);
  const recovered = await fetchCloses("AAPL", h.deps);
  assert.equal(recovered.error, null);
  assert.equal(h.calls(), 2);
});

test("'too few bars' is data, not a provider failure: not negative-cached", async () => {
  const h = harness(() => res(200, chartPayload(5)));
  assert.equal((await fetchCloses("NEW", h.deps)).error, "too few bars");
  assert.equal((await fetchCloses("NEW", h.deps)).error, "too few bars");
  assert.equal(h.calls(), 2);
});

test("ARCH-11: malformed provider shapes are unavailable, never cast through", async () => {
  const bad: unknown[] = [
    null, "nope", {}, { chart: null },
    { chart: { result: null, error: { code: "Not Found" } } },
    { chart: { result: [], error: null } },
    { chart: { result: [{ indicators: { quote: [{ close: [1] }] } }], error: null } }, // no timestamp
    { chart: { result: [{ timestamp: [1], indicators: { quote: [{ close: ["100"] }] } }], error: null } },
    { chart: { result: [{ timestamp: [1], indicators: { quote: [{}] } }], error: null } }, // no close
    { chart: { result: [{ timestamp: "x", indicators: { quote: [{ close: [1] }] } }], error: null } },
    { chart: { result: [{ timestamp: [1], meta: { currency: 7 }, indicators: { quote: [{ close: [1] }] } }], error: null } },
  ];
  for (const b of bad) assert.equal(parseYahooChart(b), null, JSON.stringify(b));
  const good = parseYahooChart(chartPayload(3, [100, null, 102]));
  assert.deepEqual(good?.close, [100, null, 102]); // null bars preserved
  assert.equal(good?.currency, "USD");

  const h = harness(() => res(200, { chart: { result: null, error: { code: "x" } } }));
  const r = await fetchCloses("AAPL", h.deps);
  assert.equal(r.error, "malformed_provider_response");
  assert.deepEqual(r.closes, []);
  await fetchCloses("AAPL", h.deps);
  assert.equal(h.calls(), 1); // malformed is negative-cached too
});

test("null bars stay paired with their timestamps (no date shift)", async () => {
  const closes: (number | null)[] = Array.from({ length: 40 }, (_, i) => 100 + i);
  closes[10] = null;
  const h = harness(() => res(200, chartPayload(40, closes)));
  const r = await fetchCloses("AAPL", h.deps);
  assert.equal(r.closes.length, 39);
  assert.equal(r.timestamps[10], 1_700_000_000 + 11 * 86_400);
  assert.equal(r.closes[10], 111);
});

test("ohlcvFor shares the reliability core and reports gaps honestly", async () => {
  const closes: (number | null)[] = [100, null, 102, 103];
  const h = harness((c) => (c === 1 ? res(500) : res(200, chartPayload(4, closes))));
  const r = await ohlcvFor("AAPL", "1Y", h.deps);
  assert.equal(r.error, null);
  assert.equal(r.candles.length, 3);
  assert.equal(r.coverage.gaps_dropped, 1);
  assert.equal(h.calls(), 2);
});

test("OBS-01: structured line, correlation id, envelope cannot be spoofed", () => {
  const line = formatLogLine("warn", "yahoo.retry",
    { provider: "yahoo", level: "info", ts: "fake", correlation_id: "fake" },
    { correlationId: "cid-1", now: () => new Date("2026-12-14T00:00:00Z") });
  const j = JSON.parse(line);
  assert.equal(j.level, "warn");
  assert.equal(j.ts, "2026-12-14T00:00:00.000Z");
  assert.equal(j.correlation_id, "cid-1");
  assert.equal(j.event, "yahoo.retry");
});

test("OBS-01: secret-like keys and secret-shaped values are redacted at any depth", () => {
  const out = redactForLog({
    api_key: "abc", nested: { Authorization: "Bearer xyz", note: "key sk-1234567890abcdef" },
    msg: "mail me at owner@example.com", ticker: "AAPL", count: 3,
  }) as Record<string, unknown>;
  const s = JSON.stringify(out);
  for (const leak of ["abc", "xyz", "sk-1234567890abcdef", "owner@example.com"])
    assert.ok(!s.includes(leak), leak);
  assert.equal(out.ticker, "AAPL");
  assert.equal(out.count, 3);
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.ok(JSON.stringify(redactForLog(cyclic)).includes("[cycle]"));
});

test("OBS-01: child logger keeps correlation id and base fields", () => {
  const lines: string[] = [];
  const log = createLogger({ correlationId: "cid-9", sink: (l) => lines.push(l), base: { provider: "yahoo" } });
  log.child({ leg: "chart" }).error("yahoo.unavailable", { error: "HTTP 503" });
  const j = JSON.parse(lines[0]);
  assert.equal(j.correlation_id, "cid-9");
  assert.equal(j.provider, "yahoo");
  assert.equal(j.leg, "chart");
  assert.equal(j.level, "error");
});

test("OBS-03: readiness separates blockers from degraded, booleans only", () => {
  const ready = buildReadiness({
    durableStoreConfigured: true, cronSecretConfigured: true, appSecretConfigured: true,
    riskDurability: "durable", deepseekConfigured: true, jevConfigured: true, etoroConfigured: true,
  });
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.reasons, []);
  assert.equal(ready.checks.price_freshness_probed, false);

  const notReady = buildReadiness({
    durableStoreConfigured: false, cronSecretConfigured: false, appSecretConfigured: true,
    riskDurability: "ephemeral", deepseekConfigured: false, jevConfigured: true, etoroConfigured: false,
  });
  assert.equal(notReady.ready, false);
  assert.deepEqual(notReady.blockers,
    ["durable_store_not_configured", "cron_secret_not_configured", "risk_state_not_durable"]);
  assert.deepEqual(notReady.degraded, ["deepseek_not_configured", "etoro_not_configured"]);
  assert.deepEqual(notReady.reasons, [...notReady.blockers, ...notReady.degraded]);
});
