// summarizePortfolio: eToro payload normalisation. Defensive mapping is
// the contract — fields eToro does not return stay null and are listed in
// `missing`; nothing is invented.
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizePortfolio } from "../src/lib/portfolio.ts";

test("empty / garbage payloads degrade to nulls + missing, never invented numbers", () => {
  for (const raw of [{}, null, undefined, "nope", 42]) {
    const s = summarizePortfolio(raw);
    assert.equal(s.cash, null);
    assert.equal(s.equityEstimate, null);
    assert.deepEqual(s.positions, []);
    assert.equal(s.pendingOrders, 0);
    assert.ok(s.missing.length > 0, "missing cash must be reported");
  }
});

test("cash-only portfolio: equity estimate equals cash, allocation is 100% cash", () => {
  const s = summarizePortfolio({ clientPortfolio: { credit: 1000, positions: [] } });
  assert.equal(s.cash, 1000);
  assert.equal(s.invested, 0);
  assert.equal(s.unrealizedPnl, 0);
  assert.equal(s.equityEstimate, 1000);
  assert.deepEqual(s.allocation, [{ label: "Cash", value: 1000, pct: 100 }]);
  assert.deepEqual(s.missing, []);
});

test("positions: invested, P&L, direction, enrichment and allocation", () => {
  const raw = {
    clientPortfolio: {
      credit: 500,
      positions: [
        {
          positionID: 1, instrumentID: 10, isBuy: true, units: 2,
          openRate: 100, amount: 200, unrealizedPnL: { pnL: 20 },
          openDateTime: "2026-12-01T00:00:00Z",
        },
        {
          positionID: 2, instrumentID: 11, isBuy: false, units: 1,
          openRate: 50, amount: 300, unrealizedPnL: { pnL: -30 },
        },
      ],
      orders: [{ orderID: 7, instrumentID: 10, isBuy: true, amount: 25, rate: 110 }],
      ordersForOpen: [],
    },
  };
  const instruments = new Map([
    [10, { symbol: "AAPL", name: "Apple" }],
    [11, { symbol: "TSLA", name: "Tesla" }],
  ]);
  const rates = new Map([[10, 110]]);
  const s = summarizePortfolio(raw, instruments, rates);

  assert.equal(s.cash, 500);
  assert.equal(s.invested, 500);
  assert.equal(s.unrealizedPnl, -10);
  assert.equal(s.equityEstimate, 990); // 500 cash + 500 invested - 10 P&L
  assert.equal(s.positions.length, 2);
  assert.equal(s.positions[0].symbol, "AAPL");
  assert.equal(s.positions[0].direction, "long");
  assert.equal(s.positions[0].currentPrice, 110);
  assert.equal(s.positions[0].pnlPct, 10);
  assert.equal(s.positions[1].direction, "short");
  assert.equal(s.pendingOrders, 1);
  assert.equal(s.pendingOrderRows[0].direction, "long");
  const pctSum = s.allocation.reduce((a, r) => a + r.pct, 0);
  assert.ok(Math.abs(pctSum - 100) < 1e-9, `allocation must sum to 100%, got ${pctSum}`);
});

test("mirror positions are included and flagged", () => {
  const s = summarizePortfolio({
    clientPortfolio: {
      credit: 0,
      positions: [],
      mirrors: [{ positions: [{ positionID: 9, instrumentID: 3, isBuy: true, amount: 100, unrealizedPnL: { pnL: 5 } }] }],
    },
  });
  assert.equal(s.positions.length, 1);
  assert.equal(s.positions[0].mirror, true);
  assert.equal(s.invested, 100);
  assert.equal(s.unrealizedPnl, 5);
});

test("missing per-position fields stay null (shown as — in the UI)", () => {
  const s = summarizePortfolio({
    clientPortfolio: { credit: 10, positions: [{ positionID: 1 }] },
  });
  const p = s.positions[0];
  assert.equal(p.instrumentId, null);
  assert.equal(p.symbol, null);
  assert.equal(p.direction, null);
  assert.equal(p.invested, null);
  assert.equal(p.pnl, null);
  assert.equal(p.pnlPct, null);
});
