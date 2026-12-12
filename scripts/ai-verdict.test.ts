// AI verdict parsing — the fail-closed contract. The Round-1 bug was a
// substring parser flipping "JURY: HOLD — not a BUY" to BUY. These tests
// import the real exported parser from src/lib/ai.ts (no regex copy).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseJuryVerdict, validProbability } from "../src/lib/ai.ts";

test("parseJuryVerdict reads the verdict word after the JURY marker", () => {
  assert.equal(parseJuryVerdict("SCOUT: x\nJURY: BUY — momentum is strong. Confidence: low"), "BUY");
  assert.equal(parseJuryVerdict("JURY: HOLD. Confidence: medium"), "HOLD");
  assert.equal(parseJuryVerdict("JURY: SELL — trend broken."), "SELL");
  assert.equal(parseJuryVerdict("jury: buy"), "BUY"); // case-insensitive
});

test("parseJuryVerdict never flips a HOLD that merely mentions BUY", () => {
  assert.equal(parseJuryVerdict("JURY: HOLD — not a BUY. Confidence: high"), "HOLD");
  assert.equal(parseJuryVerdict("JURY: HOLD, do not BUY here"), "HOLD");
  assert.equal(parseJuryVerdict("SCOUT: could BUY\nJURY: SELL"), "SELL");
});

test("parseJuryVerdict fails closed (null) on missing or malformed verdicts", () => {
  assert.equal(parseJuryVerdict(""), null);
  assert.equal(parseJuryVerdict("BUY BUY BUY"), null); // no JURY marker
  assert.equal(parseJuryVerdict("JURY: maybe later"), null);
  assert.equal(parseJuryVerdict("JURY:"), null);
});

test("validProbability accepts only finite numbers in [0, 1]", () => {
  for (const ok of [0, 0.5, 1]) assert.equal(validProbability(ok), true, String(ok));
  for (const bad of [NaN, Infinity, -Infinity, -0.1, 1.1, "0.5", null, undefined, {}]) {
    assert.equal(validProbability(bad), false, String(bad));
  }
});
