# Zero-Trust Trader — v4 dashboard

![Zero-Trust Trader](https://youcisla-trade-bot.vercel.app/)

**Live demo:** https://youcisla-trade-bot.vercel.app/
**Repo:** https://github.com/youcisla/Zero-Trust-Trader (app at repo root, branch `dev` / `main`)

> **Not financial advice. Demo / paper only. You can lose money. No profit is promised — anywhere in this app, this README, or its docs. "Prod-ready" here means code quality, tests, and honest labels — not a money-making guarantee.**

## What it is

A dashboard that helps a non-technical person understand markets, AI decisions, and their own eToro Demo portfolio — in plain language, with the evidence shown for every claim.

- **Market scan** — cross-asset momentum (22 markets), paper-only.
- **Strategy library** — 9 strategies, each scored 0–100 on 12 dimensions (evidence, costs, drawdown, overfitting risk, liquidity, and more). You choose; the default is the highest-ranked. Past scores are not a promise of future profit. See `docs/strategies.md`.
- **AI decisions** — DeepSeek (main, Free) as scout / skeptic / chief / jury, and Jev (Premium, via OpenRouter) as a calibrated probability vote. Both fail closed if their keys are missing. See `docs/prompts.md`.
- **Real-time news** — Google News + Yahoo Finance RSS, every item with its source, link, and published time. Sentiment is a crude keyword count, labelled as such.
- **Agent-per-action** — 11 agents (scout, skeptic, chief, jury, risk, news, fundamentals, portfolio, execution, monitor, evolution), one job each, Risk with veto power, every step logged. See `docs/architecture.md`.
- **eToro connect** — OAuth + PKCE, Demo or Real after connecting (read-only in this app either way). Real trades are manual tickets only. The app cannot create eToro accounts.
- **Paper trades + risk** — size-capped paper trades, daily loss limit, kill-switch, full audit log.

## What it is NOT

- Not a bot that "wins every day". That does not exist. The original repo's own tests found **no edge** (best z=+2.40 vs a corrected bar of z=3.92 over 568 tests).
- Not live trading. There is **no live broker order endpoint** in this app, no auto-trading, no withdrawals.
- Not investment advice, and not a substitute for reading the filing behind a headline.
- Not a promise that any strategy, AI, or agent will make you money.

## Setup

### Run locally

```bash
pip install -r requirements.txt
python3 -m venv .venv && .venv/bin/pip install fastapi uvicorn requests cryptography PyJWT
.venv/bin/python -m uvicorn main:app --reload   # or: python3 -m pytest / TestClient, see below
```

### Environment variables (Vercel → Settings → Environment Variables, Production — never in the repo)

| Variable | What it is | Required? |
|---|---|---|
| `ETORO_CLIENT_ID` / `ETORO_CLIENT_SECRET` | eToro OAuth app (register at https://builders.etoro.com/) | Yes, for Connect |
| `ETORO_REDIRECT_URI` | `https://youcisla-trade-bot.vercel.app/api/connect?action=callback` | Yes, for Connect |
| `APP_SECRET` | Long random string (32+ chars) for cookie encryption | Yes |
| `DEEPSEEK_API_KEY` | DeepSeek — main AI | For AI decisions |
| `OPENROUTER_API_KEY` | OpenRouter — Jev (Premium) | For Jev probability |

### Deploy

Vercel project `youcisla-trade-bot`, root directory `./` (repo root — change it in Vercel → Settings → Build and Deployment → Root Directory, see `VERCEL_ROOT_MIGRATION.md`), Framework Python, Python 3.12. Single FastAPI app, `pyproject.toml` `[tool.vercel] entrypoint = "main:app"`. Cron `/api/scan` daily `0 7 * * *` UTC. Push to `dev`, open a PR, review the Vercel preview, then merge to `main`.

## Modes

| Mode | What happens |
|---|---|
| **Demo (default)** | eToro Demo portfolio, read-only. Paper trades only. |
| **Paper** | Practice trades, max €50, cost estimate shown, kill-switch aware. |
| **Real (read-only)** | View your Real portfolio in the app. No orders. A Real trade is a manual ticket you place in eToro yourself, after typing LIVE and ticking "I understand I can lose money". |

## Strategies + scores

See `docs/strategies.md` and `GET /api/strategies`. Top three (2026-12-11):

1. **200-day trend filter — 66.7/100** (default)
2. **Diversified factor blend — 64.2/100**
3. **Time-series momentum (12m − 1m) — 61.7/100**

Bottom: **meme-coin launch sniping — 21.7/100** (every replay lost money).

## Agents

See `docs/architecture.md` and `GET /api/agents`. One veto anywhere = NO_TRADE. Self-evolution = champion-challenger with a NEW pre-registered out-of-sample trial (≥50 signals). Re-tuning on the same data is forbidden.

## API

| Route | What it does |
|---|---|
| `GET /` | Dashboard |
| `GET /api/scan` | Cross-asset momentum scan (n=22) |
| `GET /api/status` | Mode, configured flags, risk limits |
| `GET /api/strategies` / `GET,POST /api/strategy` | Strategy library + selection |
| `GET /api/decision?ticker=AI.PA` | 5-gate AI decision, fail-closed |
| `GET /api/news?q=oil` | Real-time news with sources |
| `GET /api/agents` | Agent-per-action architecture |
| `GET/POST /api/paper-trades` | Paper trades only |
| `GET/POST /api/risk` | Limits + kill-switch |
| `GET /api/activity` | Audit log |
| `GET /api/history?ticker=USO` | 1y price history |
| `GET /api/connect?action=…` | eToro OAuth; `portfolio&account=demo\|real` |

## How to verify it independently (other than us)

1. Open the live site and `/api/status` — mode must say Demo / paper-only, live trading off.
2. Check `/api/strategies` — every score has a breakdown and a cited failure mode.
3. Ask the AI about a ticker — every gate must show pass/fail with numbers; missing keys must say `not_run`.
4. Record a paper trade, then check `/api/paper-trades` and `/api/activity` — the ledger is the evidence.
5. Run the pre-registered paper trial (≥50 signals, frozen rules, costs included) and judge it by the ledger, not by a story. If it does not show an edge after costs, the honest answer is "no edge yet".

## The original research pipeline (preserved)

This repository started as a **zero-trust trading-research pipeline** (Stage 3 of
TradeBot → TradeBotV2 → this repo): an autonomous research system for MetaTrader 5
where the AI has no authority to trade without human consent. Bonferroni +
permutation gates; it reports its own strategy has **no edge** (best measured
z=+2.40 vs a corrected bar of z=3.92 over 568 tests). That finding is the reason
the v4 app above is Demo/paper-first with a Risk veto — see `docs/LINEAGE.md`.

The original pipeline's files are preserved in this repository at their original
root locations (see `research-pipeline/README.md` for the full manifest). They were
**not** deleted in the root move: moving ~187 files with the GitHub API tools
available here (text-only snapshot pushes, one delete per approval, no `git mv`)
cannot be done safely in one change, and deleting files that cannot be recreated
would destroy the audit trail. The planned move — a local `git clone`, `git mv`
into `research-pipeline/`, review, then push — is documented in
`research-pipeline/README.md`. Until that lands, the app at root and the original
pipeline coexist: the app is `main.py` + `bot/` + `index.html`; the pipeline is
the `*.py` files at root, `strategies/`, `tests/`, `tools/`, `dashboard/` (Rust),
and `docs/` (the original docs — the v4 docs are `docs/research.md`,
`docs/strategies.md`, `docs/prompts.md`, `docs/architecture.md`,
`docs/dos-and-donts.md`).

Run the original pipeline's tests with `python -m unittest discover -s tests`
(343 tests, no terminal needed) and `python tools/check_docs.py`.

## Risks (France)

- **Tax (2026):** PFU 31.4% on realised gains; crypto-to-crypto not taxed until exit; disposals <€305/year exempt; professional-frequency trading can be reclassified to BIC. Recheck current rules before acting.
- **Regulation:** MiCA applies from 1 July 2026; AMF register. eToro: no PEA, foreign account reporting (form 3916).
- **Meme coins:** 76,000 of 100,000 Solana tokens in H1 2025 were rugs (≥$151M). The safety gates are *before* any strategy, not after.
- **Leverage:** EU retail CFD caps (30:1 majors, lower for crypto). Do not use leverage on meme coins.

## Docs

- `docs/research.md` — Twitter/X, YouTube, Reddit, LinkedIn, StackOverflow, Claude Code docs, trading bots, multi-agent orchestration (sources + dates).
- `docs/strategies.md` — strategy library, scores, evidence, failure modes.
- `docs/prompts.md` — DeepSeek + Jev prompts, gates, calibration.
- `docs/architecture.md` — agent-per-action, orchestration, self-evolution rules.
- `docs/dos-and-donts.md` — do's and don'ts for trading, UI/UX, GitHub Actions, agents, eToro, live money.
- `DASHBOARD.md` — dashboard guide for a non-technical user.
- `PROFESSIONAL_PLAN.md` — the professional plan this build follows.
- `CLAUDE.md` / `.claude/` — agent setup for this repo (Claude Code, Copilot, etc.).
- `research-pipeline/README.md` — the original research pipeline (see below), preserved for audit and replay.

## Do's and Don'ts (short version)

DO paper-trade first, size small, read the filing, keep the audit log, narrow eToro scopes, and let Risk veto. DON'T chase viral bots, re-tune on the same data, grant all scopes to a new app, or promise profit. Full list: `docs/dos-and-donts.md`.
