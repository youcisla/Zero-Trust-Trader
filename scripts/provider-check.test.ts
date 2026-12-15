import { test } from "node:test";
import assert from "node:assert/strict";
import { validateDeepSeekText } from "../src/lib/ai.ts";
import { diagnosticSample, providerCheck } from "../src/lib/provider-check.ts";

const clock = () => new Date("2026-03-20T12:00:00Z");
const candles = Array.from({ length: 22 }, (_, i) => ({
  time: clock().getTime() / 1000 - (21 - i) * 86400,
  open: 100 + i, close: 100 + i, high: 101 + i, low: 99 + i, volume: null,
}));
const history = {
  symbol: "SPY", candles, currency: "USD", error: null, price_as_of: clock().toISOString(),
  coverage: { source: "Yahoo Finance", range: "1y", interval: "1d", bars: candles.length,
    first_bar: null, last_bar: null, gaps_dropped: 0, adjusted_close_available: false, note: "" },
};

test("SPY evidence uses only completed bars and rejects stale, invalid or missing data", async () => {
  const sample = await diagnosticSample(async (ticker, timeframe) => {
    assert.equal(ticker, "SPY");
    assert.equal(timeframe, "1Y");
    return history;
  }, clock);
  assert.ok(sample);
  assert.equal(sample.scan.close, 120);
  assert.equal(sample.scan.age_hours, 24);
  assert.equal(sample.scan.high, 121);
  assert.equal(sample.scan.low, 99);
  assert.equal(sample.scan.bars, 21);
  assert.equal(sample.scan.change_intervals, 20);
  const context = { scan: { ...sample.scan, price_change_20_bars_pct: -7.55 } };
  const report = "SCOUT: Close [source: scan.close]\nSKEPTIC: 20 intervals [source: scan.price_change_20_bars_pct]\nCHIEF: Review\nJURY: HOLD Confidence: low";
  assert.equal(validateDeepSeekText(report, context).ok, true);
  assert.equal(validateDeepSeekText(report.replace("20 intervals", "42 intervals"), context).ok, false);
  assert.equal(sample.scan.price_change_20_bars_pct.toFixed(2), "20.00");
  assert.equal(await diagnosticSample(async () => { throw Error("offline"); }, clock), null);
  assert.equal(await diagnosticSample(async () => history, () => new Date("2026-03-25T00:00:00Z")), null);
  for (const change of [
    { symbol: "AAPL" }, { symbol: undefined }, { currency: "EUR" }, { error: "provider failed" }, { coverage: { ...history.coverage, interval: "5m" } },
    { coverage: { ...history.coverage, gaps_dropped: 1 } },
    { candles: [...candles, { ...candles[0], time: clock().getTime() / 1000 + 1 }] },
    { candles: candles.slice(1) }, { candles: [...candles].reverse() },
    { candles: [{ ...candles[0], close: NaN }, ...candles.slice(1)] },
    { candles: [{ ...candles[0], low: 200 }, ...candles.slice(1)] },
    { candles: [candles[1], ...candles.slice(1)] },
  ]) assert.equal(await diagnosticSample(async () => ({ ...history, ...change }), clock), null);
});

test("provider diagnostics stream validated results independently, without model text or decisions", async () => {
  let calls = 0;
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const evidence = await diagnosticSample(async () => history, clock);
  assert.ok(evidence);
  const reader = providerCheck(evidence, async (sample, options) => {
    calls++;
    assert.deepEqual(sample, evidence);
    assert.equal(options?.authorizeRetry?.({provider:"deepseek",attempt:2}), false);
    await waiting;
    return { verdict: "HOLD", reason: "secret", usage: { total_tokens: 123 } };
  }, async (sample, options) => {
    calls++;
    const input = sample as typeof evidence & { base_rate: string };
    assert.deepEqual(input.scan, evidence.scan);
    assert.doesNotMatch(input.diagnostic, /DeepSeek|scout|skeptic/);
    assert.equal(input.base_rate, "not in context");
    assert.equal(options?.authorizeRetry?.({provider:"jev",attempt:2}), false);
    return { verdict: "run", p: 0.3 };
  }).pipeThrough(new TextDecoderStream()).getReader();
  assert.deepEqual(JSON.parse((await reader.read()).value!), { name: "SPY", scan: evidence.scan });
  const first = JSON.parse((await reader.read()).value!);
  assert.equal(first.name, "Jev");
  assert.equal(first.state, "Validated");
  assert.equal(first.p, undefined);
  finish();
  const second = (await reader.read()).value!;
  assert.equal(JSON.parse(second).tokens, 123);
  assert.doesNotMatch(second, /secret|HOLD/);
  assert.equal(calls, 2);
  assert.equal((await reader.read()).done, true);
});

test("rejected, skipped and interrupted calls fail closed", async () => {
  const evidence = await diagnosticSample(async () => history, clock);
  assert.ok(evidence);
  const data = await new Response(providerCheck(evidence, async () => ({ verdict: "error", usage: { attempts: 0 } }),
    async () => { throw Error("secret"); })).text();
  assert.match(data, /Skipped/);
  assert.match(data, /Connection failed/);
  assert.doesNotMatch(data, /Validated|secret/);
  const close = async () => ({ verdict: "error" });
  await providerCheck(evidence, close, close).cancel();
});

test("diagnostics bind symbols to catalogue categories before the request", async () => {
  for (const [ticker, category] of [["AAPL","companies"],["QQQ","etfs"],["BTC-USD","crypto"]]) {
    const sample = await diagnosticSample(async (symbol) => {
      assert.equal(symbol, ticker);
      return { ...history, symbol };
    }, clock, ticker);
    assert.equal(sample?.ticker, ticker);
    assert.equal(sample?.category, category);
  }
  let reads = 0;
  const bad = await diagnosticSample(async () => { reads++; return history; }, clock, "ABC&prompt=trade");
  assert.equal(bad, null);
  assert.equal(reads, 0);
});
