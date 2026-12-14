// Sprint 4 slice A (AUTO-06/EXE-04): outcome marking is
// oldest-pending-first, dead/no-data symbols cannot starve the
// symbols behind them, and pending/deferred/unmarkable work is
// always reported with reasons — never silently truncated.
// Sprint 4 review P1-1..P1-4 regressions are at the bottom:
// transient gaps defer unappended, entry-bar proximity is bounded,
// corrupt rows are contained per decision, and only real progress
// counts as productive.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeOutcome,
  markOutcomes,
  type DailyBar,
  type DecisionRow,
  type LedgerStore,
  type OutcomeRow,
} from "../src/lib/ledger.ts";

const NOW = new Date("2027-06-01T00:00:00.000Z");

function decision(id: string, symbol: string, createdAt: string): DecisionRow {
  return {
    id,
    symbol,
    created_at: createdAt,
    category: "etfs",
    currency: "EUR",
    cost_measurement: { round_trip_bps: 10, round_trip_bps_exact: 10 },
    cost_paper: { round_trip_bps: 10, round_trip_bps_exact: 10 },
  } as unknown as DecisionRow;
}

/** Consecutive daily bars starting at `start` (YYYY-MM-DD). */
function bars(start: string, n: number, close = 100): DailyBar[] {
  const out: DailyBar[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  for (let i = 0; i < n; i++) {
    out.push({
      date: d.toISOString().slice(0, 10),
      open: close, close, adjClose: close,
    });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

type StubStore = LedgerStore & { outcomes: OutcomeRow[]; appendCalls: number };

function stubStore(
  decisions: DecisionRow[],
  opts: { failAppends?: number; scannedDecisions?: number } = {},
): StubStore {
  const outcomes: OutcomeRow[] = [];
  let failuresLeft = opts.failAppends ?? 0;
  const store = {
    outcomes,
    appendCalls: 0,
    health: () => ({}) as never,
    appendDecision: async () => ({ ok: true }),
    appendOutcome: async (row: OutcomeRow) => {
      store.appendCalls++;
      if (failuresLeft > 0) { failuresLeft--; throw new Error("store down"); }
      if (outcomes.some((o) => o.decision_id === row.decision_id && o.horizon_bars === row.horizon_bars))
        return { ok: true, duplicate: true };
      outcomes.push(row);
      return { ok: true };
    },
    // Newest-first, like the real stores, honouring the read limit
    // (scannedDecisions simulates a larger ledger than rows held).
    listDecisions: async (limit?: number) => [...decisions].reverse().slice(0, limit),
    listOutcomes: async (limit?: number) => [...outcomes].slice(0, limit),
    listDecisionsDetailed: async (limit?: number) => ({
      rows: [...decisions].reverse().slice(0, limit),
      scanned: Math.min(opts.scannedDecisions ?? decisions.length, limit ?? Infinity),
      corrupt: 0, duplicates: 0,
    }),
    listOutcomesDetailed: async (limit?: number) => ({
      rows: [...outcomes].slice(0, limit),
      scanned: Math.min(outcomes.length, limit ?? Infinity),
      corrupt: 0, duplicates: 0,
    }),
  } as unknown as StubStore;
  return store;
}

const goodBars = async (t: string) =>
  t === "ACWI" || t === "EURUSD=X" ? bars("2026-01-01", 400, 50) : bars("2026-01-01", 400);

test("oldest pending first; deferred and remaining always reported", async () => {
  const store = stubStore([
    decision("dec_old", "OLD", "2026-02-01T00:00:00.000Z"),
    decision("dec_mid", "MID", "2026-03-01T00:00:00.000Z"),
    decision("dec_new", "NEW", "2026-04-01T00:00:00.000Z"),
  ]);
  const fetched: string[] = [];
  const res = await markOutcomes({
    store, now: NOW, maxSymbols: 1,
    fetchBars: async (t) => { fetched.push(t); return goodBars(t); },
  });
  assert.equal(res.marked, 4); // OLD's 1/5/21/63 only
  assert.ok(fetched.includes("OLD") && !fetched.includes("MID") && !fetched.includes("NEW"));
  assert.equal(res.pending_decisions, 3);
  assert.equal(res.pending_outcomes, 12);
  assert.equal(res.pending_symbols, 3);
  assert.deepEqual(res.oldest_pending, {
    decision_id: "dec_old", symbol: "OLD", created_at: "2026-02-01T00:00:00.000Z",
  });
  assert.equal(res.symbols_attempted, 1);
  assert.equal(res.symbols_deferred, 2);
  assert.equal(res.decisions_deferred, 2);
  assert.equal(res.remaining_pending, 2);
  assert.equal(res.remaining_pending_outcomes, 8);
  assert.equal(res.deadline_exceeded, false);
  assert.equal(res.benchmark_bars_available, true);
});

test("dead oldest symbols do not consume the slice or starve live ones", async () => {
  const store = stubStore([
    decision("dec_dead1", "DEAD1", "2026-01-05T00:00:00.000Z"),
    decision("dec_dead2", "DEAD2", "2026-01-06T00:00:00.000Z"),
    decision("dec_live", "LIVE", "2026-02-01T00:00:00.000Z"),
  ]);
  const res = await markOutcomes({
    store, now: NOW, maxSymbols: 1,
    fetchBars: async (t) => (t.startsWith("DEAD") ? [] : goodBars(t)),
  });
  assert.equal(res.marked, 4); // LIVE reached despite two dead symbols ahead
  assert.equal(res.symbols_attempted, 3);
  assert.equal(res.symbols_deferred, 0);
  assert.equal(res.unmarkable.no_bars, 8);
  assert.equal(res.skipped_unavailable, 8);
  assert.equal(res.remaining_pending, 2); // dead decisions stay pending, reported
  // Old + no bars at all => dead-letter candidates for the operator.
  assert.equal(res.dead_letter_total, 2);
  assert.deepEqual(
    res.dead_letter_candidates.map((c) => c.symbol).sort(),
    ["DEAD1", "DEAD2"],
  );
});

test("attempt cap bounds dead-symbol walk and reports the deferred tail", async () => {
  const decisions = Array.from({ length: 10 }, (_, i) =>
    decision(`dec_dead${i}`, `DEAD${i}`, `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`));
  decisions.push(decision("dec_live", "LIVE", "2026-02-01T00:00:00.000Z"));
  const store = stubStore(decisions);
  const res = await markOutcomes({
    store, now: NOW, maxSymbols: 1, // attempt cap = 4
    fetchBars: async (t) => (t.startsWith("DEAD") ? [] : goodBars(t)),
  });
  assert.equal(res.marked, 0);
  assert.equal(res.symbols_attempted, 4);
  assert.equal(res.symbols_deferred, 7); // incl. LIVE: explicit, not silent
  assert.equal(res.remaining_pending, 11);
  assert.equal(res.dead_letter_total, 4);
});

test("unmarkable reasons counted separately; invalid rows fail closed", async () => {
  const store = stubStore([
    decision("dec_fetch", "BOOM", "2026-01-05T00:00:00.000Z"),
    // Bars exist but end before the (old) decision: no entry bar ever.
    decision("dec_noentry", "GONE", "2026-06-01T00:00:00.000Z"),
    // Recent decision, entry exists, exit horizons not due yet.
    decision("dec_recent", "RECENT", "2027-05-30T00:00:00.000Z"),
    decision("dec_baddate", "WHATEVER", "not-a-date"),
    decision("dec_nosymbol", "", "2026-01-07T00:00:00.000Z"),
  ]);
  const fetched: string[] = [];
  const res = await markOutcomes({
    store, now: NOW,
    fetchBars: async (t) => {
      fetched.push(t);
      if (t === "BOOM") throw new Error("provider down");
      if (t === "GONE") return bars("2025-01-01", 100);
      if (t === "RECENT") return bars("2027-05-01", 31);
      return goodBars(t);
    },
  });
  assert.equal(res.marked, 0);
  assert.equal(res.unmarkable.fetch_error, 4);
  assert.equal(res.unmarkable.no_entry_bar, 4);
  assert.equal(res.unmarkable.not_due, 4);
  assert.equal(res.unmarkable.invalid_decision_date, 4);
  assert.equal(res.unmarkable.invalid_symbol, 4);
  assert.equal(res.skipped_not_due, 4);
  assert.equal(res.skipped_unavailable, 16);
  assert.equal(res.remaining_pending, 5);
  assert.ok(!fetched.includes("WHATEVER")); // invalid rows never fetched/marked
  const deadReasons = res.dead_letter_candidates.map((c) => c.reason).sort();
  // Old fetch_error dead-letters too (P1-4): a symbol that has thrown
  // for >120 days must surface, not silently retry forever.
  assert.deepEqual(deadReasons, ["fetch_error", "invalid_decision_date", "invalid_symbol", "no_entry_bar"]);
});

test("append failure is contained, counted, and retry stays idempotent", async () => {
  const dup = decision("dec_a", "AAA", "2026-02-01T00:00:00.000Z");
  const store = stubStore([dup, { ...dup }], { failAppends: 1 });
  const first = await markOutcomes({ store, now: NOW, fetchBars: goodBars });
  assert.equal(first.errors, 1);
  assert.equal(first.unmarkable.append_failed, 1);
  assert.equal(first.marked, 3); // other horizons still marked
  assert.equal(first.remaining_pending, 1);
  assert.equal(first.remaining_pending_outcomes, 1);
  assert.equal(first.duplicate_rows_excluded, 1); // duplicate decision row

  const second = await markOutcomes({ store, now: NOW, fetchBars: goodBars });
  assert.equal(second.marked, 1); // only the failed horizon
  assert.equal(second.remaining_pending, 0);
  assert.equal(second.pending_decisions, 1);

  const third = await markOutcomes({ store, now: NOW, fetchBars: goodBars });
  assert.equal(third.marked, 0);
  assert.equal(third.pending_decisions, 0);
  assert.equal(third.oldest_pending, null);
  assert.equal(store.outcomes.length, 4); // never marked twice
});

test("deadline and nonsense budgets defer explicitly, mark nothing", async () => {
  const mk = () => stubStore([
    decision("dec_a", "AAA", "2026-02-01T00:00:00.000Z"),
    decision("dec_b", "BBB", "2026-03-01T00:00:00.000Z"),
  ]);
  const timed = await markOutcomes({ store: mk(), now: NOW, deadlineMs: 0, fetchBars: goodBars });
  assert.equal(timed.marked, 0);
  assert.equal(timed.deadline_exceeded, true);
  assert.equal(timed.symbols_attempted, 0);
  assert.equal(timed.symbols_deferred, 2);
  assert.equal(timed.remaining_pending, 2);

  for (const bad of [Number.NaN, -1, 0]) {
    const res = await markOutcomes({ store: mk(), now: NOW, maxSymbols: bad, fetchBars: goodBars });
    assert.equal(res.marked, 0);
    assert.equal(res.symbols_attempted, 0);
    assert.equal(res.symbols_deferred, 2);
    assert.equal(res.remaining_pending_outcomes, 8);
  }
});

test("read window expands past the first cap; unavailable benchmark defers", async () => {
  const store = stubStore(
    [decision("dec_a", "AAA", "2026-02-01T00:00:00.000Z")],
    { scannedDecisions: 5001 },
  );
  const res = await markOutcomes({
    store, now: NOW,
    fetchBars: async (t) => (t === "ACWI" ? [] : goodBars(t)),
  });
  // P1-4: window doubled until the whole ledger fit — not truncated.
  assert.equal(res.read_window.decisions_scanned, 5001);
  assert.equal(res.read_window.decisions_limit, 10000);
  assert.equal(res.read_window.decisions_truncated, false);
  assert.equal(res.read_window.outcomes_truncated, false);
  assert.equal(res.benchmark_bars_available, false);
  assert.equal(res.fx_bars_available, true);
  // P1-1: benchmark gap defers unappended, never a permanent row.
  assert.equal(res.marked, 0);
  assert.equal(res.marked_unavailable, 0);
  assert.equal(res.unmarkable.benchmark_unavailable, 4);
  assert.equal(res.remaining_pending, 1);
  assert.equal(store.outcomes.length, 0);
});

// ---------------------------------------------------- review P1-1..P1-4

test("P1-1: transient benchmark/FX/adjclose gaps defer, then re-mark cleanly", async () => {
  const mk = () => stubStore([decision("dec_a", "AAA", "2026-02-01T00:00:00.000Z")]);

  // Benchmark outage, then recovery.
  const benchStore = mk();
  const benchDown = await markOutcomes({
    store: benchStore, now: NOW,
    fetchBars: async (t) => (t === "ACWI" ? [] : goodBars(t)),
  });
  assert.equal(benchDown.marked, 0);
  assert.equal(benchDown.unmarkable.benchmark_unavailable, 4);
  assert.equal(benchStore.outcomes.length, 0); // nothing permanent appended
  const benchUp = await markOutcomes({ store: benchStore, now: NOW, fetchBars: goodBars });
  assert.equal(benchUp.marked, 4);
  assert.equal(benchUp.remaining_pending, 0);
  assert.ok(benchStore.outcomes.every((o) => o.unavailable_reason === null));

  // FX outage (ACWI leg needs EUR conversion), then recovery.
  const fxStore = mk();
  const fxDown = await markOutcomes({
    store: fxStore, now: NOW,
    fetchBars: async (t) => (t === "EURUSD=X" ? [] : goodBars(t)),
  });
  assert.equal(fxDown.marked, 0);
  assert.equal(fxDown.unmarkable.fx_unavailable, 4);
  assert.equal(fxStore.outcomes.length, 0);
  assert.equal((await markOutcomes({ store: fxStore, now: NOW, fetchBars: goodBars })).marked, 4);

  // Asset adjclose missing, then present: no unadjusted-close return
  // is ever permanently recorded.
  const adjStore = mk();
  const noAdj = async (t: string) =>
    t === "AAA"
      ? bars("2026-01-01", 400).map((b) => ({ ...b, adjClose: null }))
      : goodBars(t);
  const adjDown = await markOutcomes({ store: adjStore, now: NOW, fetchBars: noAdj });
  assert.equal(adjDown.marked, 0);
  assert.equal(adjDown.unmarkable.adjclose_unavailable, 4);
  assert.equal(adjStore.outcomes.length, 0);
  assert.equal((await markOutcomes({ store: adjStore, now: NOW, fetchBars: goodBars })).marked, 4);

  // Benchmark adjclose missing also defers.
  const benchAdjStore = mk();
  const benchNoAdj = async (t: string) =>
    t === "ACWI"
      ? bars("2026-01-01", 400, 50).map((b) => ({ ...b, adjClose: null }))
      : goodBars(t);
  const benchAdjDown = await markOutcomes({ store: benchAdjStore, now: NOW, fetchBars: benchNoAdj });
  assert.equal(benchAdjDown.marked, 0);
  assert.equal(benchAdjDown.unmarkable.adjclose_unavailable, 4);
  assert.equal(benchAdjStore.outcomes.length, 0);

  // Jev base-bar adjclose missing defers only the 21-bar row.
  const jevStore = mk();
  const jevNoAdj = async (t: string) => {
    if (t !== "AAA") return goodBars(t);
    return bars("2026-01-01", 400).map((b) =>
      b.date === "2026-02-01" ? { ...b, adjClose: null } : b);
  };
  const jevDown = await markOutcomes({ store: jevStore, now: NOW, fetchBars: jevNoAdj });
  assert.equal(jevDown.marked, 3);
  assert.equal(jevDown.unmarkable.adjclose_unavailable, 1);
  assert.equal((await markOutcomes({ store: jevStore, now: NOW, fetchBars: goodBars })).marked, 1);
});

test("P1-1: genuinely invalid bar is the permanent honest null", async () => {
  const store = stubStore([decision("dec_a", "AAA", "2026-02-01T00:00:00.000Z")]);
  const badEntry = async (t: string) => {
    if (t !== "AAA") return goodBars(t);
    const bs = bars("2026-01-01", 400);
    const entry = bs.findIndex((b) => b.date > "2026-02-01");
    bs[entry] = { ...bs[entry], close: 0, adjClose: 0 };
    return bs;
  };
  const res = await markOutcomes({ store, now: NOW, fetchBars: badEntry });
  assert.equal(res.marked, 4);
  assert.equal(res.marked_unavailable, 4);
  assert.equal(res.remaining_pending, 0);
  assert.ok(store.outcomes.every((o) => o.unavailable_reason === "invalid_bar"));
});

test("P1-2: entry bar too far from decision is no_entry_bar, never measured", async () => {
  const store = stubStore([decision("dec_gap", "GAP", "2026-02-01T00:00:00.000Z")]);
  const fetchOpts: { fromDate: string }[] = [];
  const res = await markOutcomes({
    store, now: new Date("2026-03-10T00:00:00.000Z"), // age 37d: not old
    fetchBars: async (t, o) => {
      if (o) fetchOpts.push(o);
      if (t !== "GAP") return goodBars(t);
      // Bars cover the decision, then a month-long gap: first bar
      // after the decision is 28 days away, not its entry.
      return [...bars("2026-01-01", 32), ...bars("2026-03-01", 100)];
    },
  });
  assert.equal(res.marked, 0);
  assert.equal(res.unmarkable.no_entry_bar, 4);
  assert.equal(store.outcomes.length, 0);
  // Coverage proven (bars on/before decision) => dead-letter now,
  // without waiting for the age bound.
  assert.deepEqual(res.dead_letter_candidates.map((c) => c.reason), ["no_entry_bar"]);
  // Fetch window covers the oldest pending decision minus lookback.
  assert.ok(fetchOpts.length > 0);
  assert.ok(fetchOpts.every((o) => o.fromDate === "2025-12-18"));
});

test("P1-2: entry at the proximity bound marks; one day past it does not", async () => {
  const store = stubStore([
    decision("dec_ok", "OKGAP", "2026-02-01T00:00:00.000Z"),
    decision("dec_far", "FARGAP", "2026-02-01T00:00:00.000Z"),
  ]);
  const res = await markOutcomes({
    store, now: NOW,
    fetchBars: async (t) => {
      if (t === "OKGAP") return [...bars("2026-01-01", 32), ...bars("2026-02-15", 200)]; // +14d
      if (t === "FARGAP") return [...bars("2026-01-01", 32), ...bars("2026-02-16", 200)]; // +15d
      return goodBars(t);
    },
  });
  assert.equal(res.marked, 4); // OKGAP only
  assert.equal(res.unmarkable.no_entry_bar, 4);
  assert.ok(store.outcomes.every((o) => o.decision_id === "dec_ok" && o.entry_date === "2026-02-15"));
});

test("P1-3: corrupt decision rows are contained; partial progress reported", async () => {
  const noCost = decision("dec_nocost", "AAA", "2026-01-05T00:00:00.000Z") as unknown as Record<string, unknown>;
  delete noCost.cost_measurement;
  const badBps = decision("dec_badbps", "CCC", "2026-01-06T00:00:00.000Z") as unknown as Record<string, unknown>;
  badBps.cost_paper = { round_trip_bps: "10", round_trip_bps_exact: "10" };
  const badCurrency = decision("dec_badccy", "DDD", "2026-01-07T00:00:00.000Z") as unknown as Record<string, unknown>;
  badCurrency.currency = 123;
  const store = stubStore([
    noCost as unknown as DecisionRow, // oldest: must not block the run
    badBps as unknown as DecisionRow,
    badCurrency as unknown as DecisionRow,
    decision("dec_good", "BBB", "2026-02-01T00:00:00.000Z"),
    null as unknown as DecisionRow, // identity-corrupt: excluded + counted
  ]);
  const res = await markOutcomes({ store, now: NOW, fetchBars: goodBars });
  assert.equal(res.marked, 4); // good decision still marked
  assert.equal(res.unmarkable.invalid_decision_row, 12);
  assert.equal(res.corrupt_decisions, 1);
  assert.equal(res.remaining_pending, 3);
  assert.equal(res.dead_letter_total, 3);
  assert.deepEqual(
    res.dead_letter_candidates.map((c) => c.decision_id).sort(),
    ["dec_badbps", "dec_badccy", "dec_nocost"],
  );
  // Direct compute on a corrupt row must not throw either.
  assert.doesNotThrow(() =>
    computeOutcome(noCost as unknown as DecisionRow, 5, bars("2026-01-01", 100), bars("2026-01-01", 100, 50), bars("2026-01-01", 100, 1)),
  );
});

test("P1-4: not-due/delisted symbol is not productive and dead-letters", async () => {
  const store = stubStore([
    // Entry bar exists, then bars stop (delisted after entry): every
    // horizon not_due forever under the old entry-bar rule.
    decision("dec_stuck", "STUCK", "2026-01-05T00:00:00.000Z"),
    decision("dec_live", "LIVE", "2026-02-01T00:00:00.000Z"),
  ]);
  const res = await markOutcomes({
    store, now: NOW, maxSymbols: 1,
    fetchBars: async (t) => (t === "STUCK" ? bars("2026-01-01", 6) : goodBars(t)),
  });
  assert.equal(res.marked, 4); // LIVE reached: STUCK consumed no slice
  assert.equal(res.symbols_attempted, 2);
  assert.equal(res.symbols_deferred, 0);
  assert.equal(res.unmarkable.not_due, 4);
  assert.equal(res.remaining_pending, 1);
  assert.deepEqual(
    res.dead_letter_candidates.map((c) => [c.symbol, c.reason]),
    [["STUCK", "not_due"]],
  );
});

test("P1-4: transiently blocked symbol is not productive either", async () => {
  const store = stubStore([
    decision("dec_adj", "NOADJ", "2026-01-05T00:00:00.000Z"),
    decision("dec_live", "LIVE", "2026-02-01T00:00:00.000Z"),
  ]);
  const res = await markOutcomes({
    store, now: NOW, maxSymbols: 1,
    fetchBars: async (t) =>
      t === "NOADJ"
        ? bars("2026-01-01", 400).map((b) => ({ ...b, adjClose: null }))
        : goodBars(t),
  });
  assert.equal(res.marked, 4);
  assert.equal(res.unmarkable.adjclose_unavailable, 4);
  assert.equal(res.symbols_deferred, 0);
});

test("P1-4: beyond the read hard cap, truncation is honest and bounded", async () => {
  const store = stubStore(
    [decision("dec_a", "AAA", "2026-02-01T00:00:00.000Z")],
    { scannedDecisions: 25000 },
  );
  const res = await markOutcomes({ store, now: NOW, fetchBars: goodBars });
  assert.equal(res.read_window.decisions_limit, 20000);
  assert.equal(res.read_window.decisions_scanned, 20001);
  assert.equal(res.read_window.decisions_truncated, true);
  assert.match(res.read_window.note, /TRUNCATED.*lower bounds/);
  assert.equal(res.marked, 4); // oldest within the window still attempted
});
