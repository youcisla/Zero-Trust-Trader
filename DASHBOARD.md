# Zero-Trust Trader v4 — Dashboard

## What is new in v4

- **Strategy library** (`bot/strategies.py`, `GET /api/strategies`, `POST /api/strategy`): 9 strategies, each scored 0–100 on 12 dimensions (evidence, sample size, costs, drawdown, win rate, Sharpe/DSR, PBO, data quality, liquidity, crowding, regime dependence, live/paper evidence). Default = highest-ranked (200-day trend filter, 66.7/100). The user chooses in the dashboard and sees the full breakdown. Past scores are not a promise of future profit. See `docs/strategies.md`.
- **Upgraded AI prompts** (`bot/ai_decision.py`, `docs/prompts.md`): DeepSeek system prompt with citation guard, uncertainty, costs + French tax, news-is-not-truth; Jev with calibration + base rate. Both fail closed.
- **Real-time news** (`GET /api/news?q=...`): Google News RSS + Yahoo Finance RSS, every item with source, link, and published time. Sentiment is a crude keyword count, labelled as such.
- **Agent-per-action architecture** (`bot/agents.py`, `GET /api/agents`, `docs/architecture.md`): scout, skeptic, chief, jury, risk (veto), news, fundamentals, portfolio, execution (paper only), monitor, evolution (champion-challenger, frozen rules). One veto = NO_TRADE.
- **Logo + metadata:** inline SVG logo (rising line inside a rounded tile, "ZTT"), SVG data-URI favicon, full meta tags (title, description, canonical, Open Graph, Twitter card, theme-color). No `og:image` yet — the 1200×630 preview image does not exist, and a 404 image is worse than none.
- **eToro account choice:** after connecting, choose Demo (default) or Real (read-only here too), with a plain-language Real warning. The app cannot create eToro accounts — it links to eToro for that. Real trades stay manual tickets only.
- **Docs:** `docs/research.md`, `docs/strategies.md`, `docs/prompts.md`, `docs/architecture.md`, `docs/dos-and-donts.md`, and a rewritten professional README.
- **Repo setup for agents:** `CLAUDE.md`, `.claude/commands/`, `.claude/agents/`, `.github/workflows/` — see `docs/research.md` (Claude Code docs, checked 2026-12-11).

## The four questions, answered honestly (v4)

1. **Top professional, unasked:** pre-register every rule, purged CV / DSR / PBO, independent adjudicator, kill criteria in advance — plus, for a multi-user app: least-privilege scopes, separate Demo/Real, audit log, and a suitability warning for non-technical users.
2. **Rawest material:** own broker fills, tick/order-book (LOBSTER, Databento, Dukascopy), audited SEC EDGAR filings — not digested headlines or an LLM summary.
3. **Methods/tools:** see `docs/strategies.md` and `docs/research.md` — momentum, quality, trend, factor blend, purged CV, triple-barrier, DSR/PBO, cost gate, half-Kelly; FastAPI/Vercel, Yahoo, EDGAR, Google News RSS, DeepSeek, Jev; Tailwind v4 + shadcn-style tokens; GitHub Actions; Claude Code (`CLAUDE.md`, `.claude/`).
4. **What shows it is right (other than us):** a pre-registered out-of-sample paper record of ≥50 signals under frozen rules, then a tiny live audit with strict caps — judged by the ledger, not by a story. The activity log + paper ledger are that evidence.


A full dashboard for a non-technical person. One FastAPI app (`main.py`),
no new build step, no framework migration — it deploys on the existing
Vercel Python project (root directory `./` (repo root), Python 3.12).

## The four questions, answered honestly

1. **What a top professional would do that the user did not ask for:**
   pre-register every rule before trading it (no re-tuning after seeing
   results), run purged cross-validation / Deflated Sharpe / Probability
   of Backtest Overfitting instead of one 90-day backtest, keep an
   independent adjudicator (a person or a separate system) between the
   signal and any order, and write kill criteria in advance.
   This dashboard keeps the gates and the audit log, but it does **not**
   claim any of that validation has been done — the evidence so far
   (the original repo's own tests) found no edge.
2. **The rawest material they would start from:** your own broker fills
   and statements, tick / order-book data (e.g. LOBSTER, Databento,
   Dukascopy FX ticks), and audited filings (SEC EDGAR) — not
   digested headlines, not a momentum table, and not an LLM's summary.
3. **Specific methods and tools:** time-series momentum (12m − 1m,
   Moskowitz–Ooi–Pedersen), purged CV with embargo, triple-barrier
   labelling, Deflated Sharpe Ratio, Probability of Backtest
   Overfitting, cost gate (costs ≤ ~1/3 of pre-cost edge), half-Kelly
   at most, diversification, pre-written retirement rules. Tooling:
   FastAPI + Vercel, Yahoo Finance chart API (free, no key),
   SEC EDGAR, Google News RSS, DeepSeek, Jev via OpenRouter.
4. **What, other than us, would show the result is right:** a
   pre-registered, out-of-sample paper record of at least 50 signals
   under frozen rules, then a tiny live audit with strict caps and
   kill limits — judged by the ledger, not by a story. The
   `/api/activity` log and the paper ledger are the evidence; if
   they do not show an edge after costs, the honest answer is "no edge".

## Stack

- **Backend:** FastAPI, single app `main:app` (Vercel Python runtime),
  `pyproject.toml` `[tool.vercel] entrypoint = "main:app"`.
- **Frontend:** one `index.html`, Tailwind via CDN, Chart.js via CDN,
  inline SVG/CSS only (no binary images — the GitHub push tool
  cannot push binaries, and the eToro icon placeholder is the
  GitHub avatar URL).
- **Data (free, no keys):** Yahoo Finance chart API for the scan,
  SEC EDGAR for US fundamentals, Google News RSS for news.
- **AI:** DeepSeek (`DEEPSEEK_API_KEY`, Free tier, scout/skeptic/
  chief/jury) is the main AI; Jev (`OPENROUTER_API_KEY`, model
  `typesafe/jev-1.14`, Premium) is one probability vote.
  Both fail closed (`not_run`) when their key is not set.

## Modes — Demo / paper first, always

- Default mode is **Demo / paper-only**. The header badge says so.
- The eToro app was granted almost all scopes by the user. This app
  **does not use them to trade**. It only reads the Demo portfolio
  (`GET /trading/info/demo/portfolio`). There is **no live broker
  order endpoint** in `main.py`, no auto-trading, no withdrawals,
  and no token in the repo or logs (token = encrypted cookie only).
- **Live orders are manual tickets only:** the dashboard shows a
  ticket you must take to eToro yourself, after typing LIVE and
  ticking "I understand I can lose money". Nothing in the app
  places a Real order.
- **Kill-switch** (`POST /api/risk`, `{"kill_switch": true}`) disables
  paper trading too. Daily loss limit −3%, max paper trade €50
  (5% of portfolio).

## The five gates (every AI decision)

A `BUY` suggestion needs **all five** to pass, otherwise `NO_TRADE`:

1. Market scan: momentum (12m − 1m) > 0 **and** price above 200-day average.
2. Fundamentals: ROE > 10% **and** profit margin > 10% **and** debt/equity < 1.5.
   Unknown fundamentals = fail. (Known flaw: SEC values can mix
   reporting periods; the manual EU file is used for CAC 40 names.)
3. News sentiment ≥ 0 (keyword count — noisy, shown as such).
4. DeepSeek jury = BUY (Free).
5. Jev P(price up > 5% in 30 days) > 0.55 (Premium).

Missing AI keys → `not_run` → `NO_TRADE`. No LLM alone approves,
sizes, or places a trade.

## How a non-technical user reads each panel

- **Header / setup checklist:** green = ready, grey = not set up.
  Secrets are never shown; only "set / not set".
- **Portfolio:** what the Demo account holds, total value, cash,
  profit/loss, allocation chart. If eToro returns a shape the page
  does not split into rows, the raw data is shown below instead of
  invented rows.
- **Market scan:** strongest / weakest momentum. A strong past move
  is not a buy signal — the panel says so in plain words.
- **AI decisions:** pick a ticker, see each gate pass/fail with its
  numbers, the DeepSeek verdict and the Jev probability, and the
  reasons it is *not* a trade. Never just "BUY".
- **Paper trade ticket:** practice trade, size-capped, with stop,
  target and a cost estimate (about 1% round-trip). Needs the
  "I understand I can lose money" tick.
- **Risk:** your limits and the kill-switch button.
- **Activity:** every scan, decision, trade and connect/disconnect,
  with times — the audit trail.

## API

| Route | What it does |
|---|---|
| `GET /` | Dashboard |
| `GET /api/scan` | Cross-asset momentum scan (n=22), paper-only |
| `GET /api/status` | Mode, configured flags, risk limits |
| `GET /api/decision?ticker=AI.PA` | 5-gate AI decision, fail-closed |
| `GET /api/paper-trades` | Paper trades (in-memory + file ledger) |
| `POST /api/paper-trades` | Record a paper trade (validated, capped) |
| `GET /api/risk` / `POST /api/risk` | Limits + kill-switch |
| `GET /api/activity` | Audit log (in-memory, capped at 200) |
| `GET /api/connect?action=status\|start\|callback\|portfolio\|disconnect` | eToro OAuth, Demo read-only |

## UI/UX rules applied (2026 professional dashboard standards)

Sources: uxmagic.ai Dashboard UI Trends 2026, think.design, bradyux.com,
blog.requestum.com, wandr.studio, lollypop.design, designpixil.com,
shadcn/ui + Tailwind v4 guides.

1. **Decision-first:** the top strip answers in order — What changed?
   Why? What needs attention? What can I safely do next? — before any
   data dump. Hero metric first, supporting KPIs next, detail behind
   a click (progressive disclosure, inverted pyramid).
2. **Brutal hierarchy:** one hero number (Demo portfolio value) + one
   chart at top, 4 KPI cards below, trends in the middle, tables and
   expert detail (risk, activity, setup) in `<details>` at the bottom.
   Top-left = most critical. Zones are separated by subtle background
   shifts, not borders everywhere.
3. **Fintech specifics:** tabular numerals everywhere (`font-variant-numeric:
   tabular-nums`, class `.tnum`), large high-contrast hero price,
   green/red only with ↑/↓ arrows + text labels (never colour alone),
   freshness timestamp + stale labelling, timeframe selectors
   1D/1W/1M/1Y/ALL next to the chart (real data from
   `GET /api/history?ticker=...`), donut for allocation with $ + %
   labels, one line chart (max 1 series shown), horizontal bars for
   momentum comparisons. No pie charts.
4. **Design system:** shadcn/ui-style, Tailwind v4 browser build,
   CSS-variable tokens, dark primary with a light-mode toggle,
   one card style, one table style, Inter/system font, Lucide-style
   inline SVG icons (no emoji as UI icons), 8px spacing scale.
5. **Calm real-time:** no flashing/jitter on updates, stale data
   labelled stale after 15 min, loading/empty/error states explain
   what will appear, when, and what to do (e.g. "DeepSeek not
   configured yet").
6. **Error prevention:** the paper ticket restates amount, ticker,
   side, fees and the loss at the stop in plain language before
   submit, requires the "I understand I can lose money" tick,
   separates recorded (practice) from settled, and puts "not
   financial advice" where the decision happens.
7. **Accessibility + responsive:** keyboard-reachable controls with
   visible focus, skip link, aria labels, 200%-zoom-friendly layout,
   stacked mobile layout + fixed bottom nav on small screens.
8. **Density:** sparse executive view by default (decision strip +
   hero + 4 KPIs); expert detail one click away in `<details>`.
9. **Cohesion:** one token palette, consistent deltas (vs previous
   period / vs S&P 500 benchmark) on every number.

## Limits to know

- On Vercel, the in-memory paper-trade and activity lists reset
  between deployments — the `paper_ledger.jsonl` /
  `ai_decision_ledger.jsonl` files are the durable record, and
  file writes fail silently on the read-only serverless filesystem.
- The daily Vercel cron (`0 7 * * *` → `/api/scan`) is a once-a-day
  scan, not a live minute-by-minute bot (Hobby plan).
- No profit is promised anywhere in the UI or copy. If the ledger
  does not show an edge after costs, the dashboard's honest answer
  is "no edge yet".
