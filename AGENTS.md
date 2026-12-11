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

`CLAUDE.md` starts with `@AGENTS.md` — this file is the single shared contract. Claude-only rules live below the import in `CLAUDE.md`.

## Project (v6 — Next.js rewrite)

Next.js 15.5.29 App Router, React 19, TypeScript (strict), Tailwind CSS v4, shadcn/ui (Radix), Recharts, TanStack Query, Zustand. Vercel project `youcisla-trade-bot`, root directory `./`, Node ≥20 (`.nvmrc` 26.12.1).

**The FastAPI app (`main.py`, `bot/`) is the old app.** It stays on `main` / in `research-pipeline/` until the Next.js rewrite is proven on a Vercel Preview. Do not add new features to it. Do not delete it until the rewrite is proven.

## Commands

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # must pass before any PR
npm run lint
npx tsc --noEmit
# API smoke test (dev server running): / /api/status /api/strategies /api/scan /api/news
```

## Hard rules (enforced by hooks + CI + branch protection, not just this file)

- Demo / paper only. Never remove "Demo / Paper only" labels. Never claim profit or guaranteed wins. Keep "Not financial advice. You can lose money." visible.
- No live trading: no live broker order endpoint, no auto live orders, no unattended Real trading. Live = manual ticket only.
- No secrets in the repo. Env vars only, server-side only (never `NEXT_PUBLIC_` for a secret). Never commit `.env`, keys, tokens, or CSV exports.
- Fail closed: missing AI keys = `not_run` = NO_TRADE. Unknown fundamentals = fail. Never invent data.
- No re-tuning on the same data. Self-evolution = champion-challenger, new pre-registered out-of-sample trial (≥50 signals). See `docs/architecture.md`.
- Push to `dev` only. Never merge to `main` yourself; open a PR for human review.
- Binary files: the GitHub push tool rejects binaries — inline SVG/CSS only.


## Root-move note (v5)

- The v4 app lives at repo root now. The original research pipeline is preserved at its root locations; see `research-pipeline/README.md` for the manifest and the planned `git mv`.
- `v2-cloud/` is a pointer README only — do not add new code there.
- Research findings are wired into code, not just docs: Wang et al. 0/91 alpha in `bot/strategies.py` (`RESEARCH_FINDINGS`) and `/api/strategies`; momentum crashes, factor decay, PEAD trap and news-IR decay in the strategy failure modes.

## Next.js rewrite note (v6)

- Vercel: Framework Preset must be **Next.js** (not Python) before the rewrite merges to `main`, or production will fail to build.
- Research findings are wired into code, not just docs: Wang et al. 0/91 alpha in `src/lib/research.ts` and `src/lib/strategies.ts` (`RESEARCH_FINDINGS`) and `/api/strategies`; momentum crashes, factor decay, PEAD trap and news-IR decay in the strategy failure modes. Numerical computation is done by TypeScript tools in `src/lib/`, never by the LLM.
