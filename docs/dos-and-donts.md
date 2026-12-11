# Do's and Don'ts — every aspect

## Trading
- DO: paper-trade first, ≥50 signals, frozen rules, costs included, before risking a euro. Pre-register the trial.
- DO: size small (max €50 paper here, ≤5% of portfolio), use a stop, write kill criteria in advance.
- DO: read the filing, not the headline. Keyword sentiment is noisy.
- DON'T: chase a meme coin, a viral bot, or a "wins every day" promise. Every replay of those lost money (see `docs/strategies.md`).
- DON'T: re-tune a failed strategy on the same data. That is overfitting, not learning.
- DON'T: use leverage on crypto or meme coins. EU retail caps exist for a reason.
- DON'T: trade on a single backtest, a single good day, or an LLM's confidence.

## UI / UX
- DO: answer What changed? Why? What needs attention? What can I safely do next? — in that order, in <2 seconds.
- DO: one hero number, 3–5 KPIs, trends in the middle, detail behind a click. Tabular numerals, right-aligned numbers, `+` on positives, arrows + text (never colour alone), contrast ≥4.5:1.
- DO: show data source, "as of" time, live/stale/disconnected state, and the Demo/paper badge on the main screen.
- DO: throttle real-time announcements (aria-live polite, 5s summaries), provide a Pause button, respect `prefers-reduced-motion`.
- DON'T: decorate with gradients/glass/cards. Don't re-order tiles on refresh. Don't use dynamic Tailwind classes (`bg-${x}-500`) — the compiler strips them.
- DON'T: announce every tick to a screen reader. Don't claim real-time if the data is delayed.

## GitHub Actions / workflows
- DO: run CI on every PR (tests, lint, security scan). Keep workflows small, pinned versions, least-privilege `permissions:`.
- DO: let Vercel deploy previews per PR — review the preview before merging.
- DON'T: merge with red CI (except the known pre-existing failures, documented in the PR). Don't put secrets in workflows or logs.
- DON'T: give the GitHub App `workflows` permission casually — it lets the app edit workflow files; grant it deliberately or merge workflow PRs by hand.

## Agents / Claude Code
- DO: keep a `CLAUDE.md` at the repo root (project, commands, rules, safety), `.claude/commands/` for repeatable tasks, `.claude/agents/` for specialised agents, and hooks for formatting/tests. (See `docs/research.md` — Claude Code docs.)
- DO: give every agent one job, a veto for Risk, and a log. Review agent PRs like human PRs.
- DON'T: let an agent merge to `main` without a human check on anything touching live money, keys, or workflows. Don't let an agent rewrite its own rules on the same data.
- DON'T: paste secrets into a prompt, a commit, or a log.

## eToro scopes / accounts
- DO: least privilege — Demo + read first. Separate Demo and Real. Test revoke (disconnect) works.
- DO: choose Demo or Real explicitly in the dashboard, AFTER connecting, with the Real warning shown.
- DON'T: grant "almost all scopes" to a new app and then let it trade unattended. Wide scopes are a risk, not a feature.
- DON'T: try to create eToro accounts through this app — eToro does not offer that via this OAuth app. Link to eToro to open an account instead.
- DON'T: store tokens in a database, a file, or a log. Encrypted cookie only, revocable.

## Live money
- DO: per-trade approval, typed confirm, plain-language restatement (amount, ticker, fees, loss at stop), kill-switch within reach.
- DO: keep a paper ledger and a live ledger separately, and compare them.
- DON'T: enable unattended Real trading, auto live orders, or a live broker order endpoint in this app. There is none, by design.
- DON'T: promise profit — to yourself, to users, in the UI, in the README, or in a post. "Prod-ready" here means code quality, tests, and honest labels — not a money-making guarantee.
