// Ledger backup restore apply (REL-06/ARCH-04, Sprint 7): dry-run
// default, checksum-bound confirmation, durable-only, insert-only
// idempotency, conflict/partial-failure/race handling, plus the
// schedule/off-site design code (disabled by default, can_run false,
// retention plan deletes nothing) and static route-gate assertions.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { estimateCosts } from "../src/lib/costs.ts";
import {
  buildDecisionRow,
  createEphemeralStore,
  plainReasonForGate,
  type DecisionRow,
  type LedgerStore,
  type OutcomeRow,
} from "../src/lib/ledger.ts";
import {
  backupObjectKey,
  createBackup,
  planBackupRetention,
  resolveLedgerBackupSchedule,
  restoreApplyConfirmation,
  restoreLedgerBackup,
  type BackupCopyMeta,
} from "../src/lib/ledger-backup.ts";

function decision(id: string, over: Partial<DecisionRow> = {}): DecisionRow {
  const cost = estimateCosts({ category: "etfs", symbol: "IWDA.AS", currency: "EUR", amountEur: 1000 });
  return {
    ...buildDecisionRow({
      id, symbol: "IWDA.AS", category: "etfs", kind: null,
      selected_strategy_id: "test", amount_eur: 50,
      measurement_notional_eur: 1000, price_at_decision: 100,
      price_as_of: "2026-12-01T00:00:00.000Z", currency: "EUR", bars: 252,
      gates: [{ id: "scan", name: "scan", applicable: true, status: "pass", value: null, threshold: null, detail: "d", plain: plainReasonForGate({ id: "scan", status: "pass" }) }],
      deterministic_pass: true,
      deepseek: { verdict: "BUY", model: "deepseek-chat", prompt_version: "v-test", text_sha256: null },
      jev: { verdict: "run", model: "typesafe/jev-1.14", prompt_version: "v-test", p: 0.7, p_min: 0.55, base_rate_in_context: null, event_definition: "e" },
      verdict: "BUY", cost_paper: cost, cost_measurement: cost,
      context_sha256: "abc",
      news: { total: 3, sentiment: 1, headlines_sha256: "def" },
      fundamentals_status: "not_applicable", durability: "durable",
      created_at: "2026-12-01T12:00:00.000Z",
    }),
    ...over,
  };
}

function outcome(decisionId: string, over: Partial<OutcomeRow> = {}): OutcomeRow {
  return {
    decision_id: decisionId, symbol: "IWDA.AS", horizon_bars: 21,
    marked_at: "2026-12-22T00:00:00.000Z", entry_date: "2026-12-02",
    entry_open: 100, entry_close_adj: 100, exit_date: "2026-12-22",
    exit_close_adj: 105, raw_return: 0.05, benchmark_symbol: "ACWI",
    benchmark_return: 0.01, excess_return: 0.04, net_excess_return: 0.039,
    jev_event: false, unavailable_reason: null, ...over,
  };
}

const backup = () =>
  createBackup({
    decisions: [decision("dec_1"), decision("dec_2")],
    outcomes: [outcome("dec_1")],
    exported_at: "2026-12-14T00:00:00.000Z",
  });

/** Ephemeral store relabelled durable (apply refuses ephemeral),
 *  with an append counter so "writes nothing" is asserted, not assumed. */
function fakeDurableStore(): { store: LedgerStore; appends: () => number } {
  const inner = createEphemeralStore();
  let appends = 0;
  const store: LedgerStore = {
    ...inner,
    health: () => ({ ...inner.health(), mode: "durable", configured: true }),
    appendDecision: (row) => { appends++; return inner.appendDecision(row); },
    appendOutcome: (row) => { appends++; return inner.appendOutcome(row); },
  };
  return { store, appends: () => appends };
}

test("dry-run is the default: writes nothing, returns checksum-bound confirmation", async () => {
  const { store, appends } = fakeDurableStore();
  const b = backup();
  const receipt = await restoreLedgerBackup({ backup: b, store });
  assert.equal(receipt.ok, true, receipt.blockers.join("; "));
  assert.equal(receipt.mode, "dry_run");
  assert.equal(receipt.write_attempted, false);
  assert.equal(appends(), 0);
  assert.equal(receipt.plan.summary.insert, 3);
  assert.equal(receipt.apply_confirmation, restoreApplyConfirmation(b.checksum.value));
  assert.match(receipt.restore_id ?? "", /^restore_[0-9a-f]{32}$/);
  assert.equal((await store.listDecisions()).length, 0);
});

test("apply without/with wrong confirmation writes nothing", async () => {
  const { store, appends } = fakeDurableStore();
  const b = backup();
  for (const confirmation of [undefined, "", "APPLY-RESTORE", restoreApplyConfirmation("0".repeat(64)), restoreApplyConfirmation("é".repeat(64))]) {
    const receipt = await restoreLedgerBackup({ backup: b, store, mode: "apply", confirmation });
    assert.equal(receipt.ok, false);
    assert.equal(receipt.write_attempted, false);
    assert.match(receipt.blockers.join(" "), /confirmation does not match/);
  }
  assert.equal(appends(), 0);
});

test("apply inserts, verifies, and re-apply is an idempotent no-op", async () => {
  const { store } = fakeDurableStore();
  const b = backup();
  const confirmation = restoreApplyConfirmation(b.checksum.value);
  const first = await restoreLedgerBackup({ backup: b, store, mode: "apply", confirmation });
  assert.equal(first.ok, true, JSON.stringify(first.blockers));
  assert.deepEqual(first.inserted, { decisions: 2, outcomes: 1 });
  assert.equal(first.verification?.ok, true);
  assert.equal(first.verification?.checked, 3);
  assert.equal((await store.listDecisions()).length, 2);
  assert.equal((await store.listOutcomes()).length, 1);

  const second = await restoreLedgerBackup({ backup: b, store, mode: "apply", confirmation });
  assert.equal(second.ok, true);
  assert.equal(second.restore_id, first.restore_id);
  assert.deepEqual(second.inserted, { decisions: 0, outcomes: 0 });
  assert.equal(second.plan.summary.skip_identical, 3);
  assert.equal((await store.listDecisions()).length, 2);
  assert.equal((await store.listOutcomes()).length, 1);
});

test("conflict blocks the whole apply: no partial inserts, nothing overwritten", async () => {
  const { store, appends } = fakeDurableStore();
  await store.appendDecision(decision("dec_1", { verdict: "NO_TRADE" }));
  const before = appends();
  const b = backup();
  const receipt = await restoreLedgerBackup({
    backup: b, store, mode: "apply",
    confirmation: restoreApplyConfirmation(b.checksum.value),
  });
  assert.equal(receipt.ok, false);
  assert.equal(receipt.write_attempted, false);
  assert.equal(appends(), before);
  assert.equal(receipt.plan.summary.conflict, 1);
  const stored = await store.listDecisions();
  assert.equal(stored.length, 1);
  assert.equal(stored[0].verdict, "NO_TRADE");
});

test("tampered / orphan backups never apply", async () => {
  const { store, appends } = fakeDurableStore();
  const tampered = JSON.parse(JSON.stringify(backup()));
  tampered.rows.decisions[0].amount_eur = 999999;
  const r1 = await restoreLedgerBackup({
    backup: tampered, store, mode: "apply",
    confirmation: restoreApplyConfirmation(tampered.checksum.value),
  });
  assert.equal(r1.ok, false);
  assert.equal(r1.restore_id, null);

  const orphan = createBackup({
    decisions: [decision("dec_1")], outcomes: [outcome("dec_elsewhere")],
    exported_at: "2026-12-14T00:00:00.000Z",
  });
  const r2 = await restoreLedgerBackup({
    backup: orphan, store, mode: "apply",
    confirmation: restoreApplyConfirmation(orphan.checksum.value),
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.plan.orphan_outcomes, 1);
  assert.equal(appends(), 0);
});

test("ephemeral store: dry-run plans, apply refuses (not a recovery)", async () => {
  const store = createEphemeralStore();
  const b = backup();
  const dry = await restoreLedgerBackup({ backup: b, store });
  assert.equal(dry.ok, true);
  assert.equal(dry.apply_confirmation, null);
  assert.match(dry.note, /blocked/);
  const applied = await restoreLedgerBackup({
    backup: b, store, mode: "apply",
    confirmation: restoreApplyConfirmation(b.checksum.value),
  });
  assert.equal(applied.ok, false);
  assert.equal(applied.write_attempted, false);
  assert.match(applied.blockers.join(" "), /ephemeral/);
  assert.equal((await store.listDecisions()).length, 0);
});

test("corrupt/truncated existing read blocks apply before any write", async () => {
  const { store: base, appends } = fakeDurableStore();
  const corrupt: LedgerStore = {
    ...base,
    listDecisionsDetailed: async () => ({ rows: [], scanned: 3, corrupt: 3, duplicates: 0 }),
  };
  const b = backup();
  const receipt = await restoreLedgerBackup({
    backup: b, store: corrupt, mode: "apply",
    confirmation: restoreApplyConfirmation(b.checksum.value),
  });
  assert.equal(receipt.ok, false);
  assert.match(receipt.blockers.join(" "), /corrupt row/);
  assert.equal(appends(), 0);
});

test("partial failure stops, reports not_attempted, retry resumes idempotently", async () => {
  const { store: base } = fakeDurableStore();
  let failOnce = true;
  const flaky: LedgerStore = {
    ...base,
    appendDecision: async (row) => {
      if (row.id === "dec_2" && failOnce) {
        failOnce = false;
        return { ok: false, error: "simulated store failure" };
      }
      return base.appendDecision(row);
    },
  };
  const b = backup();
  const confirmation = restoreApplyConfirmation(b.checksum.value);
  const first = await restoreLedgerBackup({ backup: b, store: flaky, mode: "apply", confirmation });
  assert.equal(first.ok, false);
  assert.deepEqual(first.inserted, { decisions: 1, outcomes: 0 });
  assert.equal(first.failed.length, 1);
  assert.equal(first.not_attempted, 1); // the outcome, after dec_2
  assert.equal(first.verification?.ok, false);

  const retry = await restoreLedgerBackup({ backup: b, store: flaky, mode: "apply", confirmation });
  assert.equal(retry.ok, true, JSON.stringify(retry.blockers));
  assert.deepEqual(retry.inserted, { decisions: 1, outcomes: 1 });
  assert.equal(retry.plan.summary.skip_identical, 1); // dec_1 from attempt 1
  assert.equal((await base.listDecisions()).length, 2);
  assert.equal((await base.listOutcomes()).length, 1);
});

test("same-id different-content race is caught by post-apply verification", async () => {
  const { store: base } = fakeDurableStore();
  const racy: LedgerStore = {
    ...base,
    appendDecision: async (row) => {
      if (row.id === "dec_2") {
        // A concurrent writer stored different content under dec_2
        // after planning; the id claim reports duplicate.
        await base.appendDecision(decision("dec_2", { verdict: "NO_TRADE" }));
        return { ok: true, duplicate: true };
      }
      return base.appendDecision(row);
    },
  };
  const b = backup();
  const receipt = await restoreLedgerBackup({
    backup: b, store: racy, mode: "apply",
    confirmation: restoreApplyConfirmation(b.checksum.value),
  });
  assert.equal(receipt.ok, false);
  assert.equal(receipt.skipped_duplicate, 1);
  assert.deepEqual(receipt.verification?.missing_or_mismatched, ["decision:dec_2"]);
});

test("schedule design: disabled by default, garbage fails closed, never can_run", () => {
  const off = resolveLedgerBackupSchedule({});
  assert.equal(off.enabled, false);
  assert.equal(off.can_run, false);
  assert.equal(off.destination, null);
  assert.equal(off.config_error, null);
  assert.match(off.note, /schedules nothing, uploads nothing/);

  const garbage = resolveLedgerBackupSchedule({
    LEDGER_BACKUP_SCHEDULE_ENABLED: "yes",
    LEDGER_BACKUP_OFFSITE_DESTINATION: "https://example.invalid/bucket?token=secret",
  });
  assert.equal(garbage.enabled, false);
  assert.equal(garbage.can_run, false);
  assert.match(garbage.config_error ?? "", /failing closed/);
  assert.doesNotMatch(JSON.stringify(garbage), /secret|example\.invalid/);

  const intended = resolveLedgerBackupSchedule({
    LEDGER_BACKUP_SCHEDULE_ENABLED: "true",
    LEDGER_BACKUP_OFFSITE_DESTINATION: "s3_compatible",
  });
  assert.equal(intended.enabled, true);
  assert.equal(intended.destination, "s3_compatible");
  // Even fully intended, nothing runs until the owner provisions a
  // destination and approves the adapter/cron — blockers say so.
  assert.equal(intended.can_run, false);
  assert.match(intended.blockers.join(" "), /no upload adapter/);
  assert.match(intended.blockers.join(" "), /dry-run-restored/);
});

test("backupObjectKey is deterministic per checksum and rejects junk", () => {
  const b = backup();
  const key = backupObjectKey(b);
  assert.equal(key, `ztt-ledger-backup/2026/12/14/ztt-ledger-backup-${b.checksum.value}.json`);
  assert.equal(backupObjectKey(JSON.parse(JSON.stringify(b))), key);
  assert.throws(
    () => backupObjectKey({ exported_at: "not-a-date", checksum: b.checksum }),
    /exported_at/,
  );
  assert.throws(
    () => backupObjectKey({ exported_at: b.exported_at, checksum: { algorithm: "sha256", value: "XYZ" } }),
    /checksum/,
  );
});

test("retention plan: GFS buckets, unverified kept, verified floor across locations", () => {
  const copy = (id: string, created_at: string, over: Partial<BackupCopyMeta> = {}): BackupCopyMeta => ({
    id, created_at, checksum_verified: true, location: "offsite-a", ...over,
  });
  const now = new Date("2026-12-14T12:00:00.000Z");
  // 40 daily verified copies in one location + 1 old copy elsewhere.
  const copies: BackupCopyMeta[] = [
    copy("elsewhere-old", "2025-01-05T08:15:00.000Z", { location: "offsite-b" }),
    ...Array.from({ length: 40 }, (_, i) => {
      const d = new Date(now.getTime() - i * 86_400_000);
      return copy(`daily-${i}`, d.toISOString());
    }),
    copy("unverified", "2024-01-01T08:15:00.000Z", { checksum_verified: false }),
    copy("malformed", "not-a-date"),
    copy("future", "2027-01-01T08:15:00.000Z"),
  ];
  const plan = planBackupRetention(copies, now);
  assert.match(plan.note, /nothing is deleted/);
  // Newest 14 daily buckets kept; older dailies beyond weekly/monthly
  // buckets become candidates, but never the safety-rail copies.
  for (let i = 0; i < 14; i++) assert.ok(plan.keep.includes(`daily-${i}`), `daily-${i} kept`);
  for (const id of ["unverified", "malformed", "future"])
    assert.ok(plan.keep.includes(id), `${id} never a prune candidate`);
  assert.ok(plan.prune_candidates.length > 0);
  // The only second-location verified copy must survive the floor.
  assert.ok(plan.keep.includes("elsewhere-old"));
  assert.ok(!plan.prune_candidates.includes("elsewhere-old"));
  // Keep + candidates partition the input.
  assert.equal(plan.keep.length + plan.prune_candidates.length, copies.length);

  // Tiny set: nothing is ever a candidate (floor cannot hold).
  const tiny = planBackupRetention(
    [copy("a", "2026-12-14T08:15:00.000Z"), copy("b", "2025-12-14T08:15:00.000Z", { location: "offsite-b" })],
    now,
  );
  assert.deepEqual(tiny.prune_candidates, []);
});

test("restore route is owner-gated: no cron auth, OWNER required, dry-run default", () => {
  const route = readFileSync(
    new URL("../src/app/api/ledger/restore/route.ts", import.meta.url), "utf8");
  assert.match(route, /requireOperator/);
  assert.match(route, /ownerConfigured/);
  assert.match(route, /owner_not_configured/);
  assert.doesNotMatch(route, /hasCronAuth|isLedgerAuthorized/);
  assert.match(route, /rec\.mode === "apply" \? "apply" : "dry_run"/);
  assert.match(route, /originAllowed/);
  assert.match(route, /MAX_RESTORE_BODY_BYTES/);
});
