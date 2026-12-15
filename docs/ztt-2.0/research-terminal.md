# Research terminal checkpoint

Baseline 30e1a21 (6.0.0), branch feat/research-terminal. Codex GPT-6. Retained Next, TanStack Query and Lightweight Charts. No new dependencies or live trading.

- 43e3e79 checks risk settings again before BUY and avoids incomplete AI panels.
- 1ec27b5 adds local screening, quick chart navigation and close-based drawdowns. Independently reviewed risk logic. A quadratic check matched maximum drawdown over 4,473 delayed Yahoo BTC-USD MAX candles. This measures historical prices only.
- Node 25.6, npm ci, npm test (585 to 588 plus callback), typecheck, build, lint (30 warnings), npm audit --omit=dev (zero findings). ESLint excludes minified vendor bundles and permits require only in legacy CommonJS tests.
- Run npm run dev -- -p 3187 and node scripts/e2e.mjs --base=http://localhost:3187. Chrome and axe passed 30 guest cases, then four focused interaction reruns. Local shots in test-results/before and test-results/e2e. The harness blocks AI routes.
- Next run signed-in fixture journeys on an isolated local instance and exercise concurrent risk changes with stubbed providers. Preview, manual kill switch, strategy walk-forward validation and paper observation remain open. No release approval.
