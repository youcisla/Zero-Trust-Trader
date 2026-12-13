# ZTT 2.0 — mission, scorecard, gates

## Mission summary (sections 1–31)

Zero-Trust Trader 2.0 turns the live Next.js app (Real eToro read-only by
default, Demo optional, paper trading only, `live_trading_enabled: false`)
into an evidence-first research product: scan the whole catalogue, decide
with deterministic gates plus a Risk veto, let DeepSeek and Jev vote only,
record every decision including NO_TRADE, and prove or disprove any edge
from the measurement ledger instead of asserting one. No live orders, no
leverage, no transfers, no purchases, no credential exposure. UI work runs
unslop. Sections 25–31 govern delivery: frozen scorecard rubric (0–100,
target ≥95 per applicable domain), gates G0–G6, and **no merge to
production** — PR + Preview verification, independent review, then stop
ready-for-owner-approval (G6).

**Exact missing range note:** the owner's original mission paste was
truncated inside section 25; the continuation supplied sections 25–31.
Sections 1–24 are therefore summarised here from the audit brief and the
repo's own docs, not quoted verbatim — if the original text differs, this
summary must be corrected against it, not the other way round.

## Universal Frontier Model Policy (mission persistence)

Verified 2026-12-13: the main session's effective model is **Muse Spark
(`meta/muse-spark`)**; the account is on the **free plan, no
subscription**; Muse Wonder is in paid plans, and Wonder Full only in
Muse Code Power ($50/mo) / Maximum ($200/mo). There is **no model
setting, no `/models` command, and no subagent model parameter**
available in this runtime, so Wonder Full, ultra reasoning, and
no-fallback **cannot be enforced** here. Model identifiers must never be
invented, and compliance with a Wonder-Full policy must never be claimed
under the current runtime: status is **UNVERIFIED / NON-COMPLIANT**
under the free Spark runtime.

**Owner decision 2026-12-13 22:27 CET:** after that disclosure the owner
said "Ok then continue work as i said with latest top model" — approval
to continue now with the latest top model available to the account
(currently Muse Spark), quality over cost, **no deliberate
cheaper/weaker-model routing** (project docs and agent definitions were
searched 2026-12-13; no such routing instruction exists in this repo —
if one appears, remove it). Cost is controlled by eliminating duplicate
work, not by downgrading models. Record the effective model per task
where exposed (this P1-fix task: Muse Spark, as above); **re-verify
the effective model each new session** and switch/record if Wonder
becomes available after an upgrade. Deterministic work is not paused.
Deployment gate unchanged: PR + Preview, **no merge without owner
approval (G6)**.

## Inventory (baseline, PR #26 `a10b8b42`)

Pages `/`, `/markets`, `/decide/[symbol]`, `/portfolio`, `/evidence`,
`/risk`, `/login` (+ `/privacy`, `/terms`, `/mentions-legales` drafts added
in this sprint). API routes under `src/app/api/` (decision, scan, universe,
history, news, status, connect, risk, paper-trades, activity, strategy,
agents, ledger + evidence/export/mark-outcomes, etoro/health, stream).
Domain logic in `src/lib/`. Universe: **877 symbols** (forex 97, crypto 167,
companies 444, ETFs 109, indices 28, commodities 24, bonds 8) —
`/api/universe` counts are authoritative. Baseline tests 73/73.

## Scorecard (frozen rubric — do not re-weight to flatter a release)

Scale **0–100 per domain; target ≥95 per applicable domain** (mission
25–31). No points for unavailable evidence: **Current is not credited
for an unverified Preview** — until Preview verification and
independent re-review pass, Current reflects local tests/code only and
is capped accordingly. Baseline = PR #26. Current = PR #28 after P1
review fixes (local verification only). Target = the ≥95 gate bar;
reaching it is a claim that needs production evidence over time, not a
sprint. **Engineering quality and strategy validity are scored
separately** — a well-built bot with no measured edge is still a bot
with no measured edge.

### Engineering domains

| Domain | Baseline | Current | Target |
|---|---|---|---|
| Safety / fail-closed | 55 | 70 | ≥95 |
| Risk-state durability | 20 | 55 | ≥95 |
| AI verdict validation | 35 | 65 | ≥95 |
| Evidence integrity (ledger) | 50 | 65 | ≥95 |
| Finance/cost truth | 50 | 60 | ≥95 |
| Scan/quant honesty (engineering) | 35 | 55 | ≥95 |
| Security / authorization | 35 | 55 | ≥95 |
| Automations | 20 | 50 | ≥95 |
| UI provenance / a11y | 50 | 55 | ≥95 |
| Docs / regulatory readiness | 20 | 40 | ≥95 |
| Tests / CI | 45 | 55 | ≥95 |
| Reliability / observability | 25 | 40 | ≥95 |

Why Current is not higher: durable storage is not yet provisioned in
production (BUY fail-closed until then), Preview/re-review are pending,
there is no Next.js CI job, legal/licensing questions (REG-01/03/04)
are unresolved, and 96 of 176 findings remain deferred (176 = every
finding ID in the eight audits, RSI-14 excluded as an indicator name). Scores move
only with evidence: Preview verification, re-review pass, production
observation.

### Strategy validity (separate — not engineering)

| Domain | Baseline | Current | Target |
|---|---|---|---|
| Measured edge after costs | 0 | 0 | ≥95 |
| Jev calibration evidence | 0 | 0 | ≥95 |
| Out-of-sample / replay validation | 5 | 5 | ≥95 |
| Portfolio/risk model validity | 10 | 15 | ≥95 |

No strategy has shown a credible edge after costs; n=0 resolved
outcomes. The product stays in **research mode** until the
pre-registered evidence bar is met — engineering scores must never be
read as strategy validity.

## Gates G0–G6 (mission 25–31 definitions)

- **G0 Evidence** — baseline, inventory, findings register, frozen
  rubrics. IN PROGRESS: register complete against the audits
  (12 fixed / 68 partial / 96 deferred of 176; G5 re-review caught
  12 omitted reliability-perf IDs, now added); before/after
  screenshots and full evidence pack still outstanding.
- **G1 Engineering** — critical/high fixes with regression tests, local
  test/typecheck/lint/build green, Preview Ready. IN PROGRESS: P1
  review fixes applied locally; Preview verification on the newest
  head pending, so G1 is not yet passed.
- **G2 Quant** — strategy validity evidence (edge after costs,
  calibration). NOT PASSED: no measured edge; research mode.
- **G3 Replay** — offline replay / CPCV-DSR-PBO harness on historical
  data. NOT DONE: no harness exists; claims would be fiction today.
- **G4 Shadow/paper** — shadow/paper observation over real elapsed
  time. **BLOCKED_PENDING_OBSERVATION**: cannot be passed by code;
  needs the durable ledger running and outcomes resolving over time.
- **G5 Independent review** — reviewer separate from implementer.
  First review of PR #28: **BLOCKED** (P1-1…P1-7). P1 fixes applied.
  Re-review: **APPROVE WITH FIXES (docs-only)** — register omitted 12
  reliability-perf IDs and `AGENTS.md` lacked the canonical ZTT 2.0
  section; both fixed in the follow-up commit, plus cheap P2s (AI
  cap 2-call headroom, owner-aware stream gate, checklist items,
  SEC-08 accepted exposure). Final confirmation on the new head
  pending; G5 not passed until then.
- **G6 Owner authorization** — explicit owner yes to merge/deploy.
  **NOT GRANTED**: do not merge PR #28. Production-affecting merge
  needs implementation → independent review → tests → PR → isolated
  Preview → Preview verification → owner approval → merge → live
  verification, in that order.
- Accepted exposure (SEC-08, 2026-12-13): `GET /api/status` +
  `GET /api/risk` publicly show kill-switch/limits/durability —
  read-only, no account data, guest UI polls them. Accepted in the
  register; revisit only on owner instruction.

## Pre-merge checklist (P1-7 — owner actions in Vercel, before merge)

Set these in the `youcisla-trade-bot` Vercel project (Production)
**before** merging PR #28, or the merged app degrades exactly as
stated — by design, fail-closed, but the owner should choose it
knowingly:

- [ ] **`CRON_SECRET`** (long random, generated in Vercel, never in
  chat/repo). Without it: Vercel Cron scan and outcome-marking calls
  are rejected **401** (`unauthorized_cron`), so no scheduled scan
  snapshot and no outcome marking; ledger export then needs a session.
- [ ] **Upstash Redis / KV** connected to the project
  (`UPSTASH_REDIS_REST_URL`+`TOKEN` or `KV_REST_API_URL`+`TOKEN`,
  complete pair, not mixed). Without it: risk state is ephemeral, so
  **BUY verdicts are fail-closed** (`risk_state_not_durable`) and the
  measurement ledger resets on cold start. With it: verify
  `/api/ledger` reports `store.mode: "durable"` after redeploy.
- [ ] **`OWNER_ETORO_SUB`** (owner's eToro subject). Without it: the
  labelled single-operator assumption applies — any connected eToro
  session can operate risk/strategy/marking and export the ledger.
- [ ] **`ALLOW_EPHEMERAL_PAPER_RESEARCH` left unset in Production.**
  Setting it to `1` deliberately re-allows paper BUY research on a
  non-durable kill-switch that resets on cold start — only ever set
  it knowingly, never as a fix for missing Upstash/KV.
- [ ] **Ledger export operator verified:** export requires the
  operator session (the owner when `OWNER_ETORO_SUB` is set) or
  `CRON_SECRET`. After setting `OWNER_ETORO_SUB`, confirm the owner
  can export and a non-owner session cannot, before relying on
  export as the backup path.
- [ ] Narrow eToro app scopes to read-only and rotate the secret
  (SEC-03, owner portal action).
- [ ] `AI_DAILY_CALL_CAP`: unset = 200/day per instance; `0` = no AI
  calls; invalid values fail closed (no votes). Set deliberately.
- [ ] After merge (only with G6 approval): verify production
  `/api/status` (paper-only, `live_trading_enabled: false`, risk
  durability), pages, cron marking run, and that a decision row
  survives a redeploy.

## Task graph (next, in order)

1. G5 final confirmation of PR #28 after the doc fixes; fix blockers.
2. Preview verification on the PR head (G1).
3. Owner: pre-merge checklist above; merge decision (G6). Then verify
   production risk durability + cron marking.
4. G4 shadow/paper observation once durable ledger runs
   (BLOCKED_PENDING_OBSERVATION until then); G2/G3 quant/replay work.
5. Deferred findings by severity — see `findings-register.md`
   (structured AI output, provider retries/circuit-breaker, per-user
   state or Postgres, backup/restore, CI/SBOM when `workflows`
   permission exists, legal review REG-01/03/04/06/08).
6. Evidence accumulation; no edge claim before the pre-registered bar.

## Execution state (resume point)

Sprint implemented on staging `~/workspace/ztt-next` from main `a10b8b42`;
PR #28 (`fix/ztt-2.0-sprint`, first head `be4b6042`) opened, independent
review BLOCKED it with P1-1…P1-7; P1 fixes applied (`0a570e63`);
G5 re-review APPROVE WITH FIXES docs-only; register completed to
176 IDs + canonical `AGENTS.md` ZTT 2.0 section + cheap P2s applied
on the same branch (see PR body). Effective model for the P1-fix and
doc-fix tasks: Muse Spark (`meta/muse-spark`) under the owner
decision recorded above; re-verify next session. Stop at
ready-for-owner-approval — **no merge without G6**. If resuming:
check the PR, Preview status, G5 final confirmation, and
`findings-register.md` statuses before touching code.
