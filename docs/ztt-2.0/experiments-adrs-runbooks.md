# Experiment registry, ADRs, runbooks, release

## Experiment registry

- **EXP-1 gates-only vs gates+LLM** (pre-registered): conditional ablation
  among deterministic passers, 21-bar net excess vs benchmark, at both
  €1,000 measurement and actual paper amount. No claim below n=50 resolved
  deterministic passers and n=50 resolved Jev forecasts. Prompt/model
  versions recorded per row; changing them starts a new cohort.
- **EXP-2 Jev calibration**: Brier vs base rate on the +5%/30-day event;
  base/event bar dates recorded per outcome.
- No parameter re-tuning on the data that judged a champion; challenger
  needs a fresh out-of-sample trial (≥50 signals).

## ADRs

- **ADR-1 Risk state in the ledger's Redis** (not a new store): one
  provisioning step makes both durable; absence blocks BUY by default.
  `ALLOW_EPHEMERAL_PAPER_RESEARCH=1` is the explicit escape hatch.
- **ADR-2 Decision dedupe window 15 min**; client idempotency keys are
  always scoped by ticker+amount+date+risk fingerprint, only recorded
  verdicts are cached, concurrent duplicates wait on an in-flight lock
  (per-instance; cross-instance duplicates remain possible — partial).
- **ADR-3 Atomic ledger append via Lua EVAL** with a v2 id set;
  defensive key-type checks + pcall/compensating SREM, ambiguous
  timeouts reconciled by id, downgrade rows recorded durably. Legacy
  v1 holes are reported, not counted as duplicates or auto-repaired.
- **ADR-4 Owner authorization via `OWNER_ETORO_SUB`**; unset = labelled
  single-operator assumption, not silent any-user admin.
- **ADR-5 Anonymous paper recording kept**, bounded (aggregate cap,
  idempotency, strict confirm); details require a session.

## Runbooks

- **Kill-switch stuck / risk unavailable:** check `/api/status`
  `risk_durability`; if `unavailable`, fix Upstash/KV env pair in Vercel
  and redeploy — decisions fail closed meanwhile, by design.
- **Ledger ephemeral:** provision Upstash via Vercel Marketplace, add
  `CRON_SECRET`, redeploy, verify `/api/ledger` `store.mode: "durable"`.
- **AI spend spike:** lower `AI_DAILY_CALL_CAP` (explicit `0` = no AI
  calls; invalid values fail closed), check provider dashboards;
  dedupe + rate limits are brakes, provider budget alert is the cap.
- **Secret rotation:** rotate in provider portal + Vercel env, redeploy;
  rotating `APP_SECRET` signs everyone out. Never paste secrets in chat.
- **Provider outage:** gates fail closed; do not loosen validation to
  "keep BUY flowing".

## Release readiness / deployment / rollback

Deploy = merge to `main` (owner approval, G6 — after G5 independent review and Preview verification) → Vercel Production.
Rollback = Vercel previous deployment promotion; risk/ledger data in
Redis is forward-compatible (additive fields, v2 id set). Before merge:
tests/typecheck/lint/build green, Preview Ready, independent review done.
After merge: verify `/api/status` (paper-only, risk durability), `/`,
`/markets`, `/decide/AAPL`, `/portfolio`, `/evidence`, `/risk`, `/login`,
cron marking run, and that a decision row survives.
