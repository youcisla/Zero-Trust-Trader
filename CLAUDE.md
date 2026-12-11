Read `AGENTS.md` in this repository. It is the authority: the safety invariants,
the eight fail-closed gates, and the hard rules for agents all live there, and
they are not repeated here because a second copy is the copy that drifts.

The parent workspace's `AGENTS.md` still applies where it does not conflict:
evidence over self-report, no gate weakening, no secrets in a tracked file.

Quick commands:

```bash
python -m unittest discover -s tests      # 343 tests, no terminal needed
python tools/check_docs.py                # docs agree with the tree
python tools/check_public.py              # nothing private is tracked
cd dashboard && cargo test --release      # 43 Rust tests
```

---

@AGENTS.md

<!-- CLAUDE.md starts with @AGENTS.md so Claude Code, Codex, Copilot and Cursor share one contract. Claude-only rules follow. -->

# CLAUDE.md — Zero-Trust Trader v4 app (repo root)

## Project

Single FastAPI app (`main.py`, `app = FastAPI`, entrypoint `main:app` in `pyproject.toml`) deployed on Vercel (project `youcisla-trade-bot`, root directory `./` (repo root), Python 3.12). Frontend is one `index.html` (Tailwind via CDN, Chart.js). No build step, no framework migration.

## Commands

```bash
# install (venv)
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt fastapi uvicorn
# local test (all routes must return 200; decision fail-closed without keys)
.venv/bin/python -m pytest  # if tests exist; otherwise use the TestClient snippet in DASHBOARD.md
.venv/bin/python bot/strategies.py   # strategy ranking
.venv/bin/python bot/paper_bot.py --limit 20
```

## Rules (non-negotiable)

- **Demo / paper only.** Never remove "Demo / Paper only" labels. Never claim profit, guaranteed wins, or that the app is "prod ready" as a money-making product. Keep "Not financial advice. You can lose money." visible.
- **No live trading.** No live broker order endpoint, no auto live orders, no unattended Real trading. Live = manual ticket only.
- **No secrets in the repo.** Env vars only (Vercel / GitHub Secrets). Never commit `.env`, keys, tokens, or CSV exports.
- **Fail closed.** Missing AI keys = `not_run` = NO_TRADE. Unknown fundamentals = fail. Never invent data, numbers, or news.
- **No re-tuning on the same data.** Self-evolution = champion-challenger with a NEW pre-registered out-of-sample trial (≥50 signals). See `docs/architecture.md`.
- **Push to `dev` only.** Never merge to `main` yourself; open a PR and let a human review it. Never create other branches/repos.
- **Binary files:** the GitHub push tool rejects binaries — use inline SVG/CSS only, no PNG/JPG.

## Key files

- `main.py` — all routes (`/api/scan`, `/api/status`, `/api/strategies`, `/api/decision`, `/api/news`, `/api/agents`, `/api/paper-trades`, `/api/risk`, `/api/activity`, `/api/connect`)
- `index.html` — dashboard (decision-first, hero, KPIs, strategies, news, tickets, risk, activity)
- `bot/strategies.py` — 9 strategies + 12-dimension scores
- `bot/agents.py` — agent-per-action + orchestrator
- `bot/ai_decision.py` — DeepSeek + Jev prompts (see `docs/prompts.md`)
- `bot/news_scan.py`, `bot/fundamentals.py`, `bot/cross_asset_scan.py`
- `docs/` — research, strategies, prompts, architecture, dos-and-donts
- `DASHBOARD.md`, `README.md`, `PROFESSIONAL_PLAN.md`

## Agents in this repo

See `.claude/agents/` — one agent per action (scout, skeptic, chief, jury, risk, news, fundamentals, portfolio, execution, monitor, evolution), matching `bot/agents.py`. Risk has veto power; one veto = NO_TRADE.
