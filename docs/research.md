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

- CI on every PR touching the app at repo root: py_compile, strategy ranking, FastAPI TestClient checks (`/`, `/api/status`, `/api/strategies`, `/api/decision` fail-closed, bad strategy rejected). See `.github/workflows/app-ci.yml`.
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

## 6. Addendum — research reports received after the first draft (2026-12-11)

### LLM trading agents earn beta, not alpha (Wang, arXiv 2611.19530, 14 Nov 2026)
- 91 runs, 6 models, 4 vendors, 3 US regimes (2026 rally, 2022 bear, 2020 crash): **0 of 91 runs had significant 4-factor alpha; median 78% of return was market/style exposure; decisions ranked 54th percentile vs same-day/same-sector random picks (50 = chance).** Same model, different seed: 5.2 points return apart on average. Agents bought highest-news-score stocks, yet earned as much without headlines, or with another stock's headlines. A prompt cash rule (30% cash when uncertain) cut equity share 30.3 points and max drawdown 9.4 points — LLMs are reliable rule executors, not edge sources. Author's conclusion: "Builders should supply the edge themselves." Source: https://arxiv.org/html/2611.19530v1
- Implication for v4: our deterministic rules + Risk veto supply the edge; DeepSeek/Jev are analysts/votes, never oracles. This is why `bot/agents.py` keeps numerical computation in Python and LLM output behind a deterministic gate.

### FinAgent / AgenticAITA — orchestration patterns
- FinAgent (arXiv 2512.02227, https://arxiv.org/html/2512.02227): Planner/Orchestrator, Alpha, Risk, Portfolio, Execution, Backtest, Audit, Memory; MCP control, agent-to-agent ask/tell/propose/confirm; strict data segmentation to prevent look-ahead; **all numerical computation delegated to tools, not the LLM**. Source: https://arxiv.org/html/2512.02227
- AgenticAITA (arXiv 2605.12532, https://arxiv.org/html/2605.12532): Analyst → Risk Manager → Executor, typed JSON contracts, deterministic hard-gate safety layer, LLM inference only on statistically anomalous conditions, mutex Inference Gating for reproducible audit trails. Validated only as a 5-day dry run (157 invocations, 76 assets) — proof-of-concept, performance evaluation deferred.
- TradingAgents plumbing (https://www.mech.app/articles/tradingagents-multi-agent-llm-trading-framework-plumbing/): LangGraph state machine, one agent at a time, atomic shared state, checkpoints, persistent JSON-lines decision logs, structured Pydantic outputs. **No automatic failover/retry, no built-in execution layer, no security isolation by default, no web UI/API** — wrap in FastAPI, add retry/backoff, allowlist and position limits yourself.
- X "6 AI Agents" Grok Bot replication (https://medium.com/@batintg7/i-built-the-6-ai-agents-trading-bot-i-saw-on-x-in-3-weeks-the-ai-never-once-said-buy-f4208bab898a): 3-week paper log, AI made <20 decisions, every one HOLD; final 8-h run 61 trades, −$45.91 on $1,220 traded (~3.8%), lost to costs. Original video's fine print: trade details were "illustrative".
- Reddit practitioner consensus (https://kalena.ai/blog/crypto-trading-bot-reddit-what-thousands-of-traders-get-right-and-wrong-about-automated-trading-in-2026 ; https://brokertestedreviews.com/article/how-to-separate-llm-reasoning-from-execution-risk-in-trading-bots): ~70–80% of bot users break even or lose after fees (anecdotal synthesis, not audited); treat the LLM as untrusted input; deterministic Python risk layer between model and orders; one system drifted from a 2% to a 4.7% position cap because the LLM could adjust stops.

### Strategy evidence — additions
- Momentum crashes: Mar–May 2009, market +26%, losers +163% vs winners +8%; portfolio −42.28% Mar 2009, −45.52% Apr 2009; 1932: −60.98% Jul, −74.36% Aug (https://alphaarchitect.com/momentum-trends/). Mitigations: long-only momentum, volatility-targeted scaling, dynamic slow/fast blending by market phase.
- Value drawdown: 55% by mid-2020, 2007–2020 (13 years) (https://www.tradersoth.com/learn/stocks/factors-momentum-value-quality). Factors decay after publication: McLean-Pontiff, 97 predictors, returns 26% lower out-of-sample, 58% lower after publication; Harvey-Liu-Zhu: new factors should clear t > 3.0.
- Pairs trading: Gatev et al. (2006) ~11%/yr 1962–2002, declined later (costs + crowding); CQF rebuild (https://mikelhsia.github.io/2026/06/01/2026-06-01-is-there-still-an-edge-in-pair-trading/) found nothing worth trading in S&P 500 stocks, then ETFs, then commodity futures — three rejections. "Works until the relationship breaks, and the break looks exactly like the best entry you've ever seen."
- PEAD: top-decile earnings surprise beats bottom by 4–8% over 60 days (Ball-Brown 1968, Bernard-Thomas 1989); strongest in the first 5 days. Look-ahead trap: earnings-headline rule +32.0 bp/trade by calendar date, −6.7 bp replayed by publication minute + next-open fill; headline move ~0 after 1 hour (https://saurabhbatra96.github.io/systematic-trading/lessons/behavioural/pead/).
- News sentiment decay: canonical sentiment long-short IR 0.76 (2003–07) → 0.25 (2008–17), −66% (https://apitube.io/blog/post/hedge-fund-news-trading-signals). FinBERT-only sentiment "not consistently exploitable". Where alpha persists: small-cap outside Russell 1000, EM single-name credit, single-name commodity producers.
- Rate limits (https://www.tradingbotexperts.com/blog/trading-bot-api-rate-limits-429-errors, checked 6 Dec 2026): Alpaca 200 req/min; IB ~50 msg/sec; Kraken decaying counter; Binance weight-based + 418 IP ban 2 min–3 days for repeat 429s. Fix: stream via WebSocket, don't poll; read limit headers; back off with jitter; never blindly resend an order — look up by client order ID first.
- News in dashboards: ingest via push (SSE/WebSocket), second-precision `published_at`, dedupe, entity → ticker resolution (Wikidata QIDs) is the hard part; latency tiers — HFT needs direct exchange feeds, a public news API cannot compete, don't pretend it can. Implementations: FinnewsHunter (https://github.com/DemonDamon/FinnewsHunter), StockNews.AI Streamlit (https://stocknews.ai/guides/how-to-build-a-streamlit-ai-stock-catalyst-dashboard-with-stocknews-api, 2026-12-08).

### Claude Code — enforcement, not just context (docs fetched 2026-12-11)
- Sources: https://code.claude.com/docs/en/claude-directory, https://code.claude.com/docs/en/memory, https://code.claude.com/docs/en/settings, https://code.claude.com/docs/en/permissions, https://code.claude.com/docs/en/hooks, https://code.claude.com/docs/en/skills, https://code.claude.com/docs/en/sub-agents, https://code.claude.com/docs/en/mcp, https://code.claude.com/docs/en/github-actions
- **Core principle: `CLAUDE.md` / `AGENTS.md` are context, not enforcement.** Claude docs: "Claude treats CLAUDE.md files and auto memory as context. They aren't enforced configuration. To block an action regardless of what Claude decides, use a `PreToolUse` hook instead." So: facts in `CLAUDE.md`, procedures in skills, hard safety (no live trading, no secrets, no push to `main`) in `settings.json` permissions + hooks + branch protection + CI.
- **One shared contract:** root `AGENTS.md` + `CLAUDE.md` starting with `@AGENTS.md` (Claude ≥2.1.277 reads `AGENTS.md` only when there is no `CLAUDE.md`). Codex: `AGENTS.md` concatenated git root → working dir, 32 KiB cap. Copilot: `.github/copilot-instructions.md` repo-wide + `.github/instructions/*.instructions.md` path-specific, read from the PR head branch.
- **Skills over commands:** `.claude/skills/<name>/SKILL.md` loads only when invoked; a project skill named `verify` runs right before each commit (≥v2.1.286). Bundled: `/doctor`, `/doctor prompt-audit`, `/code-review`, `/run`, `/verify`.
- **GitHub Actions:** `anthropics/claude-code-action@v1` for `@claude` mentions (permissions `contents/pull-requests/issues: write`, `id-token: write`; auth via `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, or OIDC federation — federation avoids a long-lived secret). Auto PR review via `claude-code-review.yml` (read-only permissions). **Do not pass `github_token: ${{ secrets.GITHUB_TOKEN }}`** unless you mean it — CI won't run on Claude's commits with the default token. Pin every action to a commit SHA (Mar 2025 `tj-actions/changed-files` compromise, CVE-2025-30066, CVSS 8.6, hit floating tags; SHA-pinned repos were safe).
- **CI for FastAPI:** lint first (ruff), typecheck, `pytest -q` with TestClient, export `openapi.json` and diff it, `curl /api/health` smoke test; matrix only Python 3.12 (the Vercel runtime — 3.13/3.14 failed on PR #11); least-privilege `permissions:` per workflow; `concurrency: cancel-in-progress`.
- **Vercel/FastAPI:** export `app` directly, no Mangum; no eager DB/client init at import; pin deps; `vercel.json` current `functions`/`rewrites` shape, not legacy `builds`/`routes`. Vercel auto-deploys on push to `main` via the GitHub integration — do not add a second deploy workflow.
- **Applied in this repo (v4 addendum):** `AGENTS.md`, `.claude/settings.json` (deny rules for live trading / secrets / push to main), `.claude/rules/trading-safety.md`, `.claude/skills/verify/SKILL.md`. The Claude Action PR-review workflow is still NOT added — it needs an `ANTHROPIC_API_KEY`/OAuth/OIDC secret not provided.

## 7. What to do / not do — short version

Full list: `docs/dos-and-donts.md`. The one-line version: paper first, costs included, evidence cited, Risk vetoes, humans approve live money, and never promise profit.
