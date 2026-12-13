import assert from "node:assert";
import test from "node:test";
import {
  DEFAULT_ACCOUNT,
  accountLabel,
  fallbackAccount,
  isAccount,
  parseAccount,
} from "../src/lib/account";

test("Real account is the default on connection", () => {
  assert.equal(DEFAULT_ACCOUNT, "real");
  assert.equal(parseAccount(undefined), "real");
  assert.equal(parseAccount(null), "real");
  assert.equal(parseAccount(""), "real");
});

test("Demo is an explicit, optional choice only", () => {
  assert.equal(parseAccount("demo"), "demo");
  assert.equal(parseAccount("real"), "real");
  assert.equal(isAccount("demo"), true);
  assert.equal(isAccount("paper"), false);
});

test("unrecognised account values never become a silent Demo view", () => {
  // Anything that is not an explicit choice reads as the Real default,
  // and that same value is what gets fetched and labelled.
  for (const v of ["DEMO", "Demo", "live", 1, {}, []]) {
    assert.equal(parseAccount(v), "real");
  }
});

test("labels name the viewed account honestly", () => {
  assert.equal(accountLabel("real"), "Real account · read-only");
  assert.equal(accountLabel("demo"), "Demo account · optional");
});

test("fallback is the other account, offered explicitly", () => {
  assert.equal(fallbackAccount("real"), "demo");
  assert.equal(fallbackAccount("demo"), "real");
});
