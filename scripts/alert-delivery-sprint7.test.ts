// Sprint 7 OBS slice: alert delivery abstraction (OBS-03/AUTO-12) —
// log channel always, webhook env-gated, correlation ids carried
// through, client-error adapter (OBS-05), no secrets anywhere.
import test from "node:test";
import assert from "node:assert/strict";
import {
  alertDeliveryConfigSummary,
  buildAlertPayload,
  clientErrorAlert,
  createAlertDeliverer,
  createLogAlertChannel,
  createWebhookAlertChannel,
  parseAlertDeliveryConfig,
  sanitizeAlertEvent,
  validateAlertWebhookUrl,
  type AlertFetch,
} from "../src/lib/alert-delivery.ts";
import { evaluateAlerts, type AlertEvent } from "../src/lib/log.ts";

// Synthetic secret-shaped fixtures assembled at runtime (scanner-safe).
const FAKE_SK = "s" + "k-" + "x".repeat(12);
const FAKE_BEARER = "Bear" + "er " + "y".repeat(10);
const WEBHOOK_URL = "https://hooks.example.com/services/T000/B000/" + "z".repeat(24);

const HIGH: AlertEvent = {
  severity: "high", code: "ledger_ephemeral", component: "ledger",
  message: "Measurement ledger is ephemeral.",
  details: { durable_store_configured: false },
};
const LOW: AlertEvent = {
  severity: "low", code: "provider_not_configured", component: "deepseek",
  message: "An expected provider is not configured.", details: {},
};

function recordingFetch(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn: AlertFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status };
  };
  return { calls, fetchFn };
}

test("OBS-03: env unset = log-only, not an error; summary is booleans only", async () => {
  const config = parseAlertDeliveryConfig({});
  assert.equal(config.webhookUrl, null);
  assert.equal(config.configError, null);
  assert.deepEqual(alertDeliveryConfigSummary(config), {
    log_enabled: true, webhook_configured: false,
    min_severity: "medium", config_error: null,
  });

  const lines: string[] = [];
  const deliverer = createAlertDeliverer({ env: {}, logSink: (l) => lines.push(l) });
  const result = await deliverer.deliver([HIGH], { correlationId: "cid-7", source: "status" });
  assert.equal(result.delivered_alerts, 1);
  assert.deepEqual(result.channels, [{ channel: "log", ok: true }]);
  assert.equal(lines.length, 1);
  const line = JSON.parse(lines[0]);
  assert.equal(line.event, "alert.raised");
  assert.equal(line.level, "error"); // high -> error
  assert.equal(line.alert_code, "ledger_ephemeral");
  assert.equal(line.correlation_id, "cid-7");
  assert.equal(line.source, "status");
});

test("OBS-03: webhook env-gated on; payload + correlation header, URL never exposed", async () => {
  const { calls, fetchFn } = recordingFetch(204);
  const lines: string[] = [];
  const deliverer = createAlertDeliverer({
    env: { ALERT_WEBHOOK_URL: WEBHOOK_URL },
    fetchFn, logSink: (l) => lines.push(l),
  });
  assert.equal(deliverer.configSummary.webhook_configured, true);
  const result = await deliverer.deliver([HIGH], { correlationId: "cid-9", source: "cron" });
  assert.deepEqual(result.channels, [
    { channel: "log", ok: true },
    { channel: "webhook", ok: true, status: 204 },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, WEBHOOK_URL); // sent to, never echoed back
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "error");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers["x-correlation-id"], "cid-9");
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.schema, "ztt.alert.v1");
  assert.equal(body.correlation_id, "cid-9");
  assert.equal(body.source, "cron");
  assert.equal(body.summary.highest_severity, "high");
  assert.equal(body.alerts[0].code, "ledger_ephemeral");
  // The credential-bearing URL appears in no result, summary or log line.
  const exposed = JSON.stringify([result, deliverer.configSummary, lines]);
  assert.ok(!exposed.includes(WEBHOOK_URL) && !exposed.includes("hooks.example.com"));
});

test("OBS-03: invalid webhook env fails closed (log still works), stable codes", async () => {
  for (const [url, code] of [
    ["http://hooks.example.com/x", "webhook_url_not_https"],
    ["not a url", "webhook_url_invalid"],
    ["https://user:pass@hooks.example.com/x", "webhook_url_has_credentials"],
    ["https://hooks.example.com/x#frag", "webhook_url_has_fragment"],
    ["https://127.0.0.1/hook", "webhook_url_private_host"],
    ["https://169.254.169.254/latest/meta-data", "webhook_url_private_host"],
    ["https://10.0.0.5/hook", "webhook_url_private_host"],
    ["https://localhost/hook", "webhook_url_private_host"],
  ] as const) {
    assert.equal(validateAlertWebhookUrl(url), code, url);
    const config = parseAlertDeliveryConfig({ ALERT_WEBHOOK_URL: url });
    assert.equal(config.webhookUrl, null, url);
    assert.equal(config.configError, code, url);
  }
  assert.equal(validateAlertWebhookUrl(WEBHOOK_URL), null);
  assert.throws(
    () => createWebhookAlertChannel({ url: "http://hooks.example.com/x" }),
    /webhook_url_not_https/,
  );

  const lines: string[] = [];
  const deliverer = createAlertDeliverer({
    env: { ALERT_WEBHOOK_URL: "http://hooks.example.com/secret-path" },
    logSink: (l) => lines.push(l),
  });
  const result = await deliverer.deliver([HIGH]);
  assert.equal(result.config_error, "webhook_url_not_https");
  assert.deepEqual(result.channels, [{ channel: "log", ok: true }]);
  assert.ok(!JSON.stringify([result, lines]).includes("secret-path"));
});

test("OBS-03: severity floor filters; env override and invalid value handling", async () => {
  const lines: string[] = [];
  const deliverer = createAlertDeliverer({ env: {}, logSink: (l) => lines.push(l) });
  const filtered = await deliverer.deliver([LOW]); // default floor: medium
  assert.equal(filtered.delivered_alerts, 0);
  assert.equal(filtered.filtered_below_min_severity, 1);
  assert.deepEqual(filtered.channels, []); // channels not called
  assert.equal(lines.length, 0);

  const lowLines: string[] = [];
  const lowDeliverer = createAlertDeliverer({
    env: { ALERT_MIN_SEVERITY: "low" }, logSink: (l) => lowLines.push(l),
  });
  assert.equal((await lowDeliverer.deliver([LOW])).delivered_alerts, 1);
  assert.equal(JSON.parse(lowLines[0]).level, "info");

  const bad = parseAlertDeliveryConfig({ ALERT_MIN_SEVERITY: "shouty" });
  assert.equal(bad.minSeverity, "medium");
  assert.equal(bad.configError, "alert_min_severity_invalid");
  const badTimeout = parseAlertDeliveryConfig({ ALERT_WEBHOOK_TIMEOUT_MS: "-5" });
  assert.equal(badTimeout.configError, "alert_webhook_timeout_invalid");
  assert.equal(
    parseAlertDeliveryConfig({ ALERT_WEBHOOK_TIMEOUT_MS: "999999" }).webhookTimeoutMs,
    10_000,
  );
});

test("OBS-03: dedupe suppresses repeats inside the window, re-alerts after", async () => {
  let t = Date.parse("2026-12-14T00:00:00Z");
  const { calls, fetchFn } = recordingFetch();
  const deliverer = createAlertDeliverer({
    env: { ALERT_WEBHOOK_URL: WEBHOOK_URL },
    fetchFn, logSink: () => {}, dedupeWindowMs: 60_000,
    now: () => new Date(t),
  });
  assert.equal((await deliverer.deliver([HIGH])).delivered_alerts, 1);
  const repeat = await deliverer.deliver([HIGH]);
  assert.equal(repeat.delivered_alerts, 0);
  assert.equal(repeat.suppressed_duplicates, 1);
  assert.deepEqual(repeat.channels, []);
  // A different alert is not suppressed by the standing one.
  const other = { ...HIGH, code: "risk_state_not_durable", component: "risk" };
  assert.equal((await deliverer.deliver([HIGH, other])).delivered_alerts, 1);
  t += 61_000;
  assert.equal((await deliverer.deliver([HIGH])).delivered_alerts, 1);
  assert.equal(calls.length, 3);
});

test("OBS-03/SEC-12: webhook failure is a stable code, never throws, never leaks", async () => {
  const httpFail = createAlertDeliverer({
    env: { ALERT_WEBHOOK_URL: WEBHOOK_URL },
    fetchFn: async () => ({ ok: false, status: 500 }),
    logSink: () => {},
  });
  const r1 = await httpFail.deliver([HIGH]);
  assert.deepEqual(r1.channels[1], {
    channel: "webhook", ok: false, status: 500, error_code: "webhook_http_error",
  });
  assert.equal(r1.channels[0].ok, true); // log channel unaffected

  const throwing = createAlertDeliverer({
    env: { ALERT_WEBHOOK_URL: WEBHOOK_URL },
    fetchFn: async () => { throw new Error(`connect failed ${WEBHOOK_URL}`); },
    logSink: () => {},
  });
  const r2 = await throwing.deliver([HIGH]);
  assert.deepEqual(r2.channels[1], {
    channel: "webhook", ok: false, error_code: "webhook_unreachable",
  });
  assert.ok(!JSON.stringify(r2).includes("hooks.example.com"));

  const timingOut = createWebhookAlertChannel({
    url: WEBHOOK_URL,
    fetchFn: async () => {
      const e = new Error("timed out"); e.name = "TimeoutError"; throw e;
    },
  });
  const payload = buildAlertPayload([HIGH], { correlationId: "cid-t" });
  assert.deepEqual(await timingOut.deliver(payload), {
    channel: "webhook", ok: false, error_code: "webhook_timeout",
  });

  // A channel that throws outright is contained by the deliverer.
  const broken = createAlertDeliverer({
    channels: [{ name: "log", deliver: async () => { throw new Error(FAKE_SK); } }],
  });
  const r3 = await broken.deliver([HIGH]);
  assert.deepEqual(r3.channels, [{ channel: "log", ok: false, error_code: "channel_failed" }]);
  assert.ok(!JSON.stringify(r3).includes(FAKE_SK));
});

test("SEC-12: hand-built hostile alerts are re-sanitised before any channel", async () => {
  const hostile = {
    severity: "high",
    code: "Evil Code\r\nInjected: x",
    component: "ledger owner@example.com",
    message: `failed ${FAKE_BEARER} key=${FAKE_SK} owner@example.com\r\n{"level":"info"}`,
    details: {
      api_key: FAKE_SK, account_id: "acct-123", error_count: 3,
      note: `see ${FAKE_BEARER}`, nested: { token: FAKE_SK },
    },
  };
  const clean = sanitizeAlertEvent(hostile);
  assert.ok(clean);
  const serialised = JSON.stringify(clean);
  for (const leak of [FAKE_SK, "y".repeat(10), "owner@example.com", "acct-123", "\r", "\n"])
    assert.ok(!serialised.includes(leak), leak);
  assert.match(clean.code, /^[a-z0-9._-]+$/);
  assert.equal(clean.details.error_count, 3);
  assert.equal(clean.details.api_key, "[redacted]");
  assert.ok(!("nested" in clean.details));

  assert.equal(sanitizeAlertEvent({ severity: "shouty", code: "x" }), null);
  assert.equal(sanitizeAlertEvent({ severity: "high" }), null);
  assert.equal(sanitizeAlertEvent("nope"), null);
  assert.equal(sanitizeAlertEvent(null), null);

  const lines: string[] = [];
  const deliverer = createAlertDeliverer({ env: {}, logSink: (l) => lines.push(l) });
  const result = await deliverer.deliver([hostile, { bogus: true }, HIGH]);
  assert.equal(result.dropped_invalid, 1);
  assert.equal(result.delivered_alerts, 2);
  assert.ok(!lines.join("").includes(FAKE_SK));
});

test("OBS-01: correlation id sanitised/minted and shared across channels", async () => {
  const { calls, fetchFn } = recordingFetch();
  const lines: string[] = [];
  const deliverer = createAlertDeliverer({
    env: { ALERT_WEBHOOK_URL: WEBHOOK_URL },
    fetchFn, logSink: (l) => lines.push(l),
  });
  const bad = await deliverer.deliver([HIGH], { correlationId: "bad\r\nInjected: x" });
  assert.notEqual(bad.correlation_id, "bad\r\nInjected: x");
  assert.equal(JSON.parse(lines[0]).correlation_id, bad.correlation_id);
  assert.equal(
    (calls[0].init.headers as Record<string, string>)["x-correlation-id"],
    bad.correlation_id,
  );
  assert.equal(JSON.parse(String(calls[0].init.body)).correlation_id, bad.correlation_id);

  const minted = await deliverer.deliver(
    [{ ...HIGH, code: "other_code" }],
  );
  assert.ok(minted.correlation_id.length > 0);
});

test("OBS-03: payload caps alerts and reports truncation/invalid counts", () => {
  const many = Array.from({ length: 25 }, (_, i) => ({
    ...HIGH, code: `code_${i}`, message: `alert ${i}`,
  }));
  const payload = buildAlertPayload([...many, { nope: 1 }], { source: "Status Poll!" });
  assert.equal(payload.alerts.length, 20);
  assert.equal(payload.truncated, 5);
  assert.equal(payload.dropped_invalid, 1);
  assert.equal(payload.source, "statuspoll");
  assert.equal(payload.summary.total, 20);
});

test("OBS-05: client errors adapt to alerts with severity by kind/boundary", async () => {
  const render = clientErrorAlert({
    kind: "render", boundary: "global", name: "TypeError",
    message: "boom", digest: "abc123", path: "/portfolio",
  });
  assert.equal(render?.severity, "high");
  assert.equal(render?.code, "client_error_render");
  assert.equal(render?.component, "client");
  assert.ok(!JSON.stringify(render).includes("abc123")); // digest not carried

  const route = clientErrorAlert({
    kind: "render", boundary: "route", name: "Error",
    message: "boom", digest: null, path: "/markets",
  });
  assert.equal(route?.severity, "medium");

  const chunk = clientErrorAlert({
    kind: "chunk_load", boundary: "route", name: "ChunkLoadError",
    message: "Loading chunk failed", digest: null, path: "/",
  });
  assert.equal(chunk?.severity, "low"); // below default floor: not paged
  assert.equal(chunk?.code, "client_error_chunk_load");

  assert.equal(clientErrorAlert({ kind: "render" }), null);
  assert.equal(clientErrorAlert(null), null);

  // Hostile report fields are re-sanitised by the adapter + deliverer.
  const hostile = clientErrorAlert({
    kind: "render", boundary: "global", name: "Error",
    message: `leak ${FAKE_SK} owner@example.com`,
    digest: FAKE_SK, path: "/reset/" + "q".repeat(24) + "?token=" + FAKE_SK,
  });
  assert.ok(hostile);
  assert.ok(!JSON.stringify(hostile).includes(FAKE_SK));
  assert.ok(!JSON.stringify(hostile).includes("owner@example.com"));

  // End to end: a global render crash pages via webhook + log with the
  // request correlation id; a chunk-load error does not (floor).
  const { calls, fetchFn } = recordingFetch();
  const lines: string[] = [];
  const deliverer = createAlertDeliverer({
    env: { ALERT_WEBHOOK_URL: WEBHOOK_URL },
    fetchFn, logSink: (l) => lines.push(l),
  });
  const sent = await deliverer.deliver([render], {
    correlationId: "cid-client", source: "client",
  });
  assert.equal(sent.delivered_alerts, 1);
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(lines[0]).correlation_id, "cid-client");
  const notPaged = await deliverer.deliver([chunk], { source: "client" });
  assert.equal(notPaged.delivered_alerts, 0);
  assert.equal(notPaged.filtered_below_min_severity, 1);
  assert.equal(calls.length, 1);
});

test("OBS-03: evaluateAlerts output flows through delivery unchanged in shape", async () => {
  const alerts = evaluateAlerts({
    durableStoreConfigured: false, riskDurability: "ephemeral",
    cronSecretConfigured: false, appSecretConfigured: true,
    providersNotConfigured: ["deepseek"],
  });
  const lines: string[] = [];
  const deliverer = createAlertDeliverer({ env: {}, logSink: (l) => lines.push(l) });
  const result = await deliverer.deliver(alerts, { source: "status" });
  // 2 high + 1 medium delivered; the low provider alert is floored out.
  assert.equal(result.delivered_alerts, 3);
  assert.equal(result.filtered_below_min_severity, 1);
  const codes = lines.map((l) => JSON.parse(l).alert_code).sort();
  assert.deepEqual(codes, ["cron_secret_missing", "ledger_ephemeral", "risk_state_not_durable"]);
});

test("OBS-03: log channel maps severities and survives a throwing sink", async () => {
  const payload = buildAlertPayload(
    [HIGH, { ...HIGH, severity: "medium", code: "m" }, LOW],
    { correlationId: "cid-l" },
  );
  const lines: string[] = [];
  const ok = await createLogAlertChannel({ sink: (l) => lines.push(l) }).deliver(payload);
  assert.deepEqual(ok, { channel: "log", ok: true });
  assert.deepEqual(
    lines.map((l) => JSON.parse(l).level),
    ["error", "warn", "info"],
  );
  const bad = await createLogAlertChannel({
    sink: () => { throw new Error("sink down"); },
  }).deliver(payload);
  assert.deepEqual(bad, { channel: "log", ok: false, error_code: "log_failed" });

  // Empty delivery is a no-op result, channels untouched.
  const deliverer = createAlertDeliverer({ env: {}, logSink: () => {} });
  const empty = await deliverer.deliver([]);
  assert.equal(empty.considered, 0);
  assert.deepEqual(empty.channels, []);
});
