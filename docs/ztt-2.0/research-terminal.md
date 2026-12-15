# Research terminal checkpoint

Baseline 30e1a21 (6.0.0), branch feat/research-terminal. Codex GPT-6. Retained Next, TanStack Query and Lightweight Charts. No new dependencies or live trading.

- 43e3e79 checks risk settings again before BUY and avoids incomplete AI panels.
- 1ec27b5 adds local screening, quick chart navigation and close-based drawdowns. Independently reviewed risk logic. A quadratic check matched maximum drawdown over 4,473 delayed Yahoo BTC-USD MAX candles. This measures historical prices only.
- Node 25.6, npm ci, npm test (585 to 588 plus callback), typecheck, build, lint (30 warnings), npm audit --omit=dev (zero findings). ESLint excludes minified vendor bundles and permits require only in legacy CommonJS tests.
- Run npm run dev -- -p 3187 and node scripts/e2e.mjs --base=http://localhost:3187. Chrome and axe passed 30 guest cases, then four focused interaction reruns. Local shots in test-results/before and test-results/e2e. The harness blocks AI routes.
- Next run signed-in fixture journeys on an isolated local instance and exercise concurrent risk changes with stubbed providers. Preview, manual kill switch, strategy walk-forward validation and paper observation remain open. No release approval.

## Second pass

- 50e4dd4 isolates session practice history, restricts detailed activity to a configured operator and rechecks ledger capacity, retry identity and aggregate cents synchronously at append. Risk limits remain instance-wide. No cross-instance persistence or exactly-once guarantee.
- 2398123 adds bounded watchlist reads. The workspace shares history and revalidates active reads on mount, focus, reconnect and manual refresh. Watchlist checks every 30s using delayed five-minute or daily bars. Server catalogue scan retains its five-minute cache.
- New top navigation, chart-first Today, saved watchlist, inline Markets previews, guided Decide and practice records. Guest Chrome checks cover symbol selection, decision link and opening a practice ticket without submitting. 593 tests plus callback, typecheck, lint (30 warnings), build and 30 browser cases passed with six focused reruns. Independent source review and ledger tests passed.
- Next verify configured operator and separate signed-in sessions against an isolated fixture. A licensed streaming source is still needed for guaranteed real-time quotes. No production authorization.

## Third pass

Research Lab replays a 200-session moving-average rule over up to ten consecutive 126-session windows, next-open execution, 10 and 30 bp one-way assumptions. SPY local sample had a median -1.30 percentage point gap versus holding and worst fold drawdown -16.23%. A separate cash-and-shares calculation matched all ten strategy and benchmark returns to 1.8e-15. Dates roll forward with Yahoo data. This sample is retrospective, unadjusted for dividends and cannot authorize promotion. Track record compares observed cohorts only. No causal AI advantage established.

PostgreSQL practice storage is optional and operator-only. On a new isolated PostgreSQL database apply db/001_practice.sql as migration owner. Give the app role SELECT on both tables, INSERT on ztt_practice_events and UPDATE on ztt_practice_head only. Set server-side ZTT_PRACTICE_DATABASE_URL with verified TLS and OWNER_ETORO_SUB. Confirm memory books are empty or separately archived before switching. Never switch stores to bypass a limit. The durable journal is a single bounded trial of 500 records or EUR 500 cumulative buys. Sells do not free capacity. Debit and credit are practice memorandum entries, never account balances. Hash chaining detects accidental edits, not a privileged rewrite of both events and head.

Local verification on Node 25.6: npm test (599 plus callback), typecheck, lint (30 warnings), build, production audit (zero findings), 32 guest Chrome/axe cases. PGlite exercised SQL migration twice, replay, balance checks, rollback, restore and corruption rejection. A refused local pg connection failed closed. No remote database provisioned or migrated.

Next test concurrent writers and operator isolation against dedicated PostgreSQL with separate connections. Then compare a licensed independent feed, capture point-in-time universes, pre-register new out-of-sample observations, and run independent usability sessions. Real broker reconciliation, streaming, paid agent comparisons and live validation remain open.
