# Zero-Trust Trader — v6 (Next.js rewrite)

![Zero-Trust Trader](https://youcisla-trade-bot.vercel.app/)

**Live:** https://youcisla-trade-bot.vercel.app/
**Repo:** https://github.com/youcisla/Zero-Trust-Trader

> **Not financial advice. Demo / paper only. You can lose money. No profit is promised — anywhere in this app, this README, or its docs. "Prod-ready" here means code quality, tests, and honest labels — not a money-making guarantee.**

## What it is

A decision-first, interactive dashboard that helps a non-technical person understand markets, AI decisions, and their own eToro Demo portfolio — in plain language, with the evidence shown for every claim.

- **Decision strip** — what changed, why, what needs attention, what you can safely do next. Proactive: the dashboard surfaces this on load and refreshes it (scan/news every 60s, status every 30s, live SSE feed).
- **Hero portfolio + chart** — performance chart with 1D/1W/1M/1Y/ALL, tabular numerals, green/red only with ↑/↓ + text.
- **Strategy library** — 9 strategies, each scored 0–100 on 12 dimensions (evidence, costs, drawdown, overfitting risk, liquidity, and more). You choose; the default is the highest-ranked (200-day trend filter). Past scores are not a promise of future profit.
- **AI decisions** — DeepSeek (main, Free) as scout / skeptic / chief / jury, and Jev (Premium, via OpenRouter) as a calibrated probability vote. Five gates, all must pass for a BUY suggestion. Both fail closed if their keys are missing.
- **Real-time news** — Google News + Yahoo Finance RSS, every item with source, link and time. Sentiment is a crude keyword count — noisy, not a fact.
- **Paper trades** — practice only, size-capped (€50), kill-switch aware. No real money moves, no order is sent to any broker.
- **Risk + kill-switch** — daily loss limit, max position, and a kill-switch that disables paper trading too. Risk has the final veto.
- **eToro connect** — OAuth SSO + PKCE, JWKS-validated ID token, access token only in an encrypted httpOnly cookie. Demo (default) or Real, read-only either way. Real is manual-ticket-only. This app cannot place orders or create eToro accounts.

## Stack (verified 2026-12-11)

- **Next.js 15.5.29** (App Router), **React 19.1.0**, **TypeScript** (strict)
- **Tailwind CSS v4** (CSS-native tokens, no tailwind.config), **shadcn/ui** (Radix primitives, CSS-variable tokens, components owned in `src/components/ui/`)
- **Recharts** (charts), **TanStack Query** (polling + caching), **Zustand** (client state), **Lucide** (icons), **jose** (JWKS / JWT)
- Route Handlers in `src/app/api/` — the Python logic was re-implemented in TypeScript from the v4 docs as spec (`docs/`). The old Python app is preserved in `research-pipeline/` and on `main` until this rewrite is proven on a Vercel Preview.

Note on versions: Next.js 16.4 also exists (latest 16.5.1 at check time), but this rewrite pins **Next.js 15.5.29** — the instructed stable target, with the App Router stable for two years and no 16-only breaking changes (middleware rename, cache-component defaults) to absorb during a rewrite.

## Why the edge is not the LLM

Wang et al. arXiv 2611.19530 (14 Nov 2026): 0 of 91 LLM trading-agent runs had significant 4-factor alpha; median 78% of return was market/style exposure. LLMs earn beta, not alpha. That is why the edge here must come from deterministic rules + the Risk veto, with DeepSeek/Jev as votes only — never from the LLM. See `docs/research.md`.

## Architecture

```
src/app/            App Router pages + Route Handlers (src/app/api/*)
src/components/     shadcn-style UI + one component per dashboard concern
src/lib/            strategies, agents, risk, etoro, deepseek/jev, news, scan — all TypeScript
  strategies.ts     9 strategies, 0–100 scores, failure modes, Wang et al. findings
  agents.ts         agent-per-action: news, fundamentals, scout, skeptic, chief, risk, jury…
  ai.ts             DeepSeek + Jev prompts (evidence-only, citation guard, costs + French tax)
  yahoo.ts          Yahoo chart API: closes, momentum (12m−1m), 200-day trend, history
  news.ts           Google News + Yahoo RSS, dedupe, crude keyword sentiment
  fundamentals.ts   SEC EDGAR companyfacts + manual EU rows (AI.PA, TTE.PA)
  etoro.ts          OIDC discovery, JWKS validation (jose), token exchange, portfolio
  crypto.ts         Fernet-compatible encrypt/decrypt (cookies from the Python app still work)
  state.ts          In-memory risk / paper trades / activity (serverless: not durable)
```

Self-evolution = champion-challenger with a NEW pre-registered out-of-sample paper trial (≥50 signals, frozen rules, costs included). Re-tuning on the same data is forbidden. See `docs/architecture.md`.

## API routes (same public shapes as the FastAPI v4 app)

| Route | What it does |
|---|---|
| `GET /api/scan` | Cross-asset momentum scan (22 markets), paper-only |
| `GET /api/status` | Mode, configured flags, risk limits (never secret values) |
| `GET /api/strategies` · `GET/POST /api/strategy` | Strategy library + ranking, choose a strategy |
| `GET /api/agents` | Agent-per-action list + orchestrator rules |
| `GET /api/news?q=…` | News with source + link + time, crude sentiment |
| `GET /api/decision?ticker=…` | Five-gate AI decision, fail-closed, with agent trace |
| `GET /api/history?ticker=…` | 1y daily closes for the chart |
| `GET/POST /api/paper-trades` | Paper trades only, size-capped, kill-switch aware |
| `GET/POST /api/risk` | Risk limits + kill-switch |
| `GET /api/activity` | Audit log |
| `GET /api/connect?action=…` | eToro OAuth: status / start / callback / portfolio / disconnect |
| `GET /api/stream` | SSE live feed (snapshot + heartbeat; ~50s per connection on Vercel Hobby, client reconnects; polling is the fallback) |

Real-time note: Vercel serverless cannot host a persistent WebSocket. The app uses TanStack Query polling (60s scan/news, 30s status) + SSE with reconnect. A persistent WebSocket would need a separate host — documented, not pretended.

## Setup

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # must pass before any PR
npm run lint
```

Env vars (server-side only — never `NEXT_PUBLIC_` for a secret; see `.env.example`):
`ETORO_CLIENT_ID`, `ETORO_CLIENT_SECRET`, `ETORO_REDIRECT_URI=https://youcisla-trade-bot.vercel.app/api/connect?action=callback`, `APP_SECRET` (32+ random chars), `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`. Optional: `ETORO_API_KEY`, `ETORO_USER_KEY`.

## Vercel — required before this goes to production

The Vercel project is still set to **Framework Python** (Root Directory `./`). A Next.js app will **not** build under the Python preset. Before merging to `main`:

1. Vercel → `youcisla-trade-bot` → Settings → Build and Deployment → **Framework Preset: Next.js**
2. Root Directory stays `./`, Node 20+ (the project pins Node ≥20; Vercel's default Node 22/24 works)
3. Env vars above are already present for Production — verify, then redeploy

Do not merge the rewrite PR until that framework change is planned/confirmed, or production will fail. The FastAPI app stays on `main` until the Next.js Preview is proven.

## Original research pipeline (preserved)

The original zero-trust research system lives in `research-pipeline/` (manifest + planned `git mv` procedure) and at its root locations on `main`. It is kept for audit/replay; it is not the live app.

## Do's and don'ts

See `docs/dos-and-donts.md` — trading, UI/UX, GitHub Actions, agents/Claude, eToro scopes, and live money.
