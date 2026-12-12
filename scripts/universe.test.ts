// Universe catalogue: counts, search, lookup.
// Counts are asserted structurally (categories sum to the total) rather
// than as an exact 883, so removing verified dead tickers does not break
// the suite. The authoritative live count is /api/universe `counts`.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CATEGORIES,
  UNIVERSE,
  UNIVERSE_COUNTS,
  findInstrument,
  searchUniverse,
} from "../src/lib/universe.ts";

test("universe counts: categories sum to the total, every category non-empty", () => {
  const categoryIds = CATEGORIES.map((c) => c.id).filter((id) => id !== "all");
  assert.ok(categoryIds.length >= 7, "expected at least 7 asset categories");
  let sum = 0;
  for (const id of categoryIds) {
    assert.ok((UNIVERSE_COUNTS[id] ?? 0) > 0, `category ${id} must not be empty`);
    sum += UNIVERSE_COUNTS[id];
  }
  assert.equal(UNIVERSE_COUNTS.all, UNIVERSE.length);
  assert.equal(sum, UNIVERSE.length, "category counts must sum to the catalogue size");
  assert.ok(UNIVERSE.length > 800, `catalogue should stay broad, got ${UNIVERSE.length}`);
});

test("universe symbols are unique and well-formed", () => {
  const seen = new Set<string>();
  for (const inst of UNIVERSE) {
    assert.ok(inst.symbol && inst.symbol === inst.symbol.trim(), `bad symbol ${JSON.stringify(inst.symbol)}`);
    assert.ok(!seen.has(inst.symbol), `duplicate symbol ${inst.symbol}`);
    seen.add(inst.symbol);
    assert.ok(inst.name, `${inst.symbol} has no name`);
    assert.ok(Array.isArray(inst.tags), `${inst.symbol} tags must be an array`);
  }
});

test("searchUniverse finds Apple by name and by symbol", () => {
  const byName = searchUniverse("apple");
  assert.ok(byName.some((i) => i.symbol === "AAPL"), "q=apple must include AAPL");
  const bySymbol = searchUniverse("AAPL");
  assert.ok(bySymbol.some((i) => i.symbol === "AAPL"));
  // Case-insensitive and whitespace-tolerant.
  assert.ok(searchUniverse("  aapl ").some((i) => i.symbol === "AAPL"));
});

test("searchUniverse category filter only returns that category", () => {
  for (const category of ["crypto", "forex", "companies", "etfs", "indices", "commodities", "bonds"]) {
    const rows = searchUniverse("", category);
    assert.equal(rows.length, UNIVERSE_COUNTS[category], `${category} count mismatch`);
    assert.ok(rows.every((i) => i.category === category));
  }
  assert.equal(searchUniverse("", "all").length, UNIVERSE.length);
  assert.equal(searchUniverse("").length, UNIVERSE.length);
});

test("searchUniverse with no match returns an empty list, not an error", () => {
  assert.deepEqual(searchUniverse("zzz-no-such-instrument-zzz"), []);
});

test("findInstrument is case-insensitive and returns null for unknown symbols", () => {
  assert.equal(findInstrument("aapl")?.symbol, "AAPL");
  assert.equal(findInstrument("BTC-USD")?.category, "crypto");
  assert.equal(findInstrument("NOT-A-REAL-SYMBOL"), null);
});
