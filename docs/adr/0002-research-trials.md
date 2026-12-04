# ADR 0002 — Every research run is recorded

- **Status:** accepted (2026-12-04)
- **Context:** audit finding N3 (`docs/audit-2026-12-04.md`)

## Decision

Every research entry point is decorated with `research_ledger.research(tool)`
or wrapped in `trial_run(...)`. Each invocation appends one HMAC-chained row to
`research_history.log`:

```json
{"utc": "...", "tool": "batch_backtest", "spec_hash": "...", "data_hash": null,
 "result_sha256": "...", "promotion": false, "status": "ok"}
```

`research_ledger.py` publishes `research_summary.json` on each append so the
dashboard can report counts without parsing the log. Both files are gitignored
runtime state, like `funnel_history.log`.

## Why

`batch_backtest.py` and the other tools produced selection information — a
human reads the ranking and decides what to test next — while leaving no record.
A gate that prices only the scheduled funnel measures the funnel, not the
research process that designs it.

## Consequences

- A research run costs one append; a crash is recorded as `failed`, never
  silently dropped.
- The live gate is untouched: research runs are reported beside the funnel
  count, and folding them into `required_trials()` is a policy change
  (`docs/STRATEGY-PROMOTION.md`).
- A keyless tree writes unsigned rows and says so; it never claims integrity
  it cannot check.
- `data_hash` is null until Phase 2 snapshots exist; `spec_hash` currently
  covers the call arguments, not raw bar bytes.
