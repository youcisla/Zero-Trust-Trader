# Zero-Trust Trader

**Live:** https://youcisla-trade-bot.vercel.app/
**Repo:** https://github.com/youcisla/Zero-Trust-Trader
**Sign in:** https://youcisla-trade-bot.vercel.app/login

> **Not financial advice. Real account read-only by default, Demo optional;
> paper trading places no real orders. You can lose money. No profit
> is promised — anywhere in this app, this README, or its docs. Nothing here
> places a Real order; live trading is disabled (`live_trading_enabled: false`
> in `/api/status`).**

## What it is

A decision-first dashboard that helps a non-technical person understand
markets, AI decisions, and their own eToro portfolio — in plain language,
with the evidence shown for every claim.

- **Universe browser** — a searchable catalogue of **877 symbols** at last
  count (2026-12-12: Forex 97, Crypto 167, Companies 444, ETFs 109,
  Indices 28, Commodities 24, Bonds/rates 8). The count can change slightly
  as dead tickers are removed; `/api/universe` `counts` is authoritative.
  Listing is not a promise of a live price, and the catalogue is broad, not
  literally every instrument in the world.
- **TradingView-style charts** — candlesticks with volume, EMA 50/200 and a
  crosshair OHLC readout, rendered with TradingView Lightweight Charts
  (see Third-party notices). OHLCV comes from `/api/history`.
- **`/login` portal** — a dedicated sign-in page (not a dashboard section).
  eToro OAuth + PKCE, registered read scopes only, userinfo identity, access token only in an
  encrypted httpOnly cookie. After connecting you land on `/portfolio?connected=1`
  with your balance, positions and trades — never on raw JSON; errors
  land on `/login?error=<code>`. Your **Real account is the default view,
  read-only**; Demo is an optional toggle. This app cannot place orders
  or create eToro accounts.
- **AI decisions** — DeepSeek and Jev (via OpenRouter) are **votes only**.
  Deterministic gates plus a Risk veto decide; both AIs fail closed
  (`not_run` = NO_TRADE) when their keys are missing.
- **News** — Google News + Yahoo Finance RSS, every item with source, link
  and time. Sentiment is a crude keyword count — noisy, not a fact. Zero
  headlines is a failed gate, not a pass.
- **Paper trades + risk** — practice only, size-capped, kill-switch aware.
  No real money moves and no order is sent to any broker.
- **Strategy library** — strategies scored 0–100 across evidence, costs,
  drawdown, overfitting risk, liquidity and more. Scores are not a promise
  of future profit.

## Why the edge is not the LLM

Wang et al. (arXiv 2611.19530): 0 of 91 LLM trading-agent runs had
significant 4-factor alpha; a median 78% of return was market/style
exposure. LLMs earn beta, not alpha. That is why the edge here must come
from deterministic rules + the Risk veto, with DeepSeek/Jev as votes only.

## Stack

- **Next.js 16.5.1** (App Router), **React 19.1.0**, **TypeScript** (strict)
- **Tailwind CSS v4**, **shadcn/ui** primitives owned in `src/components/ui/`
- **TradingView Lightweight Charts 5.4.0** (candlestick charts — not Recharts)
- **TanStack Query** (polling + caching), **Zustand** (client state),
  **Lucide** (icons), **jose** (JWKS / JWT)
- Route Handlers in `src/app/api/`; domain logic in `src/lib/`
  (`universe`, `yahoo`, `portfolio`, `etoro`, `ai`, `agents`, `strategies`,
  `fundamentals`, `news`, `crypto`, `callback`, `state`)
- Hosted on **Vercel** (project `youcisla-trade-bot`, Root Directory `./`,
  Framework Preset **Next.js** — already set; do not change it back to Python)

The original Python research pipeline is preserved for audit/replay; it is
not the live app. Do not add new features to it.

## API routes

| Route | What it does |
|---|---|
| `GET /` | Overview: decision strip, universe orb (catalogue coverage), portfolio summary + chart |
| `GET /markets` | Universe browser (877 symbols) + momentum + strategy library |
| `GET /decide/[symbol]` | Decide: chart + AI verdict + paper ticket + symbol news (explicit Ask-AI only) |
| `GET /portfolio` | eToro balance/positions/trades (OAuth success lands here: `/portfolio?connected=1`) |
| `GET /evidence` | Measurement-ledger evidence (honest n / empty state until outcomes resolve) |
| `GET /risk` | Risk limits, kill-switch, activity, setup checklist |
| `GET /login` | Dedicated eToro sign-in portal (Real read-only by default, Demo optional; OAuth errors land here: `/login?error=<code>`) |
| `GET /api/universe?q=&category=&page=` | Searchable 877-symbol catalogue + counts; `withPrices=1` adds Yahoo prices for the page |
| `GET /api/scan` | Cross-asset momentum scan (batched sample, honestly reported as scanned N of M), paper-only |
| `GET /api/status` | Mode, configured flags, risk limits (never secret values) |
| `GET /api/etoro/health` | eToro setup health: configured flags, scopes/endpoints used, no secrets |
| `GET /api/connect?action=…` | eToro OAuth: status / start / callback / portfolio / disconnect |
| `GET /api/decision?ticker=…` | Gated AI decision, fail-closed, with agent trace |
| `GET /api/history?ticker=&timeframe=` | OHLCV candles + closes for the chart; invalid ticker → 400 |
| `GET /api/news?q=…` | News with source + link + time, crude sentiment |
| `GET /api/strategies` · `GET/POST /api/strategy` | Strategy library + ranking, choose a strategy |
| `GET /api/agents` | Agent-per-action list + orchestrator rules |
| `GET/POST /api/paper-trades` | Paper trades only, size-capped, kill-switch aware |
| `GET/POST /api/risk` | Risk limits + kill-switch |
| `GET /api/activity` | Activity log |
| `GET /api/ledger` · `GET /api/ledger/evidence` | Ledger store health + evidence summary (public, no raw rows) |
| `GET /api/ledger/export?format=json\|csv` | Raw ledger export (session or `CRON_SECRET` required) |
| `POST /api/ledger/mark-outcomes` | Bounded outcome-marking run (session or `CRON_SECRET` required) |

## Develop, test, smoke

```bash
npm install
npm run dev          # http://localhost:3000
npm test             # node:test unit tests + OAuth callback test (Node >= 22)
npm run typecheck    # tsc --noEmit
npm run lint
npm run build        # must pass before any PR
npm run smoke        # read-only checks vs live (no AI spend)
npm run smoke -- http://localhost:3000   # …or vs a local/preview URL
```

Unit tests live in `scripts/*.test.ts` and use only `node:test` +
`node:assert` (zero new dependencies). They import the real pure functions
from `src/lib/` (universe search/counts, portfolio summary, momentum,
AI verdict parser, callback, crypto); `scripts/test-hooks.mjs` teaches Node the bundler-style
imports the app code uses. `scripts/smoke.mjs` checks `/`, `/login`,
`/api/status` (paper-only), `/api/universe`, a bad-ticker `/api/history`
(400) and `/api/etoro/health` — it never calls the AI, scan or news routes.

Env vars are server-side only (never `NEXT_PUBLIC_` for a secret); see
`.env.example`: `ETORO_CLIENT_ID`, `ETORO_CLIENT_SECRET`, `ETORO_REDIRECT_URI`,
`APP_SECRET` (32+ random chars), `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`,
`CRON_SECRET` for the
scheduled scan/marking and ledger export, `OWNER_ETORO_SUB` to restrict
mutations to the owner account, `AI_DAILY_CALL_CAP` (per-instance AI spend
brake), and `ALLOW_EPHEMERAL_PAPER_RESEARCH=1` only if paper BUY research
must run before durable storage exists (default: BUY blocked while risk
state is non-durable), and optional durable-ledger
storage: provision **Upstash Redis** via Vercel project
`youcisla-trade-bot` → Storage/Marketplace → connect to the project,
then redeploy. Vercel injects `KV_REST_API_URL` / `KV_REST_API_TOKEN`
(or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`); the app
accepts either complete pair with no manual renaming, and
`GET /api/ledger` then reports `store.mode: "durable"`. Unset =
ephemeral, honestly labelled. Full steps, including `CRON_SECRET`:
[docs/measurement-ledger.md](docs/measurement-ledger.md). Set env vars
in Vercel → Settings → Environment Variables; never commit values.

## Legacy research tools

The original Python research pipeline is kept for audit and replay. Its
utilities under `tools/` are: `tools/anchor_ledger.py`, `tools/batch_backtest.py`,
`tools/bootstrap_ci.py`, `tools/broker_math.py`, `tools/build_public.py`,
`tools/check_all.py`, `tools/check_docs.py`, `tools/check_public.py`,
`tools/check_rust_coverage.py`, `tools/cost_stress.py`, `tools/deadman.py`,
`tools/desk_scorecard.py`, `tools/edge_decay.py`, `tools/exit_policy_ab.py`,
`tools/export_desk_history.py`, `tools/forward_check.py`, `tools/forward_power.py`,
`tools/leakage_audit.py`, `tools/quality_score.py`, `tools/reconcile_trials.py`,
`tools/record_candidate_metrics.py`, `tools/ruin_20x.py`, `tools/run_tests.py`,
`tools/stability.py`, `tools/validation_crosscheck.py`, `tools/vol_dispersion.py`,
`tools/walkforward.py`.

### Historical research snapshot

On 2026-12-04 the legacy terminal recorded 1,713 quoted → 375 tradable at 10:41 UTC → 152 liquid.
This historical sample is separate from the web catalogue. Source: repository revision before c4da43a.
The original Bonferroni thresholds remain reproducible via the research tests.

| Hypotheses | Critical z |
| ---: | ---: |
| 150 | 3.59 |
| 525 | 3.90 |
| 1,791 | 4.19 |
| 5,388 | 4.43 |
| 9,081 | 4.54 |
| 13,968 | 4.63 |
| 97,776 | 5.02 |

## Delivery

See AGENTS.md for design and release checks. Run npm run ship on a committed feature branch to verify, open a PR, wait for checks and fast-forward local main after merging.

## Third-party notices

Historical design work used [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0)
and [humanizer](https://github.com/blader/humanizer) by Siqi Chen (MIT). Their skill files have been removed.

- **TradingView Lightweight Charts** — Copyright TradingView, Inc., licensed
  under the **Apache License 2.0**. The chart attribution logo stays enabled.
  TradingView is a trademark of TradingView, Inc.; this project is not
  affiliated with or endorsed by TradingView.
- Market data comes from **Yahoo Finance** chart/RSS endpoints and company
  filings from **SEC EDGAR**; portfolio data comes from the **eToro** public
  API for the signed-in user's own account; AI votes come from **DeepSeek**
  and **Jev via OpenRouter**. None of Yahoo, the SEC, eToro, DeepSeek or
  OpenRouter endorses this project. Data may be delayed, incomplete or
  wrong — verify before acting, and respect each provider's terms.
- eToro is a trademark of its owner. This app is an independent client; it
  cannot place orders, create accounts or move money.

## ZTT 2.0

Mission, frozen scorecard, gates G0–G6, findings register, invariants,
threat model, experiments, ADRs and runbooks: [docs/ztt-2.0/](docs/ztt-2.0/README.md).
Privacy/terms/mentions légales pages are drafts pending legal review.
Legal labelling (AI Act Article 50, MiCA/AMF non-authorisation, approved
and prohibited label copy): [docs/ztt-2.0/legal-labelling.md](docs/ztt-2.0/legal-labelling.md).
This app holds no MiCA/PSCA authorisation and is not AMF approved or
supervised; no AI Act compliance is claimed.

## Swarm audit (2026-12-12)

A 12-role review swarm audited this app (research, code review, tests,
security, design, UI, UX, orchestration, audit, data/universe, eToro,
performance/Vercel) and agreed a Round-2 fix list. Summary:
`docs/swarm-2026-12-12.md`. eToro specifics: `docs/etoro-integration.md`.

## Durable risk controls

Apply `db/001_practice.sql`, `db/002_supabase_practice.sql` and `db/003_supabase_risk.sql` once, in order, as the Supabase database owner. Verify the numeric limits before migration. For the restricted server role, apply `db/004_supabase_risk_role.sql` after provisioning `ztt_practice_app`. Risk and practice share `ZTT_PRACTICE_DATABASE_URL` and verified TLS. Production requires PostgreSQL for risk, independent of the decision ledger. The migration starts stopped. A missing row or unavailable database blocks trading. Never reseed a missing row to clear a stop. Recover the verified row from a backup.

Check `GET /api/risk` for durability, revision and limits. Only the configured eToro owner may change them. Safety sends the revision on release. Other API clients must include the current `X-Risk-Revision` on all changes except an emergency stop. A stale release requires a fresh read and confirmation.

Safety's owner-only provider check uses metrics from 21 completed daily bars for a listed USD instrument (default SPY). It consumes up to two provider calls and never issues a decision or records votes. Invalid or stale input blocks the check before spending.
