import assert from "node:assert/strict";
import { test } from "node:test";
import { quoteSymbols, watchQuotes } from "../src/lib/quotes.ts";

test("watchlist validates before fetching and preserves first occurrence", () => {
  assert.deepEqual(quoteSymbols("spy, aapl,SPY,btcusd"), ["SPY", "AAPL", "BTC-USD"]);
  for (const raw of [null, "", "AAPL,", "SPY,../foo", Array(13).fill("SPY").join(",")]) {
    assert.equal(quoteSymbols(raw), null);
  }
});

test("watchlist bounds concurrency, orders daily closes and isolates unusable quotes", async () => {
  const now = Date.parse("2026-03-20T15:00:00Z");
  let active = 0, peak = 0;
  const symbols = ["AAPL", "SPY", "MSFT", "QQQ", "NVDA", "BTC-USD"];
  const result = await watchQuotes(symbols, {
    now: () => now,
    fetchFn: async input => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      const url = String(input);
      const t = now / 1000 + (url.includes("MSFT") ? 100 : url.includes("SPY") ? -864000 : 0);
      const close = [url.includes("QQQ") ? -1 : 125, 100, url.includes("NVDA") ? null : 90];
      return Response.json({ chart: { result: [{
        meta: { currency: "USD" }, timestamp: [t, t - 86400, t - 172800],
        indicators: { quote: [{ open: close, high: close, low: close, close }] },
      }] } });
    },
  });
  assert.equal(peak, 4);
  assert.deepEqual(result.quotes.map(q => q.symbol), symbols);
  assert.deepEqual(result.quotes[0], {
    symbol: "AAPL", currency: "USD", price: 125, changePct: 25,
    series: [90, 100, 125], asOf: new Date(now).toISOString(),
  });
  assert.deepEqual(result.quotes.map(q => q.price), [125, null, null, null, 125, 125]);
  assert.equal(result.quotes[4].changePct, null);
});

test("intraday change uses the first reported close, not the previous five-minute bar", async () => {
  const now = 1800000000000;
  const prices = [100, 120, 110];
  const result = await watchQuotes(["SPY"], {
    now: () => now,
    fetchFn: async url => {
      assert.match(String(url), /interval=5m/);
      return Response.json({ chart: { result: [{
        timestamp: [now / 1000 - 600, now / 1000 - 300, now / 1000],
        indicators: { quote: [{ open: prices, high: prices, low: prices, close: prices }] },
      }] } });
    },
  }, "1D");
  assert.ok(Math.abs((result.quotes[0].changePct ?? 0) - 10) < 1e-8);
});
