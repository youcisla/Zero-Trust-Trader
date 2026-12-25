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

## Pre-registered evidence bar v1 (Sprint 3 slice A, 2026-12-14)

Implemented in `src/lib/evidence-bar.ts` (tests:
`scripts/evidence-bar.test.ts`), using the `validation.ts` power
helpers. This section is the registration record; the code constant
`EVIDENCE_BAR` (`evidence-bar-v1-2026-12`, deep-frozen) is the
machine-readable copy. Changing any value below is a new version
and a new trial family, never an edit after seeing outcomes.

**Supersession:** the EXP-1/EXP-2 "no claim below n=50" rule above
is superseded *for claims*. n=50 remains descriptive-only (counts
and cohort tables). At sd 1R, alpha 0.05 two-sided, power 0.8, n=50
detects only ≈0.40R; a plausible 0.1R mean net excess needs **n=785**
independent resolved outcomes for a single test and **n=2,369**
after Bonferroni over the 877-symbol universe screened to select
the cohort. Normal approximation, iid outcomes: a floor, not a
promise — overlap, fat tails, or a larger observed sd raise it.

Frozen bar (all must hold for the combined claim):

- Effect powered for: 0.1R mean net excess, sd 1R assumed (R is the
  per-trade risk unit each trial declares as `r_definition`);
  alpha 0.05 two-sided, power 0.8. Observed mean must be positive
  with two-sided p ≤ Bonferroni alpha, and n must also clear the
  precision bar at the *observed* sd. **Materiality floor (frozen,
  `minObservedMeanR`): the observed mean must also be ≥ 0.05R**
  (half the powered effect) regardless of significance or n — a
  trivial mean made significant by a huge n is not an edge claim.
- Multiplicity: Bonferroni tests = max(877, max universe size in
  family) × (trials registered in family, including
  discarded/ineligible). Every configuration screened the universe,
  so both factors count. **877 is a hard floor (frozen,
  `universeSizeAtRegistration`): registration rejects
  `universeSize < 877`, and multiplicity is floored at 877 even
  for a hand-crafted registry record claiming a smaller screened
  universe**, so the Bonferroni bar can never drop below the
  877-symbol screen at registration.
- The catalogue has held 919 symbols since 2026-12-25 (42 euro-listed
  ETFs added). A trial registered from then on declares
  `universeSize: 919`, which requires **n=2,379** for one trial.
- Rows stamped `gates-v4-2026-12` start a new EXP-1 cohort. Earlier rows can
  record a last-second risk veto as an AI refusal, so do not pool them.
- Horizon: primary 21 bars only; 1/5/63 are descriptive. Claiming
  on a secondary horizon is a new pre-registration.
- Benchmark: ACWI (EUR-converted) for companies/ETFs, CASH
  otherwise — the ledger's existing basis.
- Cost basis: net excess after estimated round-trip costs, schedule
  `etoro-fr-estimate-2026-12-v1`, reported at both the €1,000
  measurement notional and the actual paper amount. The schedule
  must be **verified** before any claim; it is currently labelled
  unverified, which alone blocks a claim today.
- Cohort: all deterministic passers, single cohort (one
  gate/prompt/model-version set); repetition or self-selection
  across cohorts is not a claim sample.
- Attrition: eligible outcomes past their horizon account exactly
  (eligible = resolved + unresolved + lost), lost = 0, unresolved
  share ≤ 10% (chosen bar).
- Overlap: overlapping holding periods must supply an
  independence-adjusted effective n; the smaller count is used.
- Calibration (EXP-2, Jev +5%/30-day event): resolved forecasts ≥
  the same multiplicity-adjusted n (chosen floor — Brier-skill
  power is not derived), Brier skill vs base rate in (0, 1], and
  |mean forecast p − event rate| ≤ 0.05.

Trial registry (pure functions; caller persists): each trial
records family, canonical config + FNV-1a-64 fingerprint
(identity/dedupe only, not cryptographic; duplicates are detected
on the canonical string), inclusive data window, universe size, and
registration timestamp. Configs must declare `hypothesis`,
`cohort_definition`, and `r_definition`. Exact duplicates (same
trialId, or same family + window + config) are rejected. A changed
config on an overlapping window in the same family (re-tuning), an
identical config reused on an overlapping window, or registration
after the window starts is **recorded** — so it counts toward
multiplicity — but claim-ineligible on that data; it needs a fresh
disjoint out-of-sample window.

No-claim states: `research_mode` (default), descriptive-only below
the bar, trial not registered, re-tuned on same data, registered
after window start. `evaluateEvidence()` never throws on a
malformed summary: invalid input is a failed bar with a named
reason, and the state stays research mode.

Honest limits: this slice is not wired into the ledger, routes, or
UI, and the registry has no durable persistence yet — an integrator
must persist it and feed the evaluator summaries computed from
ledger rows. The evaluator cannot detect a gamed `familyId`
(splitting multiplicity across families), dishonest summary inputs,
or un-incurred costs; that needs durable storage and audit (G3/G4).
Today n=0 resolved outcomes, so the only honest state is research
mode; no edge or calibration claim is made or implied.

Review hardening (Sprint 3): registry records are fully re-derived
in `evaluateEvidence` (`registry_records_valid`). The 0.05R
materiality floor and the 877 multiplicity/registration floor are
part of the frozen bar above, not later add-ons.
