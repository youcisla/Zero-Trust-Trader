// Sprint 7 ETORO slice — verified against eToro primary docs
// (api-portal.etoro.com, OpenAPI v1.461.0, 2026-12-14):
// exact read-only scopes, aggregate-portfolio endpoint, error
// taxonomy, fetched-at/snapshot staleness.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  EtoroError,
  ETORO_FUTURE_READ_SCOPES,
  ETORO_OAUTH_SCOPES,
  ETORO_SCOPE_PARAM,
  etoroFreshness,
  etoroHumanError,
  fetchAggregate,
  fetchPortfolioSummary,
  sanitizeEtoroAggregate,
} from "../src/lib/etoro.ts";

const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function stubFetch(handler: (url: string) => Response) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input instanceof URL ? input.href : input);
    calls.push(url);
    return handler(url);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

test("S7 scopes: only exact registered scopes, no openid", () => {
  // Builders Portal inspection 2026-12-14 proved the prefixed read
  // scopes are registered; openid alone never returned, and eToro
  // docs require openid plus API scopes for an ID token.
  assert.deepEqual([...ETORO_OAUTH_SCOPES], [
    "email",
    "profile",
    "etoro-public:trade.real:read",
    "etoro-public:trade.demo:read",
    "etoro-public:market-data:read",
    "etoro-public:money.balance:read",
  ]);
  assert.equal(
    ETORO_SCOPE_PARAM,
    "email profile etoro-public:trade.real:read etoro-public:trade.demo:read etoro-public:market-data:read etoro-public:money.balance:read",
  );
  assert.ok(!ETORO_SCOPE_PARAM.includes("openid"));
  assert.deepEqual([...ETORO_FUTURE_READ_SCOPES], [
    "etoro-public:trade.real:read",
    "etoro-public:trade.demo:read",
    "etoro-public:market-data:read",
    "etoro-public:money.balance:read",
  ]);
  assert.ok(ETORO_SCOPE_PARAM.includes("etoro-public:trade.real:read"));
  assert.ok(!ETORO_SCOPE_PARAM.includes("write"));
  assert.ok(ETORO_SCOPE_PARAM.includes("money.balance:read"));
  // Wired into authorize + health, not just documented.
  const connect = readFileSync("src/app/api/connect/route.ts", "utf8");
  assert.match(connect, /scope: ETORO_SCOPE_PARAM/);
  const health = readFileSync("src/app/api/etoro/health/route.ts", "utf8");
  assert.match(health, /scopes_requested: ETORO_OAUTH_SCOPES/);
  assert.match(health, /scopes_read_requested: ETORO_FUTURE_READ_SCOPES/);
  assert.match(health, /aggregate-portfolio/);
});

test("S7 error taxonomy: category + retryable per status", () => {
  const cases: [number, string, string, boolean][] = [
    [401, "etoro_token_expired", "auth_expired", false],
    [403, "etoro_forbidden", "forbidden_scope", false],
    [429, "etoro_rate_limited", "rate_limited", true],
    [400, "etoro_bad_request", "bad_request", false],
    [422, "etoro_bad_request", "bad_request", false],
    [404, "etoro_not_found", "not_found", false],
    [503, "etoro_unavailable", "provider_unavailable", true],
  ];
  for (const [status, code, category, retryable] of cases) {
    const e = etoroHumanError(status, "your portfolio");
    assert.equal(e.code, code, String(status));
    assert.equal(e.category, category, String(status));
    assert.equal(e.retryable, retryable, String(status));
    assert.equal(e.retryAfterSeconds, null);
  }
});

test("S7 freshness: stale after 90s, unknown/future is stale", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  assert.deepEqual(etoroFreshness("2026-12-14T11:59:30Z", now),
    { ageSeconds: 30, stale: false, staleAfterSeconds: 90 });
  assert.equal(etoroFreshness("2026-12-14T11:58:00Z", now).stale, true);
  assert.equal(etoroFreshness(null, now).stale, true);
  assert.equal(etoroFreshness("garbage", now).ageSeconds, null);
  assert.equal(etoroFreshness("2026-12-14T13:00:00Z", now).stale, true);
});

const AGGREGATE = {
  cid: 4498,
  timestamp: "2026-12-14T11:59:00.000Z",
  accountCurrency: "usd",
  accountTotals: {
    accountAvailableCash: 4320.84, accountFrozenCash: 10,
    accountCurrentPnl: -300.35, accountTotalValue: 5154.48,
    accountTotalUsedMargin: 1133.99, accountBalance: 4330.84,
    secretExtra: 1,
  },
  instrumentAggregates: [{
    instrumentId: 100000, assetCurrency: "USD",
    totalMarginAccountCurrency: 849.86, accountCurrencyReturn: -225.3,
    netUnits: 0.008076, avgOpenRate: 105233.5, internalNote: "strip",
  }, { instrumentId: -1, totalMarginAccountCurrency: "x" }],
  mirrors: [{
    mirrorId: 1869651, mirrorAvailableCash: 0.04,
    mirrorTotals: { mirrorLiquidationValue: 209.08, mirrorPositionsPnl: -75.05 },
    instrumentAggregates: [],
  }],
};

test("S7 aggregate sanitiser: allowlist, cid/mirrorId stripped", () => {
  const out = sanitizeEtoroAggregate(AGGREGATE);
  assert.equal(out.snapshotAt, "2026-12-14T11:59:00.000Z");
  assert.equal(out.accountCurrency, "USD");
  assert.equal(out.accountTotals.accountAvailableCash, 4320.84);
  assert.equal(out.instrumentAggregates[0].accountCurrencyReturn, -225.3);
  const text = JSON.stringify(out);
  assert.ok(!text.includes("4498") && !text.includes("1869651"));
  assert.ok(!text.includes("secretExtra") && !text.includes("strip"));
  assert.equal(out.truncated, false);
  assert.equal(sanitizeEtoroAggregate(null).snapshotAt, null);
  assert.deepEqual(sanitizeEtoroAggregate("x").accountTotals, {});
});

test("S7 fetchAggregate hits account-correct aggregate endpoint", async () => {
  const stub = stubFetch(() => jsonRes(AGGREGATE));
  try {
    await fetchAggregate("access-token", "real");
    await fetchAggregate("access-token", "demo");
    assert.ok(stub.calls[0].endsWith("/api/v1/trading/info/aggregate-portfolio"));
    assert.ok(stub.calls[1].endsWith("/api/v1/trading/info/demo/aggregate-portfolio"));
    await assert.rejects(fetchAggregate("access-token", "junk" as never),
      (e: unknown) => e instanceof EtoroError && e.code === "bad_account");
    assert.equal(stub.calls.length, 2, "bad account must not fetch");
  } finally { stub.restore(); }
});

test("S7 summary: aggregate attached; 403 aggregate degrades with warning", async () => {
  const portfolio = { clientPortfolio: { credit: 100, positions: [], mirrors: [], orders: [], ordersForOpen: [] } };
  let stub = stubFetch((url) =>
    url.includes("aggregate-portfolio") ? jsonRes(AGGREGATE) : jsonRes(portfolio));
  try {
    const out = await fetchPortfolioSummary("access-token", "real");
    assert.equal(out.aggregate?.accountTotals.accountTotalValue, 5154.48);
    assert.ok(Number.isFinite(Date.parse(out.fetchedAt)));
    assert.deepEqual(out.warnings, []);
  } finally { stub.restore(); }

  stub = stubFetch((url) =>
    url.includes("aggregate-portfolio") ? jsonRes({}, 403) : jsonRes(portfolio));
  try {
    const out = await fetchPortfolioSummary("access-token", "real");
    assert.equal(out.aggregate, null);
    assert.equal(out.summary.cash, 100, "breakdown still served");
    assert.match(out.warnings.join(" "), /Aggregate account totals unavailable.*etoro_forbidden/);
  } finally { stub.restore(); }
});

test("S7 rate limit: Retry-After surfaced, bounded", async () => {
  const stub = stubFetch(() => jsonRes({}, 429, { "retry-after": "42" }));
  try {
    await assert.rejects(fetchAggregate("access-token", "real"),
      (e: unknown) => e instanceof EtoroError &&
        e.code === "etoro_rate_limited" && e.retryable &&
        e.retryAfterSeconds === 42);
  } finally { stub.restore(); }
});
