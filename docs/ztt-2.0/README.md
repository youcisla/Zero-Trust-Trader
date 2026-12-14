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
agents, ledger + evidence/export/mark-outcomes, etoro/health, stream; Sprint 4 adds csp-report, client-errors).
Domain logic in `src/lib/`. Universe: **877 symbols** (forex 97, crypto 167,
companies 444, ETFs 109, indices 28, commodities 24, bonds 8) —
`/api/universe` counts are authoritative. Baseline tests 73/73.

## Scorecard (frozen rubric — do not re-weight to flatter a release)

Scale **0–100 per domain; target ≥95 per applicable domain** (mission
25–31). No points for unavailable evidence: **Current is not credited
for an unverified Preview** — until Preview verification and
independent re-review pass, Current reflects local tests/code only and
is capped accordingly. Baseline = PR #26. Current = Sprint 6 local verification (PR pending G6; Sprint 1 PR #28 merged 15b816ea, Sprint 2 PR #29 merged 3373d353, Sprint 3 PR #33 merged 1c275f32, Sprint 4 PR #34 merged d3839868, Sprint 5 PR #35 merged 67b03cf2). Target = the ≥95 gate bar;
reaching it is a claim that needs production evidence over time, not a
sprint. **Engineering quality and strategy validity are scored
separately** — a well-built bot with no measured edge is still a bot
with no measured edge.

### Engineering domains

| Domain | Baseline | Current | Target |
|---|---|---|---|
| Safety / fail-closed | 55 | 70 | ≥95 |
| Risk-state durability | 20 | 55 | ≥95 |
| AI verdict validation | 35 | 70 | ≥95 |
| Evidence integrity (ledger) | 50 | 68 | ≥95 |
| Finance/cost truth | 50 | 65 | ≥95 |
| Scan/quant honesty (engineering) | 35 | 60 | ≥95 |
| Security / authorization | 35 | 62 | ≥95 |
| Automations | 20 | 50 | ≥95 |
| UI provenance / a11y | 50 | 55 | ≥95 |
| Docs / regulatory readiness | 20 | 40 | ≥95 |
| Tests / CI | 45 | 65 | ≥95 |
| Reliability / observability | 25 | 55 | ≥95 |

Why Current is not higher: durable storage is not yet provisioned in
production (BUY fail-closed until then), Preview/re-review are pending,
there is no Next.js CI job, legal/licensing questions (REG-01/03/04)
are unresolved, and 64 of 176 findings remain deferred (176 = every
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
  (14 fixed / 98 partial / 64 deferred of 176 after Sprint 6 at last
  count verified at integration; G5 re-review caught
  12 omitted reliability-perf IDs, now added); before/after
  screenshots and full evidence pack still outstanding.
- **G1 Engineering** — critical/high fixes with regression tests, local
  test/typecheck/lint/build green, Preview Ready. IN PROGRESS: P1
  review fixes applied locally; Preview verification on the newest
  head pending, so G1 is not yet passed.
- **G2 Quant** — strategy validity evidence (edge after costs,
  calibration). NOT PASSED: no measured edge; research mode.
- **G3 Replay** — offline replay / CPCV-DSR-PBO harness on historical
  data. HARNESS BUILT Sprint 2 (`src/lib/validation.ts`, 17 fixture
  tests) but NOT PASSED: never run on real point-in-time data, no trial
  registry, costs unmeasured; claims would still be fiction today.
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
  Sprint 3: first independent review **BLOCKED**; P1 fixes then
  applied (evidence-bar materiality/877 floor, ledger backup,
  eToro sanitiser — see Sprint 3 metrics); **second review BLOCKED on registry reordering; fixes applied (non-decreasing-within-family order, canonical no-whitespace IDs, JWT-shaped correlation rejection, concatenated auth-code redaction); final re-review APPROVE WITH FIXES (docs-only), so G5 passed for Sprint 3**.
- **G6 Owner authorization** — explicit owner yes to merge/deploy.
  Granted for Sprint 1 PR #28 (merged 15b816ea) and Sprint 2 PR #29 (merged 3373d353), both live verified.
  Granted for Sprint 3 PR #33 (merged 1c275f32), Sprint 4 PR #34 (merged d3839868) and Sprint 5 PR #35 (merged 67b03cf2), all live verified. **NOT GRANTED for Sprint 6**: do not merge the Sprint 6 PR. Production-affecting merge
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

Sprint 2 metrics (2026-12-14): scope = AI trust boundary, finance/
ledger integrity, G3 validation harness, provider reliability/
observability. Findings 12/68/96 → 13 fixed / 82 partial / 81 deferred
(15 deferred findings advanced, 1 fixed). Tests 94 → 157 (+63),
typecheck/lint/build green locally (1 pre-existing lint warning).
Blocked unchanged: Upstash/KV + `CRON_SECRET` + `OWNER_ETORO_SUB`
(owner), eToro scope narrowing/rotation (owner), legal/licensing
REG-01/03/04, paid data, G4 observation time, Next CI `workflows`
permission. Effective model Muse Spark (free plan; Wonder
compliance UNVERIFIED/NON-COMPLIANT, owner-approved continuation).

Execution method (2026-12-14): XQC-SWARM was applied to Sprint 2
execution — 4 implementer slices in parallel with distinct file
ownership, then adversarial review, then re-review, with the
coordinator integrating and verifying — and a standing rule
"Coding work — XQC-SWARM, always" was added to `AGENTS.md`,
subordinate to gates G0–G6, the safety rules, the Frontier Model
Policy, and unslop. Original summary vendored at
`.agents/skills/xqc-swarm/` and `.claude/skills/xqc-swarm/`;
upstream https://github.com/malonehedges/XQC-SWARM/blob/main/SKILL.md
(no licence found upstream, so summary + attribution/link only,
no verbatim copy). This note changes no finding counts or scores.

1. Independent adversarial review of Sprint 2; fix blockers.
2. PR + Preview verification (no credit for unverified Preview);
   confirm DeepSeek/Jev return pinned model ids + JSON mode on first
   live decision, else votes fail closed by design.
3. Owner G6 decision on Sprint 2 PR; then live verification.
4. Owner: pre-merge checklist above (still open from Sprint 1).
5. G4 shadow/paper observation once durable ledger runs
   (BLOCKED_PENDING_OBSERVATION until then); pre-register evidence bar
   using validation.ts power helpers (n=50 detects only ~0.40R at sd 1R;
   0.1R needs n≈785, ≈2,369 Bonferroni over 877) before any claim.
6. Deferred findings by severity — per-user state/Postgres, backup/
   restore, alerting, route correlation IDs, structured-output live
   proof, CI/SBOM when `workflows` permission exists, legal review.
7. Evidence accumulation; no edge claim before the pre-registered bar.


Sprint 3 metrics (2026-12-14): XQC-SWARM 4 parallel slices — evidence
bar/trial registry, correlation IDs + alert evaluation, ledger backup/
restore-plan, eToro sanitiser + OIDC nonce. First independent review
**BLOCKED**; P1 fixes applied in response, including the evidence-bar
materiality floor (observed mean ≥ 0.05R) and 877-symbol
multiplicity/registration floor, ledger-backup hardening (checksum-
verified envelope + dry-run restore plan; still no apply endpoint or
scheduled/off-site backup), and eToro portfolio sanitiser hardening.
Second review BLOCKED (registry reorder); fixes applied; final re-review APPROVE WITH FIXES (docs-only) — G5 passed for Sprint 3. Review P2 follow-ups: log redaction extended
(`code`/`verifier`/`nonce`/`sub`/`pin`/`otp` etc., event + correlation
id sanitised), structured `status.checked` log line, typed 502 on
eToro discovery failure at connect start.
Tests 157 -> 223 at integration (typecheck/build pass, lint 1 pre-existing warning). Findings
13/82/81 -> 14 fixed / 87 partial / 75 deferred verified at integration. Strategy validity
still 0, research mode; G2 not passed, G3 harness not passed, G4
BLOCKED_PENDING_OBSERVATION. Owner blockers unchanged: CRON_SECRET,
Upstash/KV, OWNER_ETORO_SUB, eToro scopes/rotation, legal REG-01/03/04,
paid data. Next: PR + Preview,
owner G6; then persist trial registry, wire evidence bar into ledger
summary, alert delivery, backup apply/schedule (owner-approved),
verify nonce echo on live sign-in.

Sprint 4 metrics (2026-12-14): XQC-SWARM 4 parallel slices — marking
anti-starvation/dead-letter reporting, CSP reporting + SBOM generator,
news integrity, client-error beacon + evidence denominators. Tests
223 -> 282 at integration. Findings 14/87/75 -> 14 fixed / 94 partial /
68 deferred. Strategy validity still 0, research mode; G2/G3 not passed,
G4 BLOCKED_PENDING_OBSERVATION. Next: independent adversarial review,
PR + Preview, owner G6; then persist trial registry, alert delivery,
backup apply/schedule (owner-approved), per-user state.


Sprint 5 metrics (2026-12-14): XQC-SWARM 4 parallel slices — RISK-06
concentration/correlation/regime assessor (pure, fail-closed, not yet
wired into the decision gate), OBS-02 decision-trace sanitiser + build
info in `/api/status`, PERF-07 cost-eligibility summary wired into
`/api/universe` (catalogue has no currency: eligible=0,
currency_unknown, schedule unverified — no suffix inference), TEST-02
static label/a11y regression tests. Tests 282 -> 334 at integration.
Findings 14/94/68 -> 14 fixed / 96 partial / 66 deferred. Strategy
validity still 0, research mode; G2/G3 not passed, G4
BLOCKED_PENDING_OBSERVATION. Next: adversarial review, PR + Preview,
owner G6; then wire risk assessor + trace into decision/ledger, join a
currency source, browser e2e/axe, alert delivery, per-user state.

Sprint 6 metrics (2026-12-14): XQC-SWARM 4 parallel slices — Sprint 5
review P1 fixes (risk date-axis bounds + no caller-string echo,
trace prototype-key allowlist, cost garbage kind/symbol fail-closed),
sanitised decision trace recorded per ledger row + backup validation
(OBS-02), UniverseBrowser focus rings + table caption (UX-15/18
deferred->partial). Tests 334 -> 376 at integration. Findings
14/96/66 -> 14 fixed / 98 partial / 64 deferred. Strategy validity
still 0, research mode; G2/G3 not passed, G4
BLOCKED_PENDING_OBSERVATION. Next: adversarial review, PR + Preview,
owner G6; then wire risk assessor into decision gate, leg latencies,
currency source, browser e2e/axe, alert delivery, per-user state.

Research applied in Sprint 6 (first twice-daily run, 2026-12-14,
verified against web sources before implementing): Next.js upgraded
15.5.29 -> 16.5.1 exact pin (2026-12-15 security patches land on
16.5.x; 15.x backport unconfirmed — apply the 16.5.x patch release
when it ships, expedited Preview + G6). DeepSeek alias silently
moved to V4.1-Flash-1214: direct API has no dated slug (OpenRouter
slug deepseek/deepseek-v4.1-flash-1214 documented), so ledger rows
now carry model cohort + prompt v5 split; never pool pre/post-1214
calibration; tool/computer-use not enabled for votes. AMF
2026-12-03 crypto-perp CFD classification noted for legal review
(REG-01/03/04; no perp/CFD product here, paper only). No credible
alpha; jury value remains questioned — DeepSeek/Jev evaluation vs
deterministic-only stays in the experiment registry, votes only.
Research rerun applied/deferred (2026-12-14): already present and
verified in code — freshness/stale badge, tabular-nums, chart table
alternative, AI/paper labelling. Applied: exact eToro scope guidance
real:read + demo:read with money.balance:read verification caution,
WITHHOLD reason codes for AI abstention. Deferred with reasons:
aggregate-portfolio/instrument-breakdown + EDGAR/GDELT/FRED layer
(unverified endpoints/licensing, needs primary docs + owner data
decision), Promote anytime-valid ledger + Neon-vs-Redis (evaluation
only, no purchase/migration without owner), DeepSeek json_schema
(direct API json_object only per research — local strict schema
stays), MCP hardening (no MCP server in live app), auth receipt
state machine + LWC a11y plugin (next UI sprint, browser-verified).
DeepSeek pin correction (2026-12-14): deepseek-chat retired
2026-07-24 (requests fail, votes were fail-closed/broken); pinned
deepseek-flash (V4.1-Flash-1214 cohort, new measurement arm, history
not rewritten), thinking disabled, no temperature/tools. Direct API
json_object only; strict local schema validation remains the
json_schema equivalent — do not request unsupported modes.

Sprint 7 plan — DOCS legal-labelling slice (2026-12-14, effective model
Muse Spark): canonical register `legal-labelling.md` (AI Act Article 50
transparency labelling; MiCA/AMF non-authorisation labelling — no
PSCA/CASP authorisation, not AMF approved/supervised; approved EN/FR
copy and prohibited claims), `/privacy` tracker inventory + AI
processing disclosure, `/terms` AI-generated/MiCA-AMF/no-edge labels,
`/mentions-legales` identity-field checklist (nothing invented),
findings-register REG-01/06/07/08/09/11/15 notes + Sprint 7 plan.
Docs/copy only; no count or score change claimed by this slice —
proposed REG-07/09/11 deferred→partial only at integration after G5,
merge only after G6. Legal classification (REG-01/03/04), owner
identity fields and counsel review remain blockers to wider use.

## Sprint 7 mega-swarm (2026-12-14, pending G5/G6)
13 parallel worktree slices integrated: journey State & Next Safe Action, UI/unslop false-zero/skeleton/freshness, auth receipt, eToro exact scopes + aggregate/freshness API, risk concentration gate wired (gates-v3, provider-amplification guard), trace latencies/request-id, currency join, data provenance (unwired), e2e/axe harness (browser run unverified), alert delivery (unwired), ledger restore apply (owner-gated), quant trial-registry/anytime-valid/ablation (unwired methodology), legal labelling. Tests 524. Deploy precondition: confirm eToro Builders Portal registration contains openid + trade.real:read + trade.demo:read + market-data:read before deploy, verify live sign-in after. Unwired slices are not claimed live.

Sign-in scope restore + humanizer/UI-UX rules (2026-12-14, pending
G5/G6, effective model Muse Spark): PR #37's exact prefixed scope
request broke owner sign-in silently (registration holds unprefixed
names, no callback). Authorize scope restored to `openid` only,
which worked before PR #37. Exact prefixed names
(`etoro-public:trade.real:read`, `etoro-public:trade.demo:read`,
`etoro-public:market-data:read`) are guidance for a future
re-enable only after portal proof, a code change and a verified
live sign-in, in that order; they are not requested today and must
not be claimed as requested. `/login` now detects an unfinished
sign-in attempt and shows an error with retry. Humanizer
(blader/humanizer, MIT, pinned) vendored and applied to all
user-facing copy with labels, facts and risk lines preserved
(`docs/humanizer.md`). Standing UI/UX rule set recorded with
provenance, pinned commits, licences and conflict resolutions
(`docs/ui-ux-rules.md`). No live trading, Real read-only, Demo and
paper isolated. Stop at Preview for G6.
