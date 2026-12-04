# Strategy promotion protocol

A strategy change is promoted only with a record that a skeptical outsider can
replay. This is the policy `research_ledger.POLICY_VERSION` names; changing the
policy is a version bump and a dated entry here, not a code tweak.

## What counts as a trial

| Event | Counts as | Where it is recorded |
| --- | --- | --- |
| Scheduled funnel scan | `total_tests` hypotheses, once per `scan_id` + spec + data | `funnel_history.log` |
| Manual `tier3_deep.py` rerun with the same parameters and scan id | nothing new | `funnel_history.log` |
| Manual rerun with any changed verdict-bearing parameter | a new trial | `funnel_history.log` (`spec_hash` differs) |
| `tools/batch_backtest.py`, `timemachine_mt5.py` CLI, `exit_policy_ab`, `edge_decay`, `ruin_20x`, `vol_dispersion`, `desk_scorecard` | one research run per invocation | `research_history.log` |
| A spec cell evaluated in a parameter sweep | one research run per evaluated cell, recorded by the tool that evaluates it | `research_history.log` |

Identical reruns are idempotent only when machine identity matches: same
`scan_id`, same `spec_hash`, same `data_hash`. Anything else is a new
hypothesis.

## Policy v1 — how research runs enter a promotion decision

1. **The live gate is unchanged.** `required_trials()` prices the funnel from
   `funnel_history.log` plus `LEGACY_TRIALS`. Research runs never silently
   raise or lower that bar.
2. **Promotion includes them.** A promotion document must cite the research
   trial ids (`research_history.log` rows) that motivated the change, and the
   reviewer must treat each cited run as a hypothesis the result was chosen
   against.
3. **Visibility, not automation.** `status.py`, `trials_total.py` and the
   dashboard report `funnel` and `research` totals side by side. Folding
   research runs into `required_trials()` is a policy change (v2) that needs
   the owner's recorded approval.
4. **Crashes count.** A failed research run is still a run; it is recorded with
   `status: "failed"` and cannot be deleted from the log.

## Required evidence for a promotion

- The `StrategySpec`: every parameter that can change a verdict
  (`strategy_spec.build_spec`).
- The data manifest the spec was applied to (`strategy_spec.build_data_manifest`).
- The gate values actually used: cumulative trials, `z_crit`, permutation `p`,
  and the cost-model version.
- Before/after measurements on the same data and costs (AGENTS.md §7).
- The trial ids (funnel and research) the candidate was selected against.
- A stated economic mechanism: why the effect should exist, who is on the
  other side, and when it should decay.

## Retirement

A promoted strategy is retired, not tuned indefinitely, when a
pre-registered forward test fails its rule (docs/audit-2026-12-04.md Phase 4).
A negative result is published with the same evidence as a positive one.
