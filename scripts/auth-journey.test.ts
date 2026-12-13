import assert from "node:assert";
import test from "node:test";
import {
  connectedLanding,
  firstRunChecklist,
  freshnessLabel,
  journeyState,
  validateReturnTo,
} from "../src/lib/auth-journey";

test("returnTo only allows internal app paths", () => {
  assert.equal(validateReturnTo("/decide/AAPL"), "/decide/AAPL");
  assert.equal(validateReturnTo("/markets?category=crypto"), "/markets?category=crypto");
  assert.equal(validateReturnTo("/"), "/");
  for (const bad of [
    "https://evil.example/phish",
    "//evil.example",
    "/login",
    "/api/connect?action=disconnect",
    "javascript:alert(1)",
    "/\\evil",
    "/decide/../api/connect?action=disconnect",
    "/decide/%2e%2e/login",
    "/marketsXYZ",
    "/portfolioevil",
    "/risky",
    "",
    null,
    undefined,
  ]) {
    assert.equal(validateReturnTo(bad as string), "/portfolio", String(bad));
  }
});

test("returnTo cannot smuggle connected/account params", () => {
  assert.equal(
    validateReturnTo("/portfolio?connected=1&account=demo&x=1"),
    "/portfolio?x=1",
  );
  assert.equal(connectedLanding("real", "/decide/AI.PA"), "/decide/AI.PA?connected=1&account=real");
  assert.equal(connectedLanding("demo", null), "/portfolio?connected=1&account=demo");
  assert.equal(validateReturnTo("/portfolio#frag"), "/portfolio");
  assert.equal(connectedLanding("real", "/portfolio#frag"), "/portfolio?connected=1&account=real");
});

test("journey state never claims connected early", () => {
  assert.equal(journeyState(undefined, "real"), "checking");
  assert.equal(journeyState(false, "real"), "guest");
  assert.equal(journeyState(true, "real"), "connected-real");
  assert.equal(journeyState(true, "demo"), "connected-demo");
});

test("first-run checklist names mode and paper boundary", () => {
  const real = firstRunChecklist("real");
  assert.match(real[0].title, /Real account, read-only/);
  assert.match(real[0].body, /cannot place orders/);
  assert.match(firstRunChecklist("demo")[0].title, /optional Demo/);
});

test("freshness label never calls polling live", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  assert.match(freshnessLabel("2026-12-13T11:59:50Z", now), /polling/);
  assert.match(freshnessLabel("2026-12-13T11:50:00Z", now), /delayed\/cached/);
  assert.equal(freshnessLabel(null, now), "Freshness unknown");
});
