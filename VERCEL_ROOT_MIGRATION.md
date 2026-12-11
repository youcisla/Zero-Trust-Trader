# Vercel root migration — v2-cloud/ → repo root

The v4/v5 app moved from `v2-cloud/` to the **repo root** so any agent (Claude,
Codex, Copilot, Cursor) can work on it without a subdirectory, and so the repo
is organised as one project, not two.

## What changed in the repo (this PR, `dev` → `main`, NOT merged yet)

- App at root: `main.py`, `index.html`, `bot/`, `docs/` (v4 docs), `pyproject.toml`
  (`[tool.vercel] entrypoint = "main:app"`), `vercel.json`, `requirements.txt`
  (merged with the original pipeline's), `.python-version`.
- Agent setup at root, merged with the original files (nothing overwritten
  blindly): `AGENTS.md`, `CLAUDE.md`, `.claude/` (original reviewer/worker
  agents, gate_guard/workspace_guard hooks and audit/preflight/ticket skills
  kept; v4 scout/skeptic/chief/jury/risk/news/fundamentals/portfolio/
  execution/monitor/evolution agents, `verify` skill, `trading-safety` rule
  and `block-live-trading.sh` hook added), `.codex/` and `.agents/` untouched.
- `v2-cloud/` is now a pointer README only. Its files are still there until a
  follow-up cleanup, after the root deployment is verified live.
- The original research pipeline is preserved at its root locations; see
  `research-pipeline/README.md` for the manifest and the planned `git mv`.

## What a human must change in Vercel (I cannot do this — it needs the dashboard)

1. Open https://vercel.com/youcefs-projects-0ea59449/youcisla-trade-bot/settings/build-and-deployment
2. **Root Directory: change `v2-cloud` to `./` (empty / repo root).**
3. Leave everything else: Framework Preset Python, Python 3.12,
   Install Command `pip install -r requirements.txt`, Production Branch `main`.
4. Environment variables: unchanged — `ETORO_CLIENT_ID`, `ETORO_CLIENT_SECRET`,
   `ETORO_REDIRECT_URI`, `APP_SECRET`, `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`
   (all already present for Production).
5. Redeploy (or push the merge — Vercel auto-deploys `main`). Check the
   Production deployment for the merge commit is **Ready**, then open
   https://youcisla-trade-bot.vercel.app/ and `/api/status` (mode must say
   Demo / paper-only, live trading off).

## If the Root Directory is NOT changed

Vercel will keep building `v2-cloud/` (the old, now-stale copy) and the root
app will never deploy. The merge alone is not enough — step 2 above is required.
