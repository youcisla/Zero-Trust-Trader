// Ledger backup envelope + dry-run restore plan (REL-06/ARCH-04/
// FIN-07/AUTO-04): round-trip, tamper, duplicate, invalid-row,
// truncation and conflict cases. No restore/write path exists.
import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateCosts } from "../src/lib/costs.ts";
import { buildDecisionRow, plainReasonForGate, type DecisionRow, type OutcomeRow } from "../src/lib/ledger.ts";
import {
  canonicalJson,
  computeBackupChecksum,
  createBackup,
  LEDGER_BACKUP_MAX_DECISIONS,
  LEDGER_BACKUP_MAX_OUTCOMES,
  LEDGER_BACKUP_RETENTION,
  restorePlan,
  validateBackup,
  type LedgerBackup,
} from "../src/lib/ledger-backup.ts";

function decision(id: string, over: Partial<DecisionRow> = {}): DecisionRow {
  const cost = estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 1000 });
  return {
    ...buildDecisionRow({
      id,
      symbol: "IWDA.AS",
      category: "etfs",
      kind: null,
      selected_strategy_id: "test",
      amount_eur: 50,
      measurement_notional_eur: 1000,
      price_at_decision: 100,
      price_as_of: "2026-12-01T00:00:00.000Z",
      currency: "EUR",
      bars: 252,
      gates: [{ id: "scan", name: "scan", applicable: true, status: "pass", value: null, threshold: null, detail: "d", plain: plainReasonForGate({ id: "scan", status: "pass" }) }],
      deterministic_pass: true,
      deepseek: { verdict: "BUY", model: "deepseek-chat", prompt_version: "v-test", text_sha256: null },
      jev: { verdict: "run", model: "typesafe/jev-1.14", prompt_version: "v-test", p: 0.7, p_min: 0.55, base_rate_in_context: null, event_definition: "e" },
      verdict: "BUY",
      cost_paper: cost,
      cost_measurement: cost,
      context_sha256: "abc",
      news: { total: 3, sentiment: 1, headlines_sha256: "def" },
      fundamentals_status: "not_applicable",
      durability: "durable",
      created_at: "2026-12-01T12:00:00.000Z",
    }),
    ...over,
  };
}

function outcome(decisionId: string, horizon: OutcomeRow["horizon_bars"] = 21, over: Partial<OutcomeRow> = {}): OutcomeRow {
  return {
    decision_id: decisionId,
    symbol: "IWDA.AS",
    horizon_bars: horizon,
    marked_at: "2026-12-22T00:00:00.000Z",
    entry_date: "2026-12-02",
    entry_open: 100,
    entry_close_adj: 100,
    exit_date: "2026-12-22",
    exit_close_adj: 105,
    raw_return: 0.05,
    benchmark_symbol: "ACWI",
    benchmark_return: 0.01,
    excess_return: 0.04,
    net_excess_return: 0.039,
    jev_event: false,
    unavailable_reason: null,
    ...over,
  };
}

const backup = () =>
  createBackup({
    decisions: [decision("dec_1"), decision("dec_2")],
    outcomes: [outcome("dec_1")],
    exported_at: "2026-12-14T00:00:00.000Z",
  });

/** Re-seal a mutated envelope so a test isolates one failure mode
 *  instead of always tripping the checksum first. */
function reseal(b: LedgerBackup): LedgerBackup {
  const rest = { ...b } as Partial<LedgerBackup>;
  delete rest.checksum;
  const body = rest as Omit<LedgerBackup, "checksum">;
  return { ...body, checksum: { algorithm: "sha256", value: computeBackupChecksum(body) } };
}
const clone = (b: LedgerBackup): LedgerBackup => JSON.parse(JSON.stringify(b)) as LedgerBackup;

test("round-trip: create -> JSON -> validate ok, counts and checksum present", () => {
  const b = backup();
  assert.equal(b.kind, "ztt-ledger-backup");
  assert.equal(b.schema_version, 1);
  assert.deepEqual(b.counts, { decisions: 2, outcomes: 1, total: 3 });
  assert.match(b.checksum.value, /^[0-9a-f]{64}$/);
  const v = validateBackup(JSON.parse(JSON.stringify(b)));
  assert.equal(v.ok, true, v.errors.join("; "));
  assert.deepEqual(v.warnings, []);
});

test("canonicalJson: key order does not change the checksum; junk throws", () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] }), canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
  assert.throws(() => canonicalJson({ x: Number.NaN }), /non-finite/);
  assert.throws(() => canonicalJson({ x: undefined }), /unsupported/);
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.throws(() => canonicalJson(cyclic), /circular/);
  // Non-plain objects must not silently encode as {} under a checksum.
  class Box { x = 1; }
  for (const junk of [
    new Date("2026-12-14T00:00:00.000Z"),
    new Map([["a", 1]]),
    new Set([1]),
    /regex/,
    new Box(),
    new String("boxed"),
    { nested: { when: new Date() } },
    [{ m: new Map() }],
  ])
    assert.throws(() => canonicalJson(junk), /non-plain object/, String(junk));
  assert.throws(() => canonicalJson({ [Symbol("s")]: 1, a: 1 }), /symbol/);
  const sparse: unknown[] = [];
  sparse[2] = 1;
  assert.throws(() => canonicalJson(sparse), /holes or extra properties/);
  const arrayWithProp = [1, 2] as unknown[] & { extra?: number };
  arrayWithProp.extra = 3;
  assert.throws(() => canonicalJson(arrayWithProp), /holes or extra properties/);
  // Null-prototype plain objects are still plain JSON.
  const nullProto: Record<string, unknown> = Object.create(null);
  nullProto.a = 1;
  assert.equal(canonicalJson(nullProto), canonicalJson({ a: 1 }));
  // Shuffled top-level keys still validate (checksum is canonical).
  const b = backup();
  const shuffled = Object.fromEntries(Object.entries(clone(b)).reverse());
  assert.equal(validateBackup(shuffled).ok, true);
});

test("tamper: edited row, count, exported_at or checksum all reject", () => {
  const editedRow = clone(backup());
  editedRow.rows.decisions[0].symbol = "EVIL";
  assert.match(validateBackup(editedRow).errors.join(" "), /checksum mismatch/);

  const editedCount = clone(backup());
  editedCount.counts.decisions = 99;
  const vc = validateBackup(editedCount);
  assert.equal(vc.ok, false);
  assert.match(vc.errors.join(" "), /counts\.decisions/);

  const editedDate = clone(backup());
  editedDate.exported_at = "2020-01-01T00:00:00.000Z";
  assert.match(validateBackup(editedDate).errors.join(" "), /checksum mismatch/);

  const badChecksum = clone(backup());
  badChecksum.checksum.value = "0".repeat(64);
  assert.match(validateBackup(badChecksum).errors.join(" "), /checksum mismatch/);

  const malformed = clone(backup());
  malformed.checksum.value = "not-hex";
  assert.match(validateBackup(malformed).errors.join(" "), /checksum must be/);
});

test("strict envelope: wrong kind/schema, unknown key, garbage input reject", () => {
  assert.equal(validateBackup(null).ok, false);
  assert.equal(validateBackup("backup").ok, false);
  assert.equal(validateBackup([]).ok, false);
  const wrongKind = reseal({ ...clone(backup()), kind: "other" as LedgerBackup["kind"] });
  assert.match(validateBackup(wrongKind).errors.join(" "), /kind must be/);
  const wrongSchema = reseal({ ...clone(backup()), schema_version: 2 as LedgerBackup["schema_version"] });
  assert.match(validateBackup(wrongSchema).errors.join(" "), /schema_version must be 1/);
  const extra = reseal({ ...clone(backup()), surprise: true } as LedgerBackup);
  assert.match(validateBackup(extra).errors.join(" "), /unknown top-level key "surprise"/);
});

test("duplicates: createBackup refuses; resealed duplicate envelope rejects", () => {
  assert.throws(
    () => createBackup({ decisions: [decision("dec_1"), decision("dec_1")], outcomes: [] }),
    /duplicate decision id/,
  );
  assert.throws(
    () => createBackup({ decisions: [], outcomes: [outcome("dec_1"), outcome("dec_1")] }),
    /duplicate outcome key/,
  );
  const dup = clone(backup());
  dup.rows.decisions.push(clone(backup()).rows.decisions[0]);
  dup.counts = { decisions: 3, outcomes: 1, total: 4 };
  assert.match(validateBackup(reseal(dup)).errors.join(" "), /duplicate decision id "dec_1"/);
});

test("invalid rows reject even with a valid checksum", () => {
  const badVerdict = clone(backup());
  badVerdict.rows.decisions[0].verdict = "MAYBE" as DecisionRow["verdict"];
  assert.match(validateBackup(reseal(badVerdict)).errors.join(" "), /verdict must be BUY or NO_TRADE/);

  const badJev = clone(backup());
  badJev.rows.decisions[0].jev.p = 1.5;
  assert.match(validateBackup(reseal(badJev)).errors.join(" "), /jev vote record is malformed/);

  const badHorizon = clone(backup());
  badHorizon.rows.outcomes[0].horizon_bars = 7 as OutcomeRow["horizon_bars"];
  assert.match(validateBackup(reseal(badHorizon)).errors.join(" "), /invalid outcome row/);

  const noId = clone(backup());
  noId.rows.decisions[0].id = "";
  assert.match(validateBackup(reseal(noId)).errors.join(" "), /invalid decision row/);
});

test("truncation / corrupt / dropped completeness rejects as restorable", () => {
  for (const completeness of [
    { truncated: true },
    { corrupt_rows: 1 },
    { duplicate_rows: 2 },
    { dropped_rows: 3 },
  ]) {
    const b = createBackup({
      decisions: [decision("dec_1")], outcomes: [], completeness,
      exported_at: "2026-12-14T00:00:00.000Z",
    });
    const v = validateBackup(b);
    assert.equal(v.ok, false, JSON.stringify(completeness));
    assert.match(v.errors.join(" "), /truncated|not restorable/);
    // And a plan against it is blocked with no inserts offered.
    const plan = restorePlan(b, { decisions: [], outcomes: [] });
    assert.equal(plan.blocked, true);
    assert.equal(plan.can_apply, false);
    assert.deepEqual(plan.entries, []);
  }
});

test("orphan outcome: validate warns, restorePlan blocks (can_apply false)", () => {
  const b = createBackup({
    decisions: [decision("dec_1")], outcomes: [outcome("dec_elsewhere")],
    exported_at: "2026-12-14T00:00:00.000Z",
  });
  const v = validateBackup(b);
  assert.equal(v.ok, true, v.errors.join("; "));
  assert.match(v.warnings.join(" "), /1 orphan outcome\(s\) reference decisions not in this envelope/);
  assert.match(v.warnings.join(" "), /blocked \(can_apply: false\)/);

  const plan = restorePlan(b, { decisions: [], outcomes: [] });
  assert.equal(plan.orphan_outcomes, 1);
  assert.equal(plan.blocked, true);
  assert.equal(plan.can_apply, false);
  // Entries still listed for inspection, like conflicts.
  assert.equal(plan.entries.find((e) => e.id === "dec_elsewhere:21")?.action, "insert");
  assert.match(plan.warnings.join(" "), /orphan/);

  // Blocked even when the decision already exists in the target:
  // the envelope itself must be self-contained evidence.
  const planExisting = restorePlan(b, { decisions: [decision("dec_elsewhere")], outcomes: [] });
  assert.equal(planExisting.orphan_outcomes, 1);
  assert.equal(planExisting.blocked, true);
  assert.equal(planExisting.can_apply, false);
});

test("createBackup refuses exported_at/completeness/caps validateBackup would reject", () => {
  const rows = { decisions: [decision("dec_1")], outcomes: [outcome("dec_1")] };
  for (const exported_at of ["not-a-date", "2026-12-14", "Dec 14 2026", "2026-02-30T00:00:00.000Z", ""])
    assert.throws(() => createBackup({ ...rows, exported_at }), /exported_at must be an ISO date-time/, exported_at);
  for (const completeness of [
    { corrupt_rows: -1 },
    { duplicate_rows: 1.5 },
    { dropped_rows: Number.NaN },
    { truncated: "yes" as unknown as boolean },
    { truncatedd: true } as Record<string, unknown>,
  ])
    assert.throws(
      () => createBackup({ ...rows, completeness: completeness as never }),
      /completeness/,
      JSON.stringify(completeness),
    );
  // A typo'd top-level input key must not be silently ignored.
  assert.throws(
    () => createBackup({ ...rows, exportedAt: "2026-12-14T00:00:00.000Z" } as never),
    /unknown key "exportedAt"/,
  );
  // Over-cap counts refuse instead of minting a rejected envelope.
  const base = decision("dec_base");
  const manyDecisions = Array.from(
    { length: LEDGER_BACKUP_MAX_DECISIONS + 1 },
    (_, i) => ({ ...base, id: `dec_${i}` }),
  );
  assert.throws(
    () => createBackup({ decisions: manyDecisions, outcomes: [] }),
    /rows\.decisions exceeds cap 5000/,
  );
  const manyOutcomes = Array.from(
    { length: LEDGER_BACKUP_MAX_OUTCOMES + 1 },
    (_, i) => outcome(`dec_${i}`),
  );
  assert.throws(
    () => createBackup({ decisions: [], outcomes: manyOutcomes }),
    /rows\.outcomes exceeds cap 20000/,
  );
  // Valid inputs still mint a validateBackup-clean envelope, and a
  // labelled-incomplete one is the only rejected envelope minted.
  assert.equal(validateBackup(createBackup(rows)).ok, true);
  const incomplete = createBackup({ ...rows, completeness: { truncated: true } });
  assert.equal(incomplete.completeness.truncated, true);
  assert.match(validateBackup(incomplete).errors.join(" "), /truncated/);
});

test("createBackup refuses invalid legacy rows with a clear error", () => {
  const legacy = decision("dec_legacy") as unknown as Record<string, unknown>;
  delete legacy.strategy_note;
  legacy.surprise_field = "from an old schema";
  assert.throws(
    () => createBackup({ decisions: [legacy as never], outcomes: [] }),
    /createBackup refused:.*(unknown key "surprise_field"|strategy_note must be a string)/,
  );
  // Non-plain values the checksum cannot cover refuse clearly too.
  const withDate = decision("dec_date", {
    ai_usage: { deepseek: { at: new Date() }, jev: null },
  });
  assert.throws(
    () => createBackup({ decisions: [withDate], outcomes: [] }),
    /createBackup refused:.*non-plain object \(Date\)/,
  );
});

test("validateBackup rejects unknown nested keys and extra row fields", () => {
  const mutations: [string, (b: LedgerBackup) => void, RegExp][] = [
    ["counts", (b) => { (b.counts as Record<string, unknown>).extra = 1; }, /counts: unknown key "extra"/],
    ["completeness", (b) => { (b.completeness as Record<string, unknown>).extra = 1; }, /completeness: unknown key "extra"/],
    ["rows", (b) => { (b.rows as Record<string, unknown>).extra = []; }, /rows: unknown key "extra"/],
    ["checksum", (b) => { (b.checksum as Record<string, unknown>).extra = 1; }, /checksum: unknown key "extra"/],
    ["decision row", (b) => { (b.rows.decisions[0] as Record<string, unknown>).extra = 1; }, /decisions\[0\] \(dec_1\): unknown key "extra"/],
    ["outcome row", (b) => { (b.rows.outcomes[0] as Record<string, unknown>).extra = 1; }, /outcomes\[0\] \(dec_1:21\): unknown key "extra"/],
    ["gate", (b) => { (b.rows.decisions[0].gates[0] as Record<string, unknown>).extra = 1; }, /gates\[0\]: unknown key "extra"/],
    ["deepseek", (b) => { (b.rows.decisions[0].deepseek as Record<string, unknown>).extra = 1; }, /deepseek: unknown key "extra"/],
    ["jev", (b) => { (b.rows.decisions[0].jev as Record<string, unknown>).extra = 1; }, /jev: unknown key "extra"/],
    ["cost_paper", (b) => { (b.rows.decisions[0].cost_paper as Record<string, unknown>).extra = 1; }, /cost_paper: unknown key "extra"/],
    ["cost_measurement", (b) => { (b.rows.decisions[0].cost_measurement as Record<string, unknown>).extra = 1; }, /cost_measurement: unknown key "extra"/],
    ["news", (b) => { (b.rows.decisions[0].news as Record<string, unknown>).extra = 1; }, /news: unknown key "extra"/],
    ["ai_usage", (b) => {
      b.rows.decisions[0].ai_usage = { deepseek: null, jev: null, extra: 1 } as never;
    }, /ai_usage: unknown key "extra"/],
  ];
  for (const [label, mutate, pattern] of mutations) {
    const b = clone(backup());
    mutate(b);
    // Checksum extra key cannot be resealed away: reseal replaces
    // the checksum object, so re-add the extra key after resealing
    // (checksum value itself still covers the rest of the envelope).
    const sealed = label === "checksum"
      ? { ...reseal(clone(backup())), checksum: { ...backup().checksum, extra: 1 } }
      : reseal(b);
    const v = validateBackup(sealed);
    assert.equal(v.ok, false, label);
    assert.match(v.errors.join(" "), pattern, label);
  }
  // Missing/mistyped required fields reject too (legacy rows).
  const noBars = clone(backup());
  (noBars.rows.decisions[0] as Record<string, unknown>).bars = "many";
  assert.match(validateBackup(reseal(noBars)).errors.join(" "), /bars must be/);
  const noEntryOpen = clone(backup());
  delete (noEntryOpen.rows.outcomes[0] as Record<string, unknown>).entry_open;
  assert.match(validateBackup(reseal(noEntryOpen)).errors.join(" "), /entry_open must be finite or null/);
  const badExportedAt = reseal({ ...clone(backup()), exported_at: "2026-02-30T00:00:00.000Z" });
  assert.match(validateBackup(badExportedAt).errors.join(" "), /exported_at must be an ISO date-time/);
});

test("restorePlan: insert new, skip identical, id-only skip is unverified", () => {
  const b = backup();
  const plan = restorePlan(b, {
    decisions: [decision("dec_1")], // identical content
    outcomes: [],
    decision_ids: ["dec_2"], // id known, content unknown
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.blocked, false);
  assert.equal(plan.can_apply, true);
  assert.equal(plan.orphan_outcomes, 0);
  assert.equal(plan.dry_run, true);
  assert.deepEqual(plan.summary, { insert: 1, skip_identical: 1, skip_existing_unverified: 1, conflict: 0 });
  assert.equal(plan.entries.find((e) => e.id === "dec_1:21")?.action, "insert");
});

test("restorePlan: same id different content conflicts and blocks everything", () => {
  const b = backup();
  const plan = restorePlan(b, {
    decisions: [decision("dec_1", { verdict: "NO_TRADE" })],
    outcomes: [outcome("dec_1", 21, { net_excess_return: -0.5 })],
  });
  assert.equal(plan.blocked, true);
  assert.equal(plan.can_apply, false);
  assert.equal(plan.summary.conflict, 2);
  // dec_2 is still listed as insert for inspection, but blocked.
  assert.equal(plan.entries.find((e) => e.id === "dec_2")?.action, "insert");
  assert.match(plan.note, /never overwritten silently/);
});

test("restorePlan: invalid backup or duplicate existing rows block, inputs unmutated", () => {
  const tampered = clone(backup());
  tampered.rows.decisions[0].amount_eur = 999999;
  const plan = restorePlan(tampered, { decisions: [], outcomes: [] });
  assert.equal(plan.ok, false);
  assert.equal(plan.blocked, true);
  assert.deepEqual(plan.entries, []);

  const dupExisting = restorePlan(backup(), {
    decisions: [decision("dec_1"), decision("dec_1", { verdict: "NO_TRADE" })],
    outcomes: [],
  });
  assert.equal(dupExisting.blocked, true);
  assert.match(dupExisting.errors.join(" "), /appears twice with different content/);

  const b = backup();
  const before = JSON.stringify(b);
  restorePlan(b, { decisions: [decision("dec_1")], outcomes: [] });
  assert.equal(JSON.stringify(b), before);
});

test("retention guidance constants are explicit and non-automated", () => {
  assert.equal(LEDGER_BACKUP_RETENTION.min_verified_copies, 2);
  assert.equal(LEDGER_BACKUP_RETENTION.verify_checksum_before_restore, true);
  assert.match(LEDGER_BACKUP_RETENTION.note, /No automated backup/);
});
