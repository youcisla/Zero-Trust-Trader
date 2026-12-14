import assert from "node:assert";
import test from "node:test";
import {
  MAX_RECENT_SYMBOLS,
  UNKNOWN_KNOWN_STATE,
  beginVisit,
  deriveJourney,
  dismissFirstRun,
  emptyJourneySnapshot,
  formatAway,
  formatKnownNumber,
  mergeKnownState,
  parseJourneySnapshot,
  recordRecentSymbol,
  sanitizeKnownCount,
  sanitizeSymbol,
  symbolFromPathname,
  type JourneyKnownState,
} from "../src/lib/journey";

const T0 = Date.parse("2026-12-14T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const known = (patch: Partial<JourneyKnownState>): JourneyKnownState => ({
  ...UNKNOWN_KNOWN_STATE,
  ...patch,
});
const ready = known({
  connected: true,
  account: "real",
  killSwitch: false,
  aiReady: true,
  liveTradingEnabled: false,
});

test("parse rejects corrupt or foreign snapshots instead of inventing zeros", () => {
  assert.equal(parseJourneySnapshot(null), null);
  assert.equal(parseJourneySnapshot("not json"), null);
  assert.equal(parseJourneySnapshot(JSON.stringify({ v: 2 })), null);
  assert.equal(
    parseJourneySnapshot(
      JSON.stringify({ v: 1, firstSeenAt: T0, lastSeenAt: T0 - 1, visits: 1 }),
    ),
    null,
  );
  assert.equal(
    parseJourneySnapshot(JSON.stringify({ v: 1, firstSeenAt: T0, lastSeenAt: T0, visits: 0 })),
    null,
  );
});

test("parse salvages valid fields and drops invalid symbols/duplicates", () => {
  const parsed = parseJourneySnapshot(
    JSON.stringify({
      v: 1,
      firstSeenAt: T0,
      lastSeenAt: T0 + DAY,
      visits: 3,
      firstRunDismissedAt: "yesterday",
      recentSymbols: [
        { symbol: "aapl", at: T0 },
        { symbol: "AAPL", at: T0 + 1 },
        { symbol: "<script>", at: T0 },
        { symbol: "^GSPC", at: T0 },
        { symbol: "MSFT", at: -5 },
      ],
      lastKnown: { connected: true, account: "demo", killSwitch: "off", aiReady: true },
      lastKnownAt: T0,
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed.visits, 3);
  assert.equal(parsed.firstRunDismissedAt, null);
  assert.deepEqual(
    parsed.recentSymbols.map((s) => s.symbol),
    ["AAPL", "^GSPC"],
  );
  assert.equal(parsed.lastKnown?.account, "demo");
  assert.equal(parsed.lastKnown?.killSwitch, null); // unknown, never false
});

test("symbol sanitising accepts catalogue shapes, rejects paths and markup", () => {
  for (const ok of ["AAPL", "AI.PA", "BTC-USD", "USDEUR=X", "^GSPC", " brk-b "]) {
    assert.ok(sanitizeSymbol(ok), ok);
  }
  for (const bad of ["", "../AAPL", "A/B", "A B", "<b>", "A..B", "TOOLONGSYMBOL12345", 42, null]) {
    assert.equal(sanitizeSymbol(bad), null, String(bad));
  }
  assert.equal(symbolFromPathname("/decide/AI.PA"), "AI.PA");
  assert.equal(symbolFromPathname("/decide/%5EGSPC"), "^GSPC");
  assert.equal(symbolFromPathname("/decide/AAPL/extra"), null);
  assert.equal(symbolFromPathname("/markets"), null);
  assert.equal(symbolFromPathname(null), null);
});

test("beginVisit: first run, returning gap, and clock skew", () => {
  const first = beginVisit(null, T0);
  assert.equal(first.isFirstRun, true);
  assert.equal(first.awayMs, null);
  assert.equal(first.snapshot.visits, 1);

  const back = beginVisit(first.snapshot, T0 + 3 * DAY);
  assert.equal(back.isFirstRun, false);
  assert.equal(back.previousLastSeenAt, T0);
  assert.equal(back.awayMs, 3 * DAY);
  assert.equal(back.snapshot.visits, 2);
  assert.equal(back.snapshot.firstSeenAt, T0);

  const skewed = beginVisit(back.snapshot, T0);
  assert.equal(skewed.awayMs, null); // never a negative gap
  assert.equal(skewed.snapshot.lastSeenAt, T0 + 3 * DAY); // never moves backwards
});

test("recent symbols: most-recent-first, de-duplicated, capped, no churn", () => {
  let snap = emptyJourneySnapshot(T0);
  snap = recordRecentSymbol(snap, "AAPL", T0 + 1);
  snap = recordRecentSymbol(snap, "MSFT", T0 + 2);
  snap = recordRecentSymbol(snap, "aapl", T0 + 3);
  assert.deepEqual(
    snap.recentSymbols.map((s) => s.symbol),
    ["AAPL", "MSFT"],
  );
  assert.equal(recordRecentSymbol(snap, "AAPL", T0 + 4), snap); // same ref, no write
  assert.equal(recordRecentSymbol(snap, "bad symbol!", T0 + 4), snap);
  for (let i = 0; i < MAX_RECENT_SYMBOLS + 4; i += 1) {
    snap = recordRecentSymbol(snap, `S${i}`, T0 + 10 + i);
  }
  assert.equal(snap.recentSymbols.length, MAX_RECENT_SYMBOLS);
});

test("mergeKnownState: unknown never overwrites known", () => {
  const snap = mergeKnownState(emptyJourneySnapshot(T0), ready, T0);
  assert.equal(snap.lastKnown?.connected, true);
  // A failed poll (all unknown) changes nothing — same reference.
  assert.equal(mergeKnownState(snap, UNKNOWN_KNOWN_STATE, T0 + 1), snap);
  // A partial read updates only what it knows.
  const partial = mergeKnownState(snap, known({ killSwitch: true }), T0 + 2);
  assert.equal(partial.lastKnown?.killSwitch, true);
  assert.equal(partial.lastKnown?.connected, true);
  assert.equal(partial.lastKnown?.account, "real");
  // Re-merging identical state is a no-op.
  assert.equal(mergeKnownState(partial, known({ killSwitch: true }), T0 + 3), partial);
});

test("no false-zero formatting", () => {
  assert.equal(formatKnownNumber(null), "—");
  assert.equal(formatKnownNumber(undefined), "—");
  assert.equal(formatKnownNumber(Number.NaN), "—");
  assert.equal(formatKnownNumber(0), "0"); // a real measured zero stays zero
  assert.equal(formatKnownNumber(877), "877");
  assert.equal(sanitizeKnownCount(0), null); // catalogue size cannot be 0
  assert.equal(sanitizeKnownCount(-3), null);
  assert.equal(sanitizeKnownCount("877"), null);
  assert.equal(sanitizeKnownCount(877.9), 877);
  assert.equal(formatAway(null), null);
  assert.equal(formatAway(-1), null);
  assert.match(formatAway(3 * DAY) ?? "", /3 days ago/);
});

test("checking phase claims nothing: no false not-connected, no false OFF", () => {
  const view = deriveJourney({
    snapshot: null,
    isFirstRun: false,
    previousKnown: null,
    awayMs: null,
    known: UNKNOWN_KNOWN_STATE,
    pathname: "/",
  });
  assert.equal(view.phase, "checking");
  const text = view.stateLines.map((l) => l.value).join(" ");
  assert.doesNotMatch(text, /Not connected|OFF|None recorded/);
  assert.match(text, /Checking…/);
  assert.equal(view.nextAction.href, "/markets");
  assert.deepEqual(view.delta, []);
});

test("status error is unknown, not disconnected", () => {
  const view = deriveJourney({
    snapshot: emptyJourneySnapshot(T0),
    isFirstRun: false,
    previousKnown: ready,
    awayMs: DAY,
    known: UNKNOWN_KNOWN_STATE,
    pathname: "/portfolio",
    statusError: true,
  });
  assert.match(view.stateLines[0].value, /Unknown/);
  assert.equal(view.nextAction.href, "/markets");
  // No comparable fields, so no change is claimed.
  assert.ok(view.delta.every((line) => !/connected now|not connected now/.test(line)));
});

test("emergency stop and reported live trading outrank every convenience action", () => {
  const snap = recordRecentSymbol(emptyJourneySnapshot(T0), "AAPL", T0);
  const stopped = deriveJourney({
    snapshot: snap,
    isFirstRun: false,
    previousKnown: ready,
    awayMs: DAY,
    known: { ...ready, killSwitch: true },
    pathname: "/",
  });
  assert.equal(stopped.nextAction.href, "/risk");
  assert.match(stopped.stateLines[1].value, /ON/);

  const live = deriveJourney({
    snapshot: snap,
    isFirstRun: false,
    previousKnown: ready,
    awayMs: DAY,
    known: { ...ready, liveTradingEnabled: true },
    pathname: "/",
  });
  assert.equal(live.nextAction.href, "/risk");
  assert.match(live.nextAction.reason, /Do not trade/);
});

test("first-run path: guest explores first, connected checks snapshot, steps honest", () => {
  const guest = deriveJourney({
    snapshot: emptyJourneySnapshot(T0),
    isFirstRun: true,
    previousKnown: null,
    awayMs: null,
    known: known({ connected: false, killSwitch: false, aiReady: true, liveTradingEnabled: false }),
    pathname: "/",
  });
  assert.equal(guest.phase, "first-run");
  assert.equal(guest.nextAction.href, "/markets");
  assert.equal(guest.firstRunSteps.length, 3);
  assert.equal(guest.firstRunSteps[2].done, false);
  assert.deepEqual(guest.delta, []);

  const connected = deriveJourney({
    snapshot: emptyJourneySnapshot(T0),
    isFirstRun: true,
    previousKnown: null,
    awayMs: null,
    known: ready,
    pathname: "/",
  });
  assert.equal(connected.nextAction.href, "/portfolio");
  assert.match(connected.nextAction.reason, /Real account · read-only/);
  assert.equal(connected.firstRunSteps[2].done, true);

  // Dismissed first run: steps gone, bar (state + next action) persists.
  const dismissed = deriveJourney({
    snapshot: dismissFirstRun(emptyJourneySnapshot(T0), T0),
    isFirstRun: true,
    previousKnown: null,
    awayMs: null,
    known: ready,
    pathname: "/",
  });
  assert.equal(dismissed.phase, "returning");
  assert.deepEqual(dismissed.firstRunSteps, []);
  assert.deepEqual(dismissed.delta, []); // still the first visit — no delta invented
});

test("returning guest is sent to sign in; AI-not-ready fails closed to evidence", () => {
  const guest = deriveJourney({
    snapshot: emptyJourneySnapshot(T0),
    isFirstRun: false,
    previousKnown: known({ connected: false }),
    awayMs: DAY,
    known: known({ connected: false, killSwitch: false, aiReady: true, liveTradingEnabled: false }),
    pathname: "/markets",
  });
  assert.match(guest.nextAction.href, /^\/login\?returnTo=%2Fmarkets$/);

  const aiDown = deriveJourney({
    snapshot: emptyJourneySnapshot(T0),
    isFirstRun: false,
    previousKnown: ready,
    awayMs: DAY,
    known: { ...ready, aiReady: false },
    pathname: "/",
  });
  assert.equal(aiDown.nextAction.href, "/evidence");
  assert.match(aiDown.nextAction.reason, /NO_TRADE/);
});

test("returning delta only claims changes known on both visits", () => {
  const snap = recordRecentSymbol(emptyJourneySnapshot(T0), "AAPL", T0);
  const view = deriveJourney({
    snapshot: snap,
    isFirstRun: false,
    previousKnown: { ...ready, killSwitch: true, aiReady: false },
    awayMs: 2 * DAY,
    known: ready,
    pathname: "/",
  });
  assert.match(view.delta[0], /2 days ago/);
  assert.ok(view.delta.some((l) => /emergency stop.*OFF now/i.test(l)));
  assert.ok(view.delta.some((l) => /AI checkers are ready now/.test(l)));
  assert.equal(view.nextAction.href, "/decide/AAPL"); // resume recent symbol

  const unchanged = deriveJourney({
    snapshot: snap,
    isFirstRun: false,
    previousKnown: ready,
    awayMs: DAY,
    known: ready,
    pathname: "/decide/AAPL",
  });
  assert.ok(unchanged.delta.some((l) => /No recorded state change/.test(l)));
  assert.equal(unchanged.nextAction.href, "/markets"); // already on AAPL, nothing to resume

  const noBaseline = deriveJourney({
    snapshot: snap,
    isFirstRun: false,
    previousKnown: null,
    awayMs: DAY,
    known: ready,
    pathname: "/",
  });
  assert.ok(noBaseline.delta.some((l) => /no change can be claimed/i.test(l)));
});

test("undismissed first-run steps survive a return visit, delta alongside", () => {
  const view = deriveJourney({
    snapshot: emptyJourneySnapshot(T0), // never dismissed
    isFirstRun: false,
    previousKnown: known({ connected: false }),
    awayMs: DAY,
    known: ready,
    pathname: "/",
  });
  assert.equal(view.phase, "first-run");
  assert.equal(view.firstRunSteps.length, 3);
  assert.ok(view.delta.some((l) => /connected now/.test(l)));
  // Returning guest who never dismissed still gets the sign-in action,
  // not the first-visit explore-first action.
  const guest = deriveJourney({
    snapshot: emptyJourneySnapshot(T0),
    isFirstRun: false,
    previousKnown: known({ connected: false }),
    awayMs: DAY,
    known: known({ connected: false, killSwitch: false, aiReady: true, liveTradingEnabled: false }),
    pathname: "/markets",
  });
  assert.match(guest.nextAction.href, /^\/login\?/);
  // Completing the path (viewed a symbol + connected) graduates it
  // even without an explicit dismiss.
  const graduated = deriveJourney({
    snapshot: recordRecentSymbol(emptyJourneySnapshot(T0), "AAPL", T0),
    isFirstRun: false,
    previousKnown: ready,
    awayMs: DAY,
    known: ready,
    pathname: "/",
  });
  assert.equal(graduated.phase, "returning");
  assert.deepEqual(graduated.firstRunSteps, []);
});

test("account labels never soften: demo is optional, real is read-only", () => {
  const demo = deriveJourney({
    snapshot: emptyJourneySnapshot(T0),
    isFirstRun: false,
    previousKnown: ready,
    awayMs: DAY,
    known: { ...ready, account: "demo" },
    pathname: "/portfolio",
  });
  assert.match(demo.stateLines[0].value, /Demo account · optional/);
  assert.ok(demo.delta.some((l) => /Real account · read-only to Demo account · optional/.test(l)));
});
