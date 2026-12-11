# Original research pipeline — preserved, not deleted

This folder is the manifest for the **original Zero-Trust Trader research
pipeline** (Stage 3 of TradeBot → TradeBotV2 → this repo). The pipeline itself
is preserved in this repository at its original root locations — it was **not**
moved into this folder in the root-move PR, and nothing was deleted.

## Why it was not moved (yet)

Moving ~187 files (about 70 root entries: `*.py` at root, `strategies/`,
`tests/`, `tools/`, `dashboard/` (Rust), `docs/` (original docs), plus
`ACCOUNT_CONTRACT.md`, `DESK.md`, `DISCLAIMER.md`, `desk.toml`, and more)
with the GitHub API tools available to the agents here cannot be done safely
in one change:

- The push tool is a text-only snapshot push (max 2,000 files / 16 MiB UTF-8,
  no binaries, no deletions) — it cannot do a `git mv`.
- Deleting the old paths needs one `delete_file` call per file, each with its
  own approval — ~70 approvals for a move that a single `git mv` does atomically.
- Binary files in the tree (e.g. `docs/dashboard.png`) cannot be pushed with
  that tool at all, so a snapshot move would silently lose them.
- Deleting root files that cannot be recreated would destroy the audit trail
  the pipeline exists to provide.

## The planned move (for a human with a local clone)

```bash
git clone https://github.com/youcisla/Zero-Trust-Trader.git
cd Zero-Trust-Trader
git checkout dev
git mv <each root pipeline file> research-pipeline/   # see manifest below
git mv strategies tests tools dashboard research-pipeline/
git commit -m "research-pipeline: move original pipeline under research-pipeline/"
git push origin dev
```

Review the diff, check `python -m unittest discover -s research-pipeline/tests`
still passes (paths inside the pipeline assume root — expect import/path fixes),
then open a PR. Do not do this in the same PR as the root move.

## Manifest — files that belong to the original pipeline

Root files (at their original locations for now): `ACCOUNT_CONTRACT.md`,
`CHANGELOG.md`, `CONTRIBUTING.md`, `DESK.md`, `DISCLAIMER.md`, `LICENSE`,
`MetaTrader5.pyi`, `SECURITY.md`, `agent_brief.py`, `audit.py`,
`backup_market_watch.py`, `cost_model.py`, `data_snapshot.py`, `demo_pilot.py`,
`desk.py`, `desk.toml`, `desk_store.py`, `export_ledger.py`, `forward_log.py`,
`keep_awake.py`, `kill_switch.py`, `make_liquid.py`, `manual_safety_smoke.py`,
`marketdata.py`, `news_edge.py`, `policy_check.py`, `position_manager.py`,
`process_lock.py`, `pyrightconfig.json`, `report.py`, `report_funnel.py`,
`requirements-dev.txt`, `requirements-validation.txt`, `research_ledger.py`,
`risk_budget.py`, `ruff.toml`, `run_digest.cmd`, `run_forward.cmd`,
`run_funnel.cmd`, `run_funnel.py`, `selfimprove.py`, `start_supervisor.bat`,
`status.py`, `stops.py`, `strategy_spec.py`, `tier1_universe.py`,
`tier2_patterns.py`, `tier3_deep.py`, `timemachine_mt5.py`, `trials_total.py`,
plus directories `strategies/`, `tests/`, `tools/`, `dashboard/` (Rust),
and the original files in `docs/` (the v4 docs are `docs/research.md`,
`docs/strategies.md`, `docs/prompts.md`, `docs/architecture.md`,
`docs/dos-and-donts.md`).

Shared root files (used by both the app and the pipeline, merged — not moved):
`README.md`, `AGENTS.md`, `CLAUDE.md`, `requirements.txt`, `.env.example`,
`.gitignore`, `.claude/`, `.codex/`, `.agents/`, `.github/`.

## What the pipeline is

An autonomous trading-research pipeline for MetaTrader 5 where the agent may
look at everything and do almost nothing. Its own evidence: no statistically
significant edge (best z=+2.40 vs a corrected bar of z=3.92 over 568 tests).
See `docs/LINEAGE.md` and the root `README.md`. That finding is why the v4 app
at repo root is Demo/paper-first with a Risk veto.
