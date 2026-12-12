// Cost model — labelled estimate schedule, fail-closed gate.
// Hand-checked bps: EUR ETF €1000: commission 0 + FX 0 + spread 10bps
// (€1) + slippage 5bps (€0.50) = €1.50 = 15 bps.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COST_GATE_MAX_BPS,
  costGatePasses,
  costPlainReason,
  estimateCosts,
  jevPMin,
} from "../src/lib/costs.ts";

test("EUR ETF at measurement notional is complete and passes", () => {
  const c = estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 1000 });
  assert.equal(c.complete, true);
  assert.equal(c.round_trip_bps, 15);
  assert.equal(costGatePasses(c), true);
  assert.ok(c.assumptions.includes("schedule_unverified_secondary_source"));
});

test("US stock: fixed fee dominates at €50, FX keeps it over the cap at €1000", () => {
  const paper = estimateCosts({ category: "companies", symbol: "AAPL", currency: "USD", amountEur: 50 });
  // €2 commission (400bps) + 1.5% FX + 15bps stress
  assert.ok((paper.round_trip_bps ?? 0) > 500);
  assert.equal(costGatePasses(paper), false);
  const meas = estimateCosts({ category: "companies", symbol: "AAPL", currency: "USD", amountEur: 1000 });
  assert.equal(meas.round_trip_bps, 185); // 20 + 150 + 15
  assert.equal(costGatePasses(meas), false);
});

test("EUR-listed company passes at measurement notional", () => {
  const c = estimateCosts({ category: "companies", symbol: "AI.PA", currency: "EUR", amountEur: 1000 });
  // €2 (20bps) + spread 30bps + slippage 15bps = 65bps
  assert.equal(c.round_trip_bps, 65);
  assert.equal(costGatePasses(c), true);
});

test("crypto 1%/side estimate fails the cap even for BTC", () => {
  const c = estimateCosts({ category: "crypto", symbol: "BTC-USD", currency: "USD", amountEur: 1000 });
  assert.ok((c.round_trip_bps ?? 0) > COST_GATE_MAX_BPS);
  assert.equal(costGatePasses(c), false);
});

test("unknown currency or CFD category => incomplete => gate fails closed", () => {
  const unknown = estimateCosts({ category: "etfs", symbol: "SPY", currency: null, amountEur: 1000 });
  assert.equal(unknown.complete, false);
  assert.equal(unknown.round_trip_bps, null);
  assert.equal(costGatePasses(unknown), false);
  for (const category of ["forex", "indices", "commodities", "bonds"]) {
    const c = estimateCosts({ category, symbol: "X", currency: "USD", amountEur: 1000 });
    assert.equal(c.complete, false, category);
    assert.equal(c.overnight_eur, null, category);
    assert.equal(costGatePasses(c), false, category);
  }
});

test("jevPMin: floor 0.55, cost-aware above it", () => {
  assert.equal(jevPMin(null), 0.55);
  assert.equal(jevPMin(0), 0.55);
  assert.equal(jevPMin(0.005), 0.55); // 0.5+0.05=0.55
  assert.ok(Math.abs(jevPMin(0.01) - 0.6) < 1e-9);
  assert.ok(Math.abs(jevPMin(0.02) - 0.7) < 1e-9);
});

test("plain cost reason names estimate + both notionals, no jargon codes", () => {
  const meas = estimateCosts({ category: "companies", symbol: "AI.PA", currency: "EUR", amountEur: 1000 });
  const paper = estimateCosts({ category: "companies", symbol: "AI.PA", currency: "EUR", amountEur: 50 });
  const plain = costPlainReason(meas, paper);
  assert.match(plain, /€1000/);
  assert.match(plain, /€50/);
  assert.match(plain, /estimates, not verified/);
  const incomplete = estimateCosts({ category: "etfs", symbol: "SPY", currency: null, amountEur: 1000 });
  assert.match(costPlainReason(incomplete, paper), /cannot estimate/);
});
