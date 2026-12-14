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

Next.js 16.5.1 App Router, React 19, TypeScript (strict), Tailwind CSS v4,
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
`/api/history`, `/api/universe` and `/api/etoro/health` routes. The
**Real account is the default view on connection, read-only; Demo is an
optional toggle.** Trading in this app is paper only,
`live_trading_enabled: false`.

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

- Account labels must match reality: "Real account · read-only" is the
  default on connection, "Demo account · optional" only when Demo is
  chosen, and "Paper trading · no real orders" for bot suggestions.
  Never hide or soften those labels, never claim profit or guaranteed
  wins, and keep "Not financial advice. You can lose money." visible.
  Switching account must never silently reset or mislabel the view, and
  a failed Real read must never be silently replaced with Demo data.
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

## UI work — unslop, always

Every UI, design or copy change runs the **unslop** method before it
ships (owner instruction, 2026-12-13): audit the screen for slop
(gradients, glows, emoji labels, shouty copy, uneven spacing, rainbow
data colours, motion that encodes nothing, AI clichés, overclaims),
set a direction from the product (serious, evidence-first trading
terminal, plain language), then fix pass by pass: spacing, colour,
icons, copy, type, layout, details, visuals, motion. If a screen is
already good, make small refinements instead of redesigning it.
The skill is vendored in this repo at `.agents/skills/unslop/` and
`.claude/skills/unslop/` (markdown payload only; upstream
`scripts/*.mjs` and binary example images are excluded — see
`NOTICE.md` in either copy). Use the vendored skill for UI work;
never execute upstream scripts without a fresh owner approval after
review. Full rule, update route and audit record: `docs/unslop.md`.
unslop is by Damir Sokolovsky (@heydamir), CC BY 4.0,
https://github.com/heydamir/unslop — keep the credit.

## UI copy — humanizer, always

Every UI update runs the **humanizer** pass over the copy it
touches, and new user-facing text is checked before it ships
(owner instruction, 2026-12-14): rewrite AI-sounding English so it
reads like a person wrote it, without changing what it says. Check
the 26 patterns (not-X-but-Y, one-line closers, staged openers,
forced triads, dashes as the universal connector, inflated claims,
sales language, stock AI words, bold labels, filler), then read the
result back and compare it with the original. Facts, numbers,
names, scope names, legal conditions and the strength of a
conclusion are preserved. Account labels ("Real account ·
read-only", "Demo account · optional", "Paper trading · no real
orders") and "Not financial advice. You can lose money." stay exact
and visible. The skill is vendored at `.agents/skills/humanizer/`
and `.claude/skills/humanizer/` (markdown + MIT licence only;
pinned commit in `NOTICE.md`). Humanizer is by Siqi Chen
(@blader), MIT, https://github.com/blader/humanizer — keep the
credit. Rule, coverage record and update route:
`docs/humanizer.md`. unslop governs the visuals, humanizer the
words; neither overrides the hard safety rules above.

## UI/UX — standing rule set, always

Every UI/UX change applies the full standing set (owner
instruction, 2026-12-14), subordinate to the hard safety rules,
gates G0–G6, unslop and humanizer; where sources disagree, the
stricter rule wins, and polish, accessibility, animation
discipline, heuristics and anti-cliché removal are protected in
that order: frontend-design (anthropics/skills),
design-taste-frontend + redesign-existing-projects
(Leonxlnx/taste-skill), emil-design-eng + improve-animations
(emilkowalski/skills), impeccable (pbakaus/impeccable),
ui-ux-pro-max (nextlevelbuilder), web-design-guidelines
(vercel-labs/agent-skills), accessibility WCAG 2.2
(addyosmani/web-quality-skills), better-interface
(jakubkrehel/skills), ux-heuristics Nielsen 10 (wondelai/skills),
audit-ai-design-slop (MengTo/Skills via ui-skills.com),
apple-design (dickwu), ux-discovery-interviewer (JacobLinCool),
figma-ai-bridge principles (renfei-design; the executable bridge
is never installed without fresh owner approval after review),
ibelick/ui-skills + ibelick/skills (baseline-ui, improve-ui,
fixing-accessibility, fixing-metadata, fixing-motion-performance;
registry/CLI/MCP never installed),
plus discovery through ui-skills.com, claudeskills.info UI/UX,
aiuxplayground and tommyjepsen/awesome-ux-skills. No blind
executable installs, ever. Provenance, pinned commits, licences,
conflict resolutions and the applied record: `docs/ui-ux-rules.md`.
The working summary is vendored at
`.agents/skills/ui-ux-standing-rules/` and
`.claude/skills/ui-ux-standing-rules/` (original summary; sources
with no licence found are summarised in our own words only).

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

## ZTT 2.0 (canonical — every agent, every session)

Mission, scorecard, gates, findings and runbooks live in
`docs/ztt-2.0/` (`README.md` is the entry point;
`findings-register.md` holds all 176 audit findings with statuses).
Read them before ZTT 2.0 work; keep them current in the same PR as
the code they describe. Do not repeat verified work — resume from
the execution state in `docs/ztt-2.0/README.md`.

**Universal Frontier Model Policy (owner instruction, 2026-12-13):**
use the latest most capable Muse model available for every AI task
(preference Muse Wonder Full; Muse Wonder only with explicit
owner approval), highest reasoning, no downgrade for simplicity or
cost, no silent fallback. **Record the effective model per task**
in the PR/report, and re-verify it each new session. Verified
2026-12-13: this runtime exposes no model setting and the account
is free-plan **Muse Spark (`meta/muse-spark`)** — Wonder/Wonder
Full compliance is **UNVERIFIED / NON-COMPLIANT** here and must
never be claimed; the owner approved continuing with the latest top
model available to the account rather than pausing. Never route
work to a deliberately cheaper/weaker model; control cost by
eliminating duplicate work. Spending, deployment and security
boundaries are unchanged by this policy.

**Release gates G0–G6** (definitions in `docs/ztt-2.0/README.md`):
G0 evidence/inventory/register, G1 engineering (tests + Preview
Ready), G2 quant validity, G3 replay, G4 shadow/paper observation
(`BLOCKED_PENDING_OBSERVATION` — real elapsed time, cannot be
passed by code), G5 independent review (reviewer ≠ implementer),
G6 owner authorization. Production-affecting work flows in order:
implementation → independent review → tests → PR → isolated Preview
→ Preview verification → **explicit owner approval (G6)** → merge/
deploy → live verification. **Never merge or deploy a
production-affecting ZTT 2.0 change without that G6 approval** —
stop at ready-for-owner-approval. No live trading, real orders,
leverage, fund transfers, credential revocation, history rewrites,
destructive tests or purchases without explicit owner approval;
Real stays read-only, Demo/paper isolated; if no strategy shows a
credible edge after costs, say so and keep research mode. Scores
are 0–100 per domain, target ≥95, no points for unavailable
evidence, engineering scored separately from strategy validity.

## Coding work — XQC-SWARM, always

Every coding task runs the **XQC-SWARM** method (owner instruction,
2026-12-14): split the work into parallel slices, each owned by a
distinct agent with distinct files (no two agents editing the same
file at once), and a coordinator who integrates the slices,
resolves conflicts, and owns final verification. Independent
review stays separate from implementation (G5). A bare "swarm"
instruction with no new task means: continue the last unfinished
task this way — resume from recorded state, do not restart or
re-ask what was already decided.

Standard of finish: **cook / giga-cook** — complete, integrated,
verified work, not half-done slices left for the owner to assemble.
The opposite failure is **overcooked**: scope, abstraction, or
ceremony beyond what the task earns. When work turns overcooked,
cancel or simplify that slice rather than pushing it through;
simplicity rules above still apply.

**Astra'd — never silently substitute.** If a step calls for Astra
and Astra is unavailable, say so plainly and stop or hand off;
never quietly swap in another model and present the result as
Astra's. In this runtime Astra is unavailable and the effective
model is Muse Spark, which the owner has approved continuing
with (see the Frontier Model Policy above). Only if the owner
explicitly requires Astra for a task: leave a short handoff
(state, files, next step) and stop that task instead of
substituting. The same honesty applies to any model switch:
record the effective model per task, and when the model changes
mid-task, leave a short handoff — what is done, what is verified,
what remains — so the next model resumes without repeating work.

**Proof updates:** report evidence, not claims — diff summary,
tests/typecheck/lint/build results, Preview/live verification,
and what is still unverified — as slices land and at handoff.

This rule is **subordinate** to the ZTT 2.0 gates G0–G6, the hard
safety rules above, the Universal Frontier Model Policy, and
unslop for UI work: XQC-SWARM decides how coding work is split
and finished, never whether a gate, safety rule, model rule, or
UI rule applies. In particular it never authorises merging or
deploying without G6 owner approval.

An original summary of the method is vendored at
`.agents/skills/xqc-swarm/` and `.claude/skills/xqc-swarm/`.
Upstream: XQC-SWARM by malonehedges,
https://github.com/malonehedges/XQC-SWARM/blob/main/SKILL.md —
no licence was found in the upstream repo (checked
`LICENSE`/`LICENSE.md`/`COPYING`, 2026-12-14), so the vendored
copy is an original summary with attribution and link only;
never copy upstream text verbatim into this repo.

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
- `docs/humanizer.md` — humanizer copy rule, vendoring, coverage record
- `docs/ui-ux-rules.md` — standing UI/UX rule set, provenance, conflicts
- `docs/swarm-2026-12-12.md` — 12-role audit consensus + Round-2 decisions
