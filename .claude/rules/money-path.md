---
paths:
  - "run_funnel.py"
  - "position_manager.py"
  - "tier3_deep.py"
  - "policy_check.py"
  - "timemachine_mt5.py"
  - "trials_total.py"
---

# Money path — read `AGENTS.md` before you edit

Apply these safeguards to the historical pipeline.

- Do not lower a significance threshold, relax `permutation p < 0.05`, or
  change `bonferroni_z` to make a candidate pass. A candidate that fails, fails.
- Do not edit `LEGACY_TRIALS`. It is frozen history.
- Do not delete or rewrite `funnel_history.log`, `trades.csv`, or a run that did
  not work out. Losers stay in the ledger.
- Do not add `--apply` to a launcher or a scheduled task. The supervisor runs
  dry until a real position is open.

Two of these are also enforced mechanically, and a refusal from either is a
result rather than an obstacle: `permissions.deny` in `.claude/settings.json`,
and the `PreToolUse` guard at `.claude/hooks/gate_guard.py`. If a guard blocks
you, report it; do not look for a route around it.

`position_manager.py` may only reduce risk. Any change must keep `next_stop()`
returning `None` rather than a stop that moves away from price, and
`tests/test_position_manager.py` is the test that says so — if it fails, the
change is wrong, not the test.
