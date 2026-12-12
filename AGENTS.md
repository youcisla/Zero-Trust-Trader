# AGENTS.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

---


# AGENTS.md — Zero-Trust Trader (shared contract for Claude Code, Codex, Copilot, Cursor)

If `CLAUDE.md` exists it starts with `@AGENTS.md` — this file is the single
shared contract. Claude-only rules live below the import in `CLAUDE.md`.

## Project (Next.js app, live)

Next.js 15.5.29 App Router, React 19, TypeScript (strict), Tailwind CSS v4,
shadcn/ui (Radix), **TradingView Lightweight Charts** (not Recharts),
TanStack Query, Zustand. Live: https://youcisla-trade-bot.vercel.app/
Vercel project `youcisla-trade-bot`, Root Directory `./`, Framework Preset
**Next.js (already set — do not change it back to Python)**, Node ≥20 for
the app, Node ≥22 for `npm test` (type stripping).

Reality check (2026-12-12, PRs #15/#17/#18 merged): searchable universe of
**877 symbols** at last count (count may change slightly as dead tickers are
removed; `/api/universe` `counts` is authoritative), dedicated **`/login`**
sign-in portal, pages `/` `/markets` `/decide/[symbol]` `/portfolio`
`/evidence` `/risk`, eToro OAuth redirecting to `/portfolio?connected=1`
(errors `/login?error=<code>`), OHLCV charts via
`/api/history`, `/api/universe` and `/api/etoro/health` routes. Demo/paper
only, `live_trading_enabled: false`.

The original Python research pipeline is preserved for audit/replay; it is
not the live app. Do not add new features to it, and do not treat legacy
pipeline env vars (MT5, Trade Republic PIN, live-trading flags) as app
configuration — they are not read by `src/` (see `.env.example`).

## Commands

```bash
npm install
npm run dev          # http://localhost:3000
npm test             # node:test unit tests + OAuth callback test (Node >= 22)
npm run typecheck    # tsc --noEmit
npm run lint
npm run build        # must pass before any PR
npm run smoke        # read-only live checks, no AI spend (or: -- <base-url>)
```

Tests live in `scripts/*.test.ts` (`node:test` + `node:assert`, zero new
dependencies) and import pure functions from `src/lib/` only.
`scripts/test-hooks.mjs` resolves bundler-style imports for Node; it is
test-only and must never be imported by app code.

## Hard rules

- Demo / paper only. Never remove "Demo / Paper only" labels. Never claim
  profit or guaranteed wins. Keep "Not financial advice. You can lose
  money." visible.
- No live trading: no live broker order endpoint, no auto live orders, no
  unattended Real trading. Real eToro access is read-only; live orders are
  manual tickets only.
- No secrets in the repo. Env vars only, server-side only (never
  `NEXT_PUBLIC_` for a secret). Never commit `.env`, keys, tokens, or CSV
  exports. Never ask the owner to paste a secret in chat.
- Fail closed: missing AI keys = `not_run` = NO_TRADE. Unknown fundamentals
  for a company = fail. Zero headlines = fail. Never invent data — fields a
  provider does not return stay null and render as "—".
- LLMs are votes only (Wang et al.: 0/91 LLM trading runs had significant
  alpha). The edge must come from deterministic rules + the Risk veto; the
  Risk veto must actually block a BUY verdict, kill-switch included.
- No re-tuning on the same data. Self-evolution = champion-challenger, new
  pre-registered out-of-sample trial (≥50 signals).
- Binary files: the GitHub push tool rejects binaries — inline SVG/CSS only.
- Third-party attribution stays: Lightweight Charts is Apache-2.0
  (attribution logo on); Yahoo/SEC/eToro/DeepSeek/OpenRouter are not
  endorsements. See README "Third-party notices".

## Branch / PR workflow

- Branch from **`main`** only, as `fix/<topic>` or `feat/<topic>`, and open
  a PR. The `dev` branch is **stale** (pre-PR #17/#18): do not branch from
  it, do not push to it, and reset it to `main` before any reuse.
- Before requesting merge: `npm test`, `npm run typecheck`, `npm run lint`,
  `npm run build` pass locally and the Vercel Preview is Ready.
- Never merge to `main` anything touching live trading, real money, or
  broker keys without a separate explicit owner yes each time. Never merge
  with red CI or a conflict that cannot be resolved cleanly.
- Note: legacy Python CI jobs have been red on Next.js-only PRs and there is
  no Next.js CI job yet (GitHub `workflows` permission). A Next CI workflow
  is a proposal until that permission exists — Vercel Preview + the local
  commands above are the gate meanwhile. See `docs/swarm-2026-12-12.md`.

## Where things live

- `src/app/` — App Router pages (`/` Overview, `/markets`,
  `/decide/[symbol]`, `/portfolio` (OAuth success landing
  `/portfolio?connected=1`), `/evidence`, `/risk`, and `/login` portal
  outside the app shell (OAuth errors land `/login?error=<code>`)) +
  Route Handlers (`src/app/api/*`, incl. `/api/ledger/*`)
- `src/components/` — dashboard panels + shadcn-style `ui/` primitives
- `src/lib/` — universe, yahoo, portfolio, etoro, ai, agents, strategies,
  fundamentals, news, crypto, callback, state (all TypeScript)
- `scripts/` — unit tests, OAuth callback test, smoke checks
- `docs/etoro-integration.md` — eToro OAuth, scopes, endpoints, errors
- `docs/swarm-2026-12-12.md` — 12-role audit consensus + Round-2 decisions
