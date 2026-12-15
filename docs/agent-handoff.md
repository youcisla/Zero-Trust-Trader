# Zero-Trust-Trader agent handoff

## Prompt to give the next agent

Copy the paragraph below and attach this file. The complete [standalone plan](verification-plan.md) is reproduced below for offline use.

> Continue Zero-Trust-Trader from current origin/main. Execute the complete plan below, also saved in docs/verification-plan.md. Start with the four skipped browser checks, a disposable paper-journal environment, Supabase risk verification and bounded DeepSeek/Jev tests on real market data. Implement fixes and verify them. Keep all production safeguards intact, leave the emergency stop unchanged, never submit broker orders and test financial writes only in verified isolation. Respect spending limits and release approvals. Report evidence by environment, unresolved blockers and the next executable step. Do not stop at another plan.

---

# Zero-Trust-Trader remaining work

## Mission and baseline

Complete the outstanding verification and engineering work in [Zero-Trust-Trader](https://github.com/youcisla/Zero-Trust-Trader). The [production application](https://youcisla-trade-bot.vercel.app/) must remain safe throughout.

The last report for [PR #66](https://github.com/youcisla/Zero-Trust-Trader/pull/66), main `ba02c5e`, version 6.0.0, recorded 616 passing tests, zero lint warnings, 13 smoke checks and 34 browser captures with four scenarios skipped. Supabase risk storage reported revision 1, emergency stop ON, live trading disabled. Demo snapshot and historical replay worked. Successful persistent journal writes remain unverified.

One diagnostic pair per instrument used 21 completed Yahoo Finance bars through 2026-12-14. DeepSeek Flash and Jev via amazon/ergo-1.0 validated SPY in 1973/4490 ms, AAPL in 1645/4223 ms and BTC-USD in 2080/2137 ms respectively. These six responses establish neither sustained reliability nor forecast accuracy. Recheck the current revision and treat these numbers as historical evidence.

## Safety and execution order

- P0 covers phases 1–5. Prioritize the four skips, isolated journal, durable risk controls and real-data provider stress tests. Start bounded provider observation early when budget permits. P1 covers agent quality, Demo, research, UX, performance, security and production verification. P2 covers CI and cleanup.
- Never send broker orders, transfer funds, change production risk settings, release the production stop, or mutate production balances, positions or journal records for tests. Keep Real and eToro Demo read-only. Keep local replay separate from the persistent paper journal.
- Enforce operator authorization, deterministic risk vetoes, evidence rules, allowed models, rate limits and spending caps. Never let a model authorize financial operations. Fail closed on missing evidence, uncertain risk or unavailable storage.
- Keep secrets, prompts, cookies, hidden reasoning, private holdings and authenticated artifacts out of Git, logs and reports. Never bypass approvals or weaken assertions. Label fixtures, skipped checks and external blockers honestly.
- Work in small verified commits. Preserve unrelated work. Keep a compact sanitized checkpoint with revision, evidence, remaining blockers, spend and next executable step. Do not repeat completed audits without cause.

## 0. Establish the baseline

Run the following in a safe checkout, checking for unrelated changes and confirming the remote before any push.

```powershell
git status --short --branch
git remote -v
git fetch origin
git log -5 --oneline
git diff --stat
gh pr list
```

Read AGENTS.md, README.md, package.json, .env.example, scripts/ship.mjs, scripts/e2e.mjs, migrations and test-results/workspace-handoff.md if available. Compare against ba02c5e. Verify deployed SHA, provider readiness, rate and budget scope and risk storage without printing secrets. Create a dedicated branch from current origin/main such as codex/complete-production-validation. Preserve existing work.

Run npm test, npm run typecheck, npm run lint, npm run build and read-only npm run smoke. Record baseline failures, skips and warnings separately from regressions.

## 1. Resolve the four browser skips

Inspect scripts/e2e.mjs for the current scenario definitions and additional skips. Use legitimate authentication, dedicated test identities, isolated browser contexts and ephemeral storage. Never forge production sessions or copy real cookies into CI. Redact captures and clean up even on failure. Missing required fixtures must make the relevant verification job incomplete.

| Scenario | Required evidence |
| --- | --- |
| connected-real-portfolio | Authenticate, confirm Real read-only labels, reconcile positions to authorized responses, refresh, navigate and reload. Test loading, failed reads and expiry without Demo fallback or order controls. |
| connected-demo-portfolio | Select Demo, verify labels, snapshot, empty state and pending orders where available. Switch accounts twice, check cache invalidation, reload and confirm no Real data leaks or broker activity. |
| connected-real-home | Reconcile summaries and widgets with the Real source. Check independent account and market refresh, personalization, navigation, stale indicators and session expiry. |
| kill-switch-on-risk | Observe the existing production stop, durable status, blocked ticket and explanation across refresh. Exercise mutations only in phase 2 isolation. |

In isolation start stopped, prove writes fail, use the authorized operator interface to allow eligible paper activity, re-engage the stop, reject subsequent writes, restart and verify persistence. Deny non-operator changes. Cover anonymous, expired and unauthorized sessions. Report each scenario by environment. A read-only observation cannot replace the mutation test.

## 2. Provision isolated integration infrastructure

Prefer disposable local Supabase with matching migrations, roles and policies. An empty isolated Supabase branch or equivalent disposable PostgreSQL instance is acceptable if fidelity and permissions are documented. Use a separate Next.js origin, test authentication secrets, sessions, browser storage and database credentials. Exclude all production broker and database credentials. Deny access to broker order endpoints.

Before writes, verify the expected disposable target identity against the actual database and a provisioning marker. Reject unknown or production targets even when TEST_MODE is true. Test the guard without touching production. Use real database transactions, deterministic arithmetic fixtures and public history for distinct purposes. Automate provisioning, migration, reset and teardown of only verified disposable resources. Run twice from clean state.

Add or reuse commands equivalent to npm run test:integration, test:journal, test:risk, test:e2e:authenticated and test:isolated. Document prerequisites and actual commands.

## 3. Persistent paper journal

Trace src/app/api/paper-trades/, src/components/PaperTicket.tsx, portfolio rendering, persistence and scripts/paper-journal-access.test.ts. Identify whether the current records represent intents, suggestions or simulated fills. Make that distinction explicit. Implement missing simulated lifecycle functionality where required, keeping broker execution disabled.

1. Open an empty journal. Submit an eligible buy through the UI and prove exactly one durable record. Reload and restart the server. Reconcile history and portfolio.
2. Add another purchase, verify weighted cost and aggregate exposure, partially exit, fully close and check chronological audit records. Reject oversells, insufficient funds, invalid prices and quantities. Re-engage the isolated stop and verify rejection.
3. Independently calculate available and reserved cash, quantity, cost basis, market value, realized and unrealized P&L, equity, fees, slippage, returns, exposure, drawdown and FX. Use decimal-safe arithmetic with explicit rounding. Never silently mix currencies.
4. Use this independent USD oracle with zero slippage. Start at 10,000, buy 10 at 100 plus 1 fee, leaving 8,999. Sell 10 at 105 less 1 fee. Expect gross proceeds 1,050, final cash 10,048, realized gain 48, total fees 2 and zero units. Repeat with adverse slippage, partial fills, varied precision and FX.
5. Exercise double clicks, retries after lost acknowledgements, refresh during submission, concurrent tabs, multiple server instances, stale risk revisions, identical keys with conflicting payloads and simultaneous closes. Enforce uniqueness and balance invariants in the transaction. Reconcile ambiguous outcomes before retrying.
6. Inject timeouts, storage loss, interrupted transactions, malformed records, invalid input, stale or absent prices, missing FX, session expiry, unauthorized access, missing policy and stop changes during submission. Require atomic rollback or explicit reconciliation with no duplicate financial event.

Pass only when UI, API, database and independent arithmetic agree after restart and concurrent operations.

## 4. Supabase durability and risk

Review migrations, constraints, foreign keys, indexes, role grants, row-level security, functions, pooling, revisions, persistence adapters and recovery paths. Test access as each relevant role. Use barriers to change policy between read, eligibility calculation, insert and commit. Prove aggregate limits hold across simultaneous requests and stale eligibility cannot commit.

Reject stopped, unknown, malformed, missing or stale risk state, unavailable storage, excessive aggregate exposure, insufficient funds, negative quantity, invalid price, missing required evidence and unauthorized operators. Prove an AI BUY cannot override any veto. Exercise cold starts, competing settings updates, multi-instance reads, disconnect and reconnect, migration from the prior schema and isolated backup restoration. No permissive memory fallback.

Inventory the previously reported 22 warnings by actual source. Check authorized Supabase security and performance advisories, ESLint, TypeScript, Next.js, browser console, Vercel logs and dependencies separately. Fix root causes. Report inaccessible or unresolved advisories explicitly. Zero lint warnings alone proves nothing about database advisories.

## 5. Real-market DeepSeek and Jev stress tests

Inspect src/lib/ai.ts, provider-check.ts, yahoo.ts, guards.ts, src/app/api/provider-check/, src/components/ProviderCheck.tsx, scripts/provider-check.test.ts, scripts/ai-security-sprint2.test.ts and the real decision pipeline. Check effective routing against current official provider documentation. Confirm current prompt versions, schema, timeouts, retries, model allowlists and token ceilings. Jev previously exhausted 300 completion tokens and was raised to 1,024.

### Two distinct paths

- Use owner diagnostics with matched, fresh, completed daily bars from the actual source. Check calendar, currency, symbol and last completed candle before spending.
- Separately exercise market collection, applicable fundamentals and news, deterministic indicators, both agents, evidence validation, risk veto, verdict, UI and audit through the real application. Use isolation for any writes. A correct NO_TRADE is a valid outcome.

### Bounded sample

Choose supported USD instruments from the current universe. Consider SPY, QQQ, DIA, IWM, AAPL, MSFT, NVDA, AMD, AMZN, TSLA, KO, JPM, BAC, GS, JNJ, PFE, XOM, CVX, GLD, SLV, BTC-USD, ETH-USD, SOL-USD, TSM and BABA. Cover varied price scales, volatility, trends, calendars and asset-specific evidence requirements.

Pre-register the sample, thresholds and stop conditions. Check authorized remaining spend and estimate worst-case calls and cost including retries and full decisions. Start with 3 paired checks, expand to 10 symbols, then aim for 20 symbols with 3 observations each across time windows, reusing eligible observations. The last target alone requires 120 provider calls before retries. Stay within existing quotas and the one-minute diagnostic limit. Never rotate identities or instances to evade limits. Stop and report partial coverage if budget is insufficient. Use local recorded inputs and fixtures for high concurrency and fault injection, reporting them separately from live calls.

### Evidence and failure analysis

Record sanitized symbol, exchange, currency, source, retrieval and candle times, freshness, bar count, range, return period, input fingerprint, provider, requested and effective model, prompt version, status, finish reason, token counts, latency, attempt number and validation outcome.

Separate timeout, rate limit, unavailability, authentication, exhausted budget, routing rejection, model mismatch, truncation, invalid JSON, schema error, invalid probability, unsupported citation, numeric mismatch, insufficient or stale history, missing fundamentals, missing news and risk veto. Preserve every first attempt and denominator. Never retry until a preferred verdict appears.

Where measured failures justify changes, implement strict schemas, cancellation, bounded timeouts, transient-only retries with jitter and provider delay guidance, budget reservation per attempt, deduplication, circuit breakers, explicit degraded states and safe partial-response handling. Never invent values, soften citations or allow unapproved models.

Report per-provider and joint success, first-attempt and eventual outcomes, median/P95/max latency, timeout and rejection counts, tokens and cost per valid result, sample sizes and confidence intervals. Account for repeat observations on the same symbol. Targets are at least 95% valid first attempts and 98% structural validity among eligible completed calls. Require zero invalid acceptances, unauthorized substitutions, unbounded retries, duplicate paid UI submissions and risk bypasses. Report missed targets honestly.

## 6. Agent independence and usefulness

Explain each agent's job, inputs, effective model, output, disagreement policy, rejection reasons and Risk's final authority without exposing private prompts. Test agreement, both directions of disagreement, dual rejection, timeout, malformed output, unsupported evidence, absent providers, exhausted budget and unanimous BUY under stop.

Compare deterministic rules alone, each provider independently and both together on uncontaminated chronological evidence. Measure abstention, false positives, coverage, cost, latency and incremental risk-adjusted performance. Flag model knowledge of future events as potential leakage. Keep unproven contributions advisory or experimental.

## 7. Demo journey

Walk through sign-in, identity verification, Demo selection, snapshot, positions, symbol search, chart, research, agent activity, risk decision, practice ticket, simulated fill, fees, open position, exit, performance history, reload and return to portfolio. Verify read-only account views and local simulation in production. Verify persistent writes exclusively in isolation. Label historical replay, application journal and broker snapshot separately.

## 8. Quantitative integrity

Verify maximum available and custom chart periods, provenance, coverage gaps, duplicate and incomplete candles, ordering, invalid prices, splits, dividends, FX, time zones, holidays, delistings and survivorship limitations. Display earliest available history accurately.

Ensure indicators use only evidence known at decision time. Fill at the next eligible opportunity, charge costs, enforce capital and exposure and prohibit impossible fills or implied borrowing. Align benchmarks and adjustment conventions. Test future-data perturbations for leakage.

Measure net and annualized returns where meaningful, drawdown, Sharpe, Sortino, Calmar, expectancy, profit factor, turnover, exposure, trades, holding time, transaction costs, benchmark differences and uncertainty. Use chronological separation, pre-registered out-of-sample trials, walk-forward testing, parameter and cost sensitivity, multiple regimes and appropriate block bootstrap intervals. Never retune on the same holdout. Keep unsupported strategies experimental.

## 9. UI and interaction audit

Inventory actual routes including Overview, Markets, Research, Decide, Practice, Portfolio, Evidence, Risk, Login and legal pages. Exercise links, buttons, forms, menus, tabs, dialogs, tooltips, selectors, charts, refresh, exports and dashboard personalization. Check loading, empty, stale, disconnected and error states, duplicate submission, overflow, focus, contrast, keyboard use, touch and reduced motion.

Test symbol and name search, dynamic suggestions, Tab, arrows, Enter, Escape, mouse, touch, empty results, rapid typing, cancellation and blur. Verify the selected symbol matches the request and old results clear immediately, especially in agent diagnostics.

Check refresh and timestamps for prices, bars, portfolio, agents, risk, paper history and backtests. Stream only where supported, otherwise use bounded refresh. Label source, market time, retrieval time, delay and cache state. Capture sanitized before/after screenshots at 360×800, 390×844, 768×1024, 1280×800, 1440×900 and 1920×1080. Inspect images before accepting visual baselines.

## 10. Performance and efficiency

Measure LCP, CLS, INP where available, bundles, hydration, chart cost, repeated navigation memory, network duplication, API median/P95, cold starts, query latency, pool usage, cache hits, market requests and AI usage. Compare equivalent workloads before and after. Prioritize demonstrated bottlenecks using cancellation, deduplication, bounded concurrency, batching, lazy loading, indexes, pooling or incremental rendering. Never share private caches across accounts or compromise financial freshness.

## 11. Defensive review

Verify OAuth state, expiry, secure cookies, account isolation, operator authorization, origin checks, input validation, rate and budget limits, server-only secrets, redacted errors and logs, private cache headers, role permissions, dependency advisories and environment separation. Test locally that the server independently verifies price, account identity and risk state. Neither browser state nor AI output may grant authority. Avoid destructive production testing.

## 12. CI and regression prevention

Run TypeScript, zero-warning lint, unit tests and production build per PR. Add isolated risk and journal tests on relevant changes, browser smoke where supported, authenticated tests in a secure environment, migrations on database changes and provider fixtures on AI changes. Keep paid diagnostics explicitly bounded and separate. Run read-only smoke after deployment. Investigate Windows Rust temporary-directory cleanup if reproducible. Fix resource lifetimes without hiding failures behind repeated retries.

## 13. Cleanup

After verification identify unused packages, unreachable routes, orphaned components, duplicated adapters, obsolete settings, unused variables, redundant workflows, stale scripts and temporary artifacts. Remove only proven dead items. Keep migrations, audit history, replay evidence, relevant legacy functionality, licenses, recovery instructions and regression tests.

## 14. Release

Repeat phase 0 checks plus isolated, authenticated and migration suites. Obtain independent review of arithmetic, transactions, authorization, risk, AI validation and deployment. Where unavailable use independent calculation oracles and adversarial tests and disclose the review gap.

Verify remote, push scoped commits and open a PR with evidence. Require green CI and verified Preview. Inspect the current ship script before running it because it may merge automatically. Respect applicable approvals, especially for financial changes. Never override protections. Sync main after verified merge. Verify deployed SHA, routes, account context, Demo, replay, risk durability, diagnostics, research, console and network behavior without production mutations.

## 15. Acceptance record

Mark every row PASS, FAIL, BLOCKED or UNVERIFIED with environment, revision, command and evidence. No unexplained skips. Critical security, authorization or financial failures block release regardless of other scores.

| Area | Required result |
| --- | --- |
| Engineering | Tests, typecheck, zero-warning lint, build and required CI green |
| Browser | Four former skips exercised, authenticated Real and Demo journeys and responsive checks verified |
| Journal | Full isolated lifecycle, exact reconciliation, zero duplicate mutations |
| Risk | Zero bypasses, persistence, recovery, isolation and policy race checks verified |
| AI | Both providers measured on real markets, decision path exercised, failures classified, zero invalid acceptances, spend respected |
| Production | Stop unchanged, no broker orders, read-only smoke and authorized deployment verified |
| Research | Reproducible tests, explicit limitations, no unsupported performance claims |
| Security | No unresolved critical findings, warnings accounted for |
| Delivery | PR, deployment and main synchronization status supported by evidence |

## 16. Handoff report

Include starting and final SHA, PR and deployment links, changed files and behavior, per-scenario browser results, transaction and reconciliation evidence, Supabase recovery and veto matrix, provider results by symbol, failures, latency, costs, full decisions, performance comparisons, sanitized screenshots, reproduction commands, limitations and the next step for every blocker.

## 17. Execution discipline

Implement and verify the work. Avoid restarting discovery, broad rewrites, costly duplicate calls and subjective scores. If limited by access, time or budget, finish independent work and leave a tested resumable checkpoint. Never claim a blocked check passed.
