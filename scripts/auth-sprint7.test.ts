// Sprint 7 slice AUTH — auth receipt state machine, expiry/recovery,
// first-run checklist session item, gated operator warning (UX-12 slice:
// connected vs selected account, disconnect confirm, expiry time-only).
// Pure-function tests + static source pins for the two owned components.
// Not a substitute for browser-verified login (needs a live eToro session).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  EXPIRING_SOON_MS,
  OPERATOR_SCOPE_WARNING,
  authReceipt,
  firstRunChecklist,
  showOperatorScopeWarning,
} from "../src/lib/auth-journey";

const NOW = Date.parse("2026-12-14T15:00:00Z");
const inMs = (ms: number) => new Date(NOW + ms).toISOString();
const root = new URL("../", import.meta.url);
const portal = readFileSync(new URL("src/components/LoginPortal.tsx", root), "utf8");
const journey = readFileSync(new URL("src/components/AuthJourney.tsx", root), "utf8");

test("receipt: checking and guest never claim connected", () => {
  assert.equal(authReceipt({ connected: undefined }, NOW).state, "checking");
  const guest = authReceipt({ connected: false, selectedAccount: "real" }, NOW);
  assert.equal(guest.state, "guest");
  assert.equal(guest.account, null);
  assert.match(guest.headline, /Not connected/);
  assert.equal(guest.recovery.action, "connect");
});

test("receipt: connected Real is authoritative over the Demo toggle", () => {
  const r = authReceipt(
    {
      connected: true,
      connectionAccount: "real",
      selectedAccount: "demo",
      sessionExpiresAt: inMs(30 * 60_000),
    },
    NOW,
  );
  assert.equal(r.state, "connected-real");
  assert.equal(r.account, "real");
  assert.equal(r.accountMismatch, true);
  assert.match(r.headline, /Real account · read-only/);
  assert.match(r.detail, /connected as Real but the view toggle says Demo/);
  assert.equal(r.minutesRemaining, 30);
});

test("receipt: connected Demo with matching toggle has no mismatch", () => {
  const r = authReceipt(
    { connected: true, connectionAccount: "demo", selectedAccount: "demo", sessionExpiresAt: inMs(3_600_000) },
    NOW,
  );
  assert.equal(r.state, "connected-demo");
  assert.equal(r.accountMismatch, false);
  assert.match(r.headline, /Demo account · optional/);
});

test("receipt: unknown expiry is shown as unknown, never invented", () => {
  for (const sessionExpiresAt of [null, undefined, "not-a-date"]) {
    const r = authReceipt(
      { connected: true, connectionAccount: "real", sessionExpiresAt },
      NOW,
    );
    assert.equal(r.state, "connected-real");
    assert.equal(r.expiresAtIso, null);
    assert.equal(r.minutesRemaining, null);
    assert.match(r.detail, /expiry time is unknown/);
  }
});

test("receipt: expiring-soon boundary offers reconnect, positions unchanged", () => {
  const soon = authReceipt(
    { connected: true, connectionAccount: "real", sessionExpiresAt: inMs(EXPIRING_SOON_MS) },
    NOW,
  );
  assert.equal(soon.state, "expiring-soon");
  assert.equal(soon.recovery.action, "reconnect");
  assert.match(soon.detail, /[Pp]ositions do not change/);
  assert.match(soon.detail, /nothing is traded/);
  const notYet = authReceipt(
    { connected: true, connectionAccount: "real", sessionExpiresAt: inMs(EXPIRING_SOON_MS + 60_000) },
    NOW,
  );
  assert.equal(notYet.state, "connected-real");
});

test("receipt: expired beats a stale connected poll; recovery returnTo is validated", () => {
  const r = authReceipt(
    {
      connected: true,
      connectionAccount: "demo",
      selectedAccount: "real",
      sessionExpiresAt: inMs(-1_000),
      returnTo: "https://evil.example/phish",
    },
    NOW,
  );
  assert.equal(r.state, "expired");
  assert.equal(r.minutesRemaining, null);
  assert.equal(r.recovery.action, "reconnect");
  assert.equal(r.recovery.href, "/login?account=demo&returnTo=%2Fportfolio");
  assert.match(r.detail, /nothing was traded/);
});

test("receipt: token-expired error code is expiry even without a clock", () => {
  const r = authReceipt(
    { connected: false, selectedAccount: "real", errorCode: "etoro_token_expired", returnTo: "/markets" },
    NOW,
  );
  assert.equal(r.state, "expired");
  assert.equal(r.recovery.href, "/login?account=real&returnTo=%2Fmarkets");
});

test("receipt: setup-incomplete and connect-failed have honest recovery", () => {
  const setup = authReceipt({ connected: false, needsSetup: true }, NOW);
  assert.equal(setup.state, "setup-incomplete");
  assert.equal(setup.recovery.action, "finish-setup");
  assert.match(setup.detail, /paper mode/);
  const failed = authReceipt({ connected: false, errorCode: "invalid_state" }, NOW);
  assert.equal(failed.state, "connect-failed");
  assert.match(failed.detail, /Nothing was connected and nothing was traded/);
  // A live session outranks a stale setup flag.
  assert.equal(
    authReceipt({ connected: true, connectionAccount: "real", needsSetup: true }, NOW).state,
    "connected-real",
  );
});

test("first-run checklist: session item names expiry and recovery", () => {
  const items = firstRunChecklist("real", { expiresLabel: "at 16:00" });
  assert.equal(items.length, 4);
  assert.equal(items[3].id, "session");
  assert.match(items[3].title, /Session expires at 16:00/);
  assert.match(items[3].body, /positions do not change/);
  assert.match(items[3].body, /Disconnect revokes the token/);
  assert.match(firstRunChecklist("demo")[3].title, /about 1 hour/);
});

test("operator scope warning is gated away from guests", () => {
  assert.equal(showOperatorScopeWarning({ connected: false, needsSetup: false }), false);
  assert.equal(showOperatorScopeWarning({ connected: undefined, needsSetup: undefined }), false);
  assert.equal(showOperatorScopeWarning({ connected: true, needsSetup: false }), true);
  assert.equal(showOperatorScopeWarning({ connected: false, needsSetup: true }), true);
  assert.match(OPERATOR_SCOPE_WARNING, /trade\.real:read/);
  // Psychology redesign: operator runbook copy is out of the product
  // entirely, so it cannot leak to guests or connected users.
  assert.ok(!portal.includes("OPERATOR_SCOPE_WARNING"));
  assert.ok(!portal.includes("Builders Portal"));
  assert.ok(!portal.includes("site operator"));
});

test("portal: receipt drives badge/action; disconnect needs confirm", () => {
  assert.ok(portal.includes("authReceipt({"));
  assert.ok(portal.includes("<AuthReceiptPanel"));
  assert.ok(portal.includes("onAlignAccount={setAccount}"));
  // Two-step disconnect: arm, explain, confirm or cancel. No direct mutate
  // on the first click.
  assert.ok(portal.includes("confirmingDisconnect"));
  assert.ok(portal.includes("Yes, disconnect & revoke"));
  assert.ok(portal.includes("Cancel — stay connected"));
  assert.ok(!portal.includes("onClick={() => disconnect.mutate()}"));
  // Reconnect reads the account fresh from the store (align-then-reconnect
  // in one tick must not reconnect the previously selected account).
  assert.ok(portal.includes("useUi.getState().account"));
});

test("status surface: server account authoritative, expiry gets recovery", () => {
  const statusLib = readFileSync(new URL("src/lib/connection-account.ts", root), "utf8");
  assert.ok(journey.includes("validatedConnectionAccount(status)"));
  assert.ok(!statusLib.includes("connection_account ?? status.account"));
  // Journey checklist UI was removed in the Evidence Desk redesign; the
  // receipt still surfaces expired sessions with a reconnect recovery.
  assert.ok(journey.includes('receipt.state === "expired"'));
  assert.ok(journey.includes("Session ended — reconnect"));
  assert.ok(portal.includes('receipt.state === "expired"'));
});
