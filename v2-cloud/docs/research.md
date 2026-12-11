# Research — v4 findings (2026-12-11)

**All sources below were found by web search / text fetch on 2026-12-11. URLs are copied verbatim from search results — none invented. Where a page was only seen in a search snippet, that is noted. Direct social-media posts (Twitter/X, Reddit, LinkedIn) were searched for; the findings below are what the searches returned, and hype/anecdote is labelled as such.**

## 1. Multi-agent trading bots — what the good ones do

### TradingAgents (Tauric Research, arXiv 2412.20138)
- Sources: https://theagenttimes.com/agents/article/tradingagents-repository-simulates-full-ai-trading-firm-with-f1803040 ; https://www.diego-rodriguez.work/blog/tradingagents-multi-agent-llm-trading-2026-guide
- Architecture: a trading firm in code — 4 analysts in parallel (fundamental, sentiment, news, technical), then a bull-vs-bear debate (researchers + research manager), then a trader, then a risk team, then a portfolio manager. Built on LangGraph. v0.7.0 (Oct 2026) emits a five-tier rating.
- Evidence: the paper's backtest claims up to 30.5% annualised returns with better Sharpe / drawdown than baselines. **Self-reported, not independently audited.** The project itself says it is research-oriented, non-deterministic, and "not intended as financial, investment, or trading advice". GitHub trending Oct 2026: 115,476 stars, 22,204 forks (per the guide).
- What we copied: analysts in parallel, structured debate, risk as a separate team with a veto, portfolio manager sign-off. What we did NOT copy: letting the executor place live trades, or presenting a backtest as proof.

### Agentic swarms (2026)
- Source: https://staging.befreed.ai/podcast/agentic-swarms-multi-agent-trading-teams
- The lone bot is the failure mode: one monolithic model trying to be chart reader + news analyst + risk manager hallucinates under data load. The fix is 4–5 specialists (technical, sentiment, news, fundamentals, risk) with a manager-led or voting oversight, each testable independently. Risk is a separate entity that can override execution, reduce size, or halt trading entirely.
- What we copied: exactly that — see `docs/architecture.md` (11 agents, Risk veto, one veto = NO_TRADE).

### OpenCrow (self-hosted multi-agent platform)
- Source: https://www.skillget.dev/listings/gokhantos-opencrow?lang=en
- Pattern: thin core orchestrator spawning isolated processes per agent/scraper, crash recovery, cron scheduling, vector memory, real-time market streaming. 31 built-in sub-agents.
- What we copied: the orchestrator + isolated agents + cron + audit log pattern, at our scale (one FastAPI app, in-memory log, daily cron). What we did NOT copy: running agents on Telegram/WhatsApp, or auto-trading.

### The honest verdict on "bots that work on their own"
- No verifiable, reproducible, autonomous/LLM bot with audited live returns was found in this pass — same as the deep research on 2026-12-11 (see `PROFESSIONAL_PLAN.md`). The bots that trend on Twitter/X are research frameworks, paper tests, or anecdotes. Treat every "I made $X with AI agents" post as anecdote until it shows a ledger, costs, and an out-of-sample trial.
- Meme-coin sniping replays (VaultX, DEV): see `docs/strategies.md` — every replay lost money.

## 2. Claude Code — best repo setup (docs checked 2026-12-11)

- Claude Code docs directory (task-provided entry point): https://code.claude.com/docs/en/claude-directory
- Setup guide: https://dev.to/preecha/how-to-configure-claude-code-a-beginners-guide-1obh (published 2026-12-06)
- Showcase repo: https://github.com/ChrisWiles/claude-code-showcase (also https://docsearch.algolia.com/mcp/docs/repo/chriswiles/claude-code-showcase and https://codeguilds.dev/packages/claude-code-showcase)

**The setup, applied in this repo:**
- `CLAUDE.md` at the project root = persistent project memory (stack, architecture, commands, style, safety rules). Precedence: `.claude/CLAUDE.md` > `./CLAUDE.md` > `~/.claude/CLAUDE.md`.
- `.claude/{agents,commands,hooks,skills}` — agents = specialised roles (`.claude/agents/<name>.md`), commands = slash commands (`.claude/commands/<name>.md`, e.g. `/scan`, `/decide`, `/review`), skills = domain knowledge (`.claude/skills/<name>/SKILL.md`), hooks = event automation in `.claude/settings.json` (`PreToolUse`, `PostToolUse`, `UserPromptSubmit`).
- `settings.json` hooks: auto-format, run tests when test files change, block edits on `main`. Document each hook in `.claude/settings.md` so humans understand it.
- GitHub Actions: `anthropics/claude-code-action@v1` (or `@beta`) for PR review — triggered on PR or `@claude` mention. Requires `ANTHROPIC_API_KEY` in repo Secrets. Scheduled workflows for docs sync, quality review, dependency audit.
- MCP: `.mcp.json` for external services (GitHub, Jira, etc.); LSP via plugins for real-time diagnostics.
- **Do:** start with `CLAUDE.md`, build skills incrementally, use hooks for quality gates, create agents for complex workflows, version-control the config.
- **Don't:** put secrets in `CLAUDE.md` or prompts, let an agent merge to `main` unchecked, or let hooks silently change code without a log.
- **Other agent setups:** GitHub Copilot (code review agent, PR summaries), Codex (CLI agent, similar `AGENTS.md` pattern) — same principle: one instruction file at the root, specialised agents, human review before merging anything touching money/keys/workflows. This repo's `CLAUDE.md` serves the same role for all of them.

**In this repo (v4):** `CLAUDE.md`, `.claude/commands/{scan,decide,review}.md`, `.claude/agents/{scout,skeptic,chief,jury,risk,news,fundamentals,portfolio,execution,monitor,evolution}.md`, `.github/workflows/v2-cloud-ci.yml` (tests on every PR touching `v2-cloud/`). The Claude Action PR-review workflow is NOT added — it needs an `ANTHROPIC_API_KEY` secret the user has not provided; adding the workflow file without the secret would fail on every PR.

## 3. GitHub Actions / workflows

- CI on every PR touching `v2-cloud/`: py_compile, strategy ranking, FastAPI TestClient checks (`/`, `/api/status`, `/api/strategies`, `/api/decision` fail-closed, bad strategy rejected). See `.github/workflows/v2-cloud-ci.yml`.
- Least-privilege `permissions: contents: read`. Pinned action versions (`actions/checkout@v4`, `actions/setup-python@v5`).
- Vercel deploy previews per PR — review the preview before merging.
- Don't merge with red CI, except the known pre-existing original-repo test failures (ubuntu/windows, documented in PRs). Don't put secrets in workflows or logs.

## 4. Dashboard UI/UX (2026)

Full findings in the v3 UI rebuild (see `DASHBOARD.md`) and the dedicated research pass on 2026-12-11. Key sources, all fetched 2026-12-11:
- https://foundey.com/blog/fintech-dashboard-design-2026 (2026-08-10)
- https://www.wandr.studio/blog/fintech-trading-dashboard-design
- https://agentlefs.com/context/rgourley/financial-ui-suite/skills/financial-ui-patterns/SKILL.md
- https://mylesndlovu.com/blog/ui-ux-principles-fintech
- https://lenkastudio.com/blog/how-to-build-shadcn-ui-design-system-production (shadcn/ui v3, Q1 2026; Tailwind v4, CSS-first, OKLCH tokens, `@theme inline`)
- https://v3.shadcn.com/docs/tailwind-v4
- https://www.bluenoseanalytics.com/blog/data-visualization-best-practices/ (2026-11-23)
- https://www.learnsignal.com/blog/data-visualization-principles-finance-professionals/
- https://clevercoins.org/financial-dashboard-creation-best-practices/
- Accessibility (WCAG 2.2 AA, EAA / EN 301 549 v4.1.1, 2026-08-24): https://accessio.ai/en/blog/wcag-842-mastering-accessible-dynamic-content-in-2026 , https://blog.a11yfix.dev/guide/saas/ , https://www.interactive-data-visualization.com/accessible-interactive-data-visualization/screen-reader-friendly-charts/aria-live-regions-for-real-time-data-streams/ , https://eaa-navigator.com/blog/accessible-data-visualization-charts-dashboards
- Meta / Open Graph: https://ccbd.dev/blog/open-graph-react-seo-fix-social-previews-and-add-og-meta-tags-2026-guide (Nov 2026), https://devzap.io/blog/og-twitter-cards-2026-checklist/
- Logo: https://frprotech.com/blog/logo-design-for-fintech-startups , https://www.unfoldmart.com/blogs/fintech-logo-design-in-2026

Rules applied in v4: decision-first strip, one hero number, 5–9 core elements, tabular numerals, mono tickers, `+` on positives, colour never alone, aria-live polite with 5s throttled summaries + Pause, contrast ≥4.5:1, semantic tokens, tick flash 300–500ms CSS-only, chart title = finding, one y-axis, bars start at zero, OG 1200×630 absolute HTTPS (not yet produced — see `index.html` comment), logo = one SVG mark, legible at 32px.

## 5. Trading strategies — evidence summary

See `docs/strategies.md` for the full library, scores, and sources. Headlines:
- Time-series momentum: Moskowitz–Ooi–Pedersen (2012), 58 markets, 1965–2012.
- Quality/momentum ~3pp/yr since 1994; value disappoints after costs/taxes.
- Carver cost gate, Lopez de Prado DSR/PBO/purged CV, triple-barrier.
- This project: no edge found (best z=+2.40 vs bar 3.92, 568 tests).
- Meme sniping: VaultX https://www.vaultx.llc/research/sniper-study ; DEV https://dev.to/timothymycompc/i-ran-16-paper-memecoin-bots-for-two-weeks-all-16-lost-heres-who-actually-makes-the-money-2bbj

## 6. What to do / not do — short version

Full list: `docs/dos-and-donts.md`. The one-line version: paper first, costs included, evidence cited, Risk vetoes, humans approve live money, and never promise profit.
