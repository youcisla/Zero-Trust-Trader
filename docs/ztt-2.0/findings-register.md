# Findings register — ZTT 2.0

Consolidated from the eight audit reports (product-architecture, ui-ux,
finance-execution-risk, quant, ai-automations, security, reliability-perf,
regulatory-docs), 2026-12-13. The audits name **176 finding IDs**
(RSI-14 is an indicator name in quant.md, not a finding, and is
excluded from the denominator). Status after Sprint 1 (PR #28, merged 15b816ea under G6) + Sprint 2 (PR #29, merged 3373d353 under G6) + Sprint 3 (PR #33 merged 1c275f32 under G6; first
independent review BLOCKED the first head, re-review APPROVE WITH
FIXES docs-only — it caught 12 reliability-perf IDs this register
had omitted: PERF-07, OBS-01…05, TEST-01…06, now added below with
evidence-based statuses; PERF-08 corrected deferred → partial
because the AI spend cap shipped):
**14 fixed, 94 partial, 68 deferred** of 176 findings (Sprint 4, 2026-12-14; Sprint 3 was 14/87/75, Sprint 2 13/82/81, Sprint 1 12/68/96).
"Partial" means a feasible slice shipped with a regression test and the
remainder is named below / in the task graph. Deferred items are
not silently dropped: they stay here until closed with evidence.

Downgraded fixed → partial by independent review (2026-12-13), with
the P1 fix applied but the finding not fully closed:
ARCH-02/EXE-05 (decision GET still public + side-effecting; dedupe is
per-instance, cross-instance duplicates remain possible),
RISK-01/SEC-02 (durable when provisioned — not yet provisioned in
production; risk state still global, not per-user),
AI-03 (headlines sanitised/dated/sourced, prompt-injection residual
SEC-07 remains), AUTO-04/FIN-07 (Lua append hardened + timeout
reconcile; legacy holes and unbounded list remain),
REL-05 (staleness incl. future-dated gate; data provenance/licensing
of the price source remains REG-03).

Sprint 2 (2026-12-14, effective model Muse Spark): AI trust boundary
(structured JSON output + strict schema, exact model pin, bounded
retry authorised per-attempt against the spend cap + circuit breaker,
headline delimiting/sanitising, DeepSeek raw text/provider errors no longer returned (Jev bounded reason remains) —
AI-13 fixed; AI-03/04/07/08, SEC-07 partial pending Preview/live
provider verification), finance/ledger integrity (FIN-02/03/05/08,
FIN-07/REL-09 corrupt-row counting — partial, fee schedule and eToro
payload semantics still unverified), G3 validation harness
(QUANT-12/13/14 partial: CPCV/purged splits, DSR, PBO/CSCV, bootstrap,
power/multiplicity — never run on real data, G3 not passed, strategy
validity still 0), provider reliability/observability (AUTO-05/REL-04
Yahoo retry/coalesce/negative-cache, ARCH-11 Yahoo boundary validation,
OBS-01 structured redacting logs, OBS-03 health vs readiness,
SEC-12 stable error codes — all partial, alerting/failover/routes
adoption remain). Tests 94 → 157.

| ID | Severity | Status | Finding | Source |
|---|---|---|---|---|
| AI-01 | High | fixed | DeepSeek verdict validation checks the word, not the content: bare or hallucinated BUY passes | ai-automations.md |
| AI-02 | High | fixed | `parseJuryVerdict` uses the *last* "JURY" in the text: quoted headlines can flip HOLD→BUY | ai-automations.md |
| AI-03 | High | partial | Untrusted headlines enter both prompts unsanitised, undated, unsourced | ai-automations.md |
| AI-04 | Medium | partial | No structured-output mode; Jev JSON is scraped from prose | ai-automations.md |
| AI-05 | High | fixed | Jev calibration contract is unenforced: p=0.99/1.0 and invented base rates pass | ai-automations.md |
| AI-06 | High | partial | No cost/latency accounting and no spend cap; public endpoint burns both models | ai-automations.md |
| AI-07 | Medium | partial | Single attempt, no retry/backoff/circuit-breaker/fallback: provider blips become missing votes | ai-automations.md |
| AI-08 | Medium | partial | Model identity is not pinned or verified | ai-automations.md |
| AI-09 | Medium | partial | Ablation design is honest but the sampling can be gamed by repetition and self-selection | ai-automations.md |
| AI-10 | Medium | deferred | "Multi-agent" surface overstates the system; dead agents and a non-durable kill-switch | ai-automations.md |
| AI-11 | Medium | partial | News gate/sentiment: stale, syndicated, substring-matched headlines can pass the gate and steer votes | ai-automations.md |
| AI-12 | Medium | deferred | AI layer is effectively untestable as written; contract tests absent | ai-automations.md |
| AI-13 | Low | fixed | Raw DeepSeek text and raw error strings are returned to anonymous callers | ai-automations.md |
| ARCH-01 | High | partial | One global mutable state object serves every visitor; risk/paper/strategy/activity are neither per-user nor durable | product-architecture.md |
| ARCH-02 | High | partial | `/api/decision` is a public, side-effecting GET that spends AI budget and writes the evidence ledger | product-architecture.md |
| ARCH-03 | High | deferred | Decision orchestration lives in a 442-line route handler; gate logic is duplicated in the agent trace | product-architecture.md |
| ARCH-04 | High | partial | Durable storage is optional, Redis-list-shaped, unbounded, unpaginated, and has no backup/restore/retention story | product-architecture.md |
| ARCH-05 | High | partial | The only cron job persists nothing; outcome marking is unscheduled; UI polling recomputes scans | product-architecture.md |
| ARCH-06 | High | partial | Paper trading is not a ledger: anonymous, global, client-priced, flat-cost, no positions or P&L | product-architecture.md |
| ARCH-07 | Medium | partial | Controls that do not control: strategy selection is decorative (the daily-loss limit and max-position-% are gates since 2026-12-25) | product-architecture.md |
| ARCH-08 | Medium | partial | Freshness/provenance is inconsistent: `as_of` usually means "response time", caches are invisible | product-architecture.md |
| ARCH-09 | Medium | deferred | Universe catalogue has no provenance, version, lifecycle, or eToro mapping; counts already drift across docs/code | product-architecture.md |
| ARCH-10 | Medium | partial | API contracts are unversioned, inconsistently validated, and error/headers drift per route | product-architecture.md |
| ARCH-11 | Medium | partial | Type safety stops at the network boundary: unchecked casts for provider JSON, `Record<string,unknown>` AI verdicts, `api<T>` trust | product-architecture.md |
| ARCH-12 | Medium | partial | Config is scattered `process.env` reads with three overlapping status reporters and dead env vars | product-architecture.md |
| ARCH-13 | Medium | deferred | Frontend state is fragmented across Zustand, React Query, localStorage, URL, and server globals; polling is the sync mechanism | product-architecture.md |
| ARCH-14 | Medium | deferred | Dead code and duplicate logic inventory | product-architecture.md |
| ARCH-15 | Medium | deferred | Error handling is locally careful but globally unmodelled: uncaught provider throws, leaked `String(e)`, no client timeout | product-architecture.md |
| ARCH-16 | Medium | partial | Tests cover pure functions only; the risky seams (routes, decision, tenancy, contracts) are untested and tests are excluded from typecheck | product-architecture.md |
| ARCH-17 | Medium | partial | No C4/ADR/API/data documentation; docs already contradict code | product-architecture.md |
| ARCH-18 | Medium | partial | Rate limiting and abuse controls are per-instance, IP-only, and absent on several provider-backed routes | product-architecture.md |
| AUTO-01 | High | partial | Daily cron result is discarded; outcome marking is never scheduled | ai-automations.md |
| AUTO-02 | Medium | partial | Cron auth on `/api/scan` is opt-in theatre; expensive routes are public | ai-automations.md |
| AUTO-03 | High | partial | Worst-case latency exceeds `maxDuration=60` in decision, scan, and marking | ai-automations.md |
| AUTO-04 | High | partial | Redis append is non-atomic: crash/timeout can leave a permanent hole or a duplicate | ai-automations.md |
| AUTO-05 | Medium | partial | Yahoo is a single point of failure. Sprint 2: bounded retry/backoff, in-flight coalescing, negative cache shipped; no failover provider or circuit breaker yet | ai-automations.md |
| AUTO-06 | Medium | partial | Marking run: newest-first 40-symbol slice can starve old pending outcomes; no dead-letter | ai-automations.md |
| AUTO-07 | Low | deferred | No overlap protection on marking/scan/decision (idempotency saves correctness, not cost) | ai-automations.md |
| AUTO-08 | Medium | deferred | SEC integration: placeholder contact UA, forever caches, uncached unknowns | ai-automations.md |
| AUTO-09 | Low | deferred | eToro integration: solid auth, soft edges on data reads | ai-automations.md |
| AUTO-10 | Low | deferred | News/history/universe polling multiplies upstream load; no shared cache | ai-automations.md |
| AUTO-11 | Medium | deferred | Contract/integration tests missing for every provider; smoke avoids the risky routes | ai-automations.md |
| AUTO-12 | Medium | partial | Observability: no structured logs, metrics, or alerting for automations | ai-automations.md |
| DOC-01 | Medium | fixed | Stale universe breakdown; numbers do not sum | regulatory-docs.md |
| DOC-02 | High | fixed | Broken spec references: four cited docs do not exist | regulatory-docs.md |
| DOC-03 | Medium | partial | README/AGENTS index incomplete vs implementation | regulatory-docs.md |
| DOC-04 | Medium | partial | eToro docs drift: API-key enrichment, portal naming, scope names | regulatory-docs.md |
| DOC-05 | Medium | deferred | "Preserved Python pipeline" not present in staging; fast-anything workload broken here | regulatory-docs.md |
| DOC-06 | High | partial | Missing knowledge system: inventory, threat model, invariants, ADRs, diagrams | regulatory-docs.md |
| DOC-07 | Medium | deferred | Historical docs not marked superseded; acceptance claims without results | regulatory-docs.md |
| DOC-08 | Medium | deferred | Environment / release state undocumented and unverifiable from docs | regulatory-docs.md |
| DOC-09 | Medium | partial | API contract documentation missing | regulatory-docs.md |
| DOC-10 | High | partial | Data provenance / licensing / retention register missing | regulatory-docs.md |
| DOC-11 | Medium | partial | Experiment registry / scorecard definitions incomplete | regulatory-docs.md |
| DOC-12 | Medium | partial | Runbooks missing (incident, secrets, data rights, provider outage) | regulatory-docs.md |
| DOC-13 | Low | deferred | Language / accessibility documentation gap for France | regulatory-docs.md |
| DOC-14 | Medium | deferred | Docs ownership / review cadence / claim verification absent | regulatory-docs.md |
| EXE-01 | — | deferred | No live-order bypass found; residual risk is scope, not code | finance-execution-risk.md |
| EXE-02 | — | partial | Paper ticket is not an order lifecycle: no cash, position, reservation, partial fill, price, idempotency or auth | finance-execution-risk.md |
| EXE-03 | — | deferred | Decision → execution gap: no quote, spread, latency or expiry between BUY suggestion and manual ticket | finance-execution-risk.md |
| EXE-04 | — | deferred | Outcome marking and evidence reads silently truncate; marking order starves old symbols | finance-execution-risk.md |
| EXE-05 | — | partial | Decision GET is a side-effecting, non-idempotent write | finance-execution-risk.md |
| FIN-01 | — | partial | Net evidence and the cost gate are measured at €1,000, but the suggested trade is €50: net excess is overstated by the fixed-fee wedge | finance-execution-risk.md |
| FIN-02 | — | partial | Equity/allocation formula assumes unverified eToro field semantics; reserved funds, margin and P&L are mishandled | finance-execution-risk.md |
| FIN-03 | — | partial | Duplicate/identity handling is inconsistent across buckets: funds can be double-counted or P&L invented by repetition | finance-execution-risk.md |
| FIN-04 | — | fixed | Float money + ad-hoc rounding: gate boundary, sub-cent amounts and display/stored divergence | finance-execution-risk.md |
| FIN-05 | — | partial | Cost model accepts invalid inputs and misprices whole classes; Jev floor can exceed 1 | finance-execution-risk.md |
| FIN-06 | — | partial | Outcome marking: non-tradable price basis, lookahead in the Jev event, invalid-bar and exact-date fragility | finance-execution-risk.md |
| FIN-07 | — | partial | Ledger durability: non-atomic Redis append can lose a row and then report it as duplicate; corrupt rows vanish; ephemeral eviction resurrects ids | finance-execution-risk.md |
| FIN-08 | — | partial | Currency labelling contradicts the cost model: portfolio always rendered USD, costs assume EUR account | finance-execution-risk.md |
| QUANT-01 | — | deferred | No measured edge exists; research mode is the only honest label | quant.md |
| QUANT-02 | — | deferred | Strategy library is decorative; scores are judgements presented as ranking | quant.md |
| QUANT-03 | — | partial | BUY cohort starvation: cost × fundamentals intersection ≈ one symbol | quant.md |
| QUANT-04 | — | partial | Momentum is not comparable across assets, horizons, or currencies | quant.md |
| QUANT-05 | — | deferred | Fundamentals: point-in-time leakage and coverage bias remain | quant.md |
| QUANT-06 | — | deferred | News keyword gate has veto power its evidence does not support | quant.md |
| QUANT-07 | — | deferred | LLM votes double-count gate evidence; prompt/gate contradiction; irreproducible | quant.md |
| QUANT-08 | — | deferred | Cost model is an unverified hurdle, not a measured cost; instrument mapping absent | quant.md |
| QUANT-09 | — | partial | Jev hurdle derivation and event marking can silently lose calibration rows | quant.md |
| QUANT-10 | — | partial | Ledger design vs implementation gaps bias the cohort | quant.md |
| QUANT-11 | — | deferred | Outcome marking: basis, benchmark, and attrition risks | quant.md |
| QUANT-12 | — | partial | n≥50 evidence bar is underpowered; overlap and multiplicity unhandled | quant.md |
| QUANT-13 | — | partial | Multiple testing is uncounted in the new system (877-symbol selection included) | quant.md |
| QUANT-14 | — | partial | No offline validation harness; CPCV/DSR/PBO/bootstrap/regime claims would be fiction today | quant.md |
| QUANT-15 | — | deferred | No portfolio, exit, sizing, or kill criteria; evolutionCheck is unsafe if wired | quant.md |
| QUANT-16 | — | deferred | Universe/data provenance: survivorship, duplicates, stale/dead symbols | quant.md |
| QUANT-17 | — | deferred | Research claims lack in-repo provenance; missing spec docs | quant.md |
| QUANT-18 | — | deferred | Paper trades are disconnected from decisions and from P&L | quant.md |
| REG-01 | Critical | partial | Public third-party BUY/NO_TRADE service: advice/recommendation classification unresolved. Sprint 7 DOCS: `/terms` now states the label does not settle classification + no measured edge; remainder: counsel classification, blocks wider use | regulatory-docs.md |
| REG-02 | High | partial | eToro: almost-all scopes granted; only `openid` requested; missing `nonce`; refresh/revoke lifecycle incomplete. Shipped slice: OIDC `nonce` generated, sent at `action=start`, and validated when eToro echoes it in the ID token (absent claim accepted until a live sign-in verifies the echo); discovery failure at start now returns a typed 502 instead of an uncaught throw; remainder: narrow portal scopes to Real read + Demo read and rotate the secret (owner), refresh/revoke lifecycle, verify nonce echo live | regulatory-docs.md |
| REG-03 | Critical | partial | Yahoo Finance chart data: automated collection + public redistribution without a licence | regulatory-docs.md |
| REG-04 | High | partial | Google News + Yahoo RSS headlines: personal, non-commercial feed terms vs public product use | regulatory-docs.md |
| REG-05 | Low | deferred | TradingView: library licence largely honoured; data is not TradingView's — keep it that way | regulatory-docs.md |
| REG-06 | High | partial | Privacy/GDPR: no privacy notice, no processor/transfer map, public shared state. Sprint 7 DOCS: `/privacy` factual draft expanded (ledger, AI processing, third parties); remainder: controller identity, processor/transfer map, retention, rights contact (owner/counsel) | regulatory-docs.md |
| REG-07 | Medium | deferred | Cookies/localStorage: likely exempt trackers, but undisclosed. Sprint 7 DOCS slice: full tracker inventory disclosed on `/privacy` (`ztt_etoro` 1h, `ztt_oauth` 10min, `ztt-theme`, `ztt-account-v2`, session reload guard; no analytics/ad tracker found in code); proposed deferred→partial at integration after G5; remainder: consent-exemption analysis (counsel) | regulatory-docs.md |
| REG-08 | Medium | partial | French site identity / terms / consumer layer missing. Sprint 7 DOCS: `/mentions-legales` field checklist (éditeur, forme/capital, adresse, contact, immatriculation, directeur de publication, hébergeur complet) with nothing invented; remainder: owner supplies identity/hosting details, counsel confirms LCEN paragraph | regulatory-docs.md |
| REG-09 | Medium | deferred | MiCA/AMF crypto context: catalogue + signals today; services would change everything. Sprint 7 DOCS slice: MiCA/AMF non-authorisation label (EN+FR, `legal-labelling.md` §3) on `/terms` + `/mentions-legales` — no PSCA/CASP authorisation, not AMF approved/supervised, no custody/exchange/transfer/order/advice service; proposed deferred→partial at integration after G5; remainder: crypto-tab UI placement (UI slice), REG-01 advice-limb classification | regulatory-docs.md |
| REG-10 | Critical | deferred | Automated trading: correctly absent; enabling it is a new regulated product, not a feature flag | regulatory-docs.md |
| REG-11 | Medium | deferred | AI transparency & model-provider terms (DeepSeek/Jev). Sprint 7 DOCS slice: AI Act Article 50 labelling register (`legal-labelling.md` §2, applies 2 Aug 2026, Art 50(2) transition ended 2 Dec 2026), point-of-display AI labels verified in `AiPanel`/`Dashboard`, no human-review or compliance claim; proposed deferred→partial at integration after G5; remainder: provider/deployer + machine-readable-mark classification, provider terms check (counsel) | regulatory-docs.md |
| REG-12 | Medium | deferred | Tax: flags only (no advice) | regulatory-docs.md |
| REG-13 | Low | deferred | SEC EDGAR: right source, wrong identity, no rate budget | regulatory-docs.md |
| REG-14 | Medium | partial | Open-source / IP inventory: no licence for own code, no SBOM/notices file | regulatory-docs.md |
| REG-15 | Medium | deferred | Financial promotion / performance presentation. Sprint 7 DOCS: prohibited-claims list in `legal-labelling.md` §6 (no AMF/MiCA/AI-Act compliance, guarantee or win claims; edge = 0, research mode); remainder: promotion review with REG-01 (counsel) | regulatory-docs.md |
| RISK-01 | — | partial | Kill-switch and limits are per-instance, global across users, and reset on cold start | finance-execution-risk.md |
| RISK-02 | — | partial | Stop/target are recorded but not acted on (daily loss, max-position-% and aggregate exposure are enforced since 2026-12-25) | finance-execution-risk.md |
| RISK-03 | — | fixed | Scan gate can pass on 30 bars labelled "12m momentum / above 200-day average"; unadjusted closes; no liquidity/volatility gate | finance-execution-risk.md |
| RISK-04 | — | fixed | Risk input validation: NaN limit fails open; silent-ignore updates; type coercion | finance-execution-risk.md |
| RISK-05 | — | partial | Fail-closed gaps: ephemeral ledger still allows BUY; downgrade leaves counterfactuals claiming BUY cohorts | finance-execution-risk.md |
| RISK-06 | — | partial | Concentration, correlation and regime risk absent from the gate set. Sprint 5 slice: deterministic fail-closed assessor `src/lib/risk-concentration.ts` + tests; Sprint 6: date-axis gap bounds + no caller-string echo + prototype-key limits; remainder: wire into decision gate with real positions/returns, calibrate limits | finance-execution-risk.md |
| SEC-01 | High | partial | Any connected eToro user is a global operator (no owner authorization) | security.md |
| SEC-02 | High | partial | Kill-switch and risk config are ephemeral per-instance; cold start silently re-enables trading | security.md |
| SEC-03 | High | deferred | eToro scopes over-granted in portal; unused personal API keys invited | security.md |
| SEC-04 | High | partial | Unauthenticated evidence poisoning + duplicate financial-effect records | security.md |
| SEC-05 | Medium | partial | Rate limiting is partial, per-instance and IP-spoofable; expensive routes unlimited | security.md |
| SEC-06 | Medium | fixed | CSRF defence is SameSite=Lax alone; no Origin/token/content-type check | security.md |
| SEC-07 | Medium | partial | Prompt injection via headlines; Jev instructions in user role; unbounded untrusted context | security.md |
| SEC-08 | Medium | partial | Public information disclosure: activity, paper trades, risk, config, instance metadata; cacheable sensitive GETs. **Explicitly accepted exposure:** `GET /api/status` and `GET /api/risk` publicly expose kill-switch state/reason, limits and risk durability (read-only, no account data; the guest UI polls them) — accepted 2026-12-13, revisit if the owner wants them operator-gated (that would change the guest Risk page). Activity/stream/paper detail are operator-gated | security.md |
| SEC-09 | Medium | fixed | Raw eToro portfolio returned to browser and rendered | security.md |
| SEC-10 | Low | partial | Session/OIDC hardening gaps (nonce, cookie prefix, key management, revocation) | security.md |
| SEC-11 | Low | partial | CSP enforced policy is minimal; Report-Only has `unsafe-inline` and no reporting endpoint | security.md |
| SEC-12 | Low | partial | Error/observability hygiene: `String(e)` to clients, no durable audit, sensitive-ish global state | security.md |
| SEC-13 | Low | deferred | Input validation / injection residuals (mostly sound) | security.md |
| SEC-14 | Medium | partial | Supply chain: lockfile present, but no CI/audit/SBOM/provenance in staging | security.md |
| UX-01 | — | fixed | Orb shows hardcoded catalogue counts before data loads and on scan error | ui-ux.md |
| UX-02 | — | partial | Scan sample framed against the full catalogue; momentum windows and price times hidden | ui-ux.md |
| UX-03 | — | partial | Portfolio money is hardcoded USD; allocation denominator is not account value; position numbers unitless | ui-ux.md |
| UX-04 | — | fixed | Decide page first paint names the wrong symbol; two competing ticker inputs; typing navigates | ui-ux.md |
| UX-05 | — | partial | Chart has no data-table alternative; change/EMA/volume definitions and currency are inferred | ui-ux.md |
| UX-06 | — | partial | AI verdict lacks timestamp, probability definition, and gate values; raw machine verdicts leak | ui-ux.md |
| UX-07 | — | fixed | Markets table invents 0.00% for missing returns, assumes trend, sorts price across currencies | ui-ux.md |
| UX-08 | — | deferred | Momentum bars and strategy scores: unlabelled scale, direction by colour, rubric-free score | ui-ux.md |
| UX-09 | — | partial | Evidence: as-of never shown, denominators missing, guest permission buttons enabled | ui-ux.md |
| UX-10 | — | deferred | News sentiment score has no scale; total vs shown conflated; source names raw | ui-ux.md |
| UX-11 | — | partial | Paper ticket: amount validation, sell semantics, confirm copy, result state | ui-ux.md |
| UX-12 | — | deferred | Auth journey: connected account vs selected account can disagree; no disconnect confirm; expiry is time-only | ui-ux.md |
| UX-13 | — | deferred | Header badge overload and sticky height on mobile; focus can hide under chrome | ui-ux.md |
| UX-14 | — | partial | Contrast failures: light focus ring/accent, stale-warning amber, dark destructive button, input borders | ui-ux.md |
| UX-15 | — | partial | Focus visibility and target sizes inconsistent outside Button primitive. Sprint 6: UniverseBrowser select/region focus rings; remainder: 44px targets + other components | ui-ux.md |
| UX-16 | — | partial | Loading/stale/offline/refetch states: no offline handling, silent background refresh, uneven announcements | ui-ux.md |
| UX-17 | — | deferred | Error/empty/permission consistency and the default 404 | ui-ux.md |
| UX-18 | — | partial | Tables/allocation: no captions etc. Sprint 6: UniverseBrowser sr-only caption + ringed scroll region; remainder: other tables/visuals | ui-ux.md |
| UX-19 | — | deferred | Time, locale and number-format inconsistency | ui-ux.md |
| UX-20 | — | partial | Unslop residue: uppercase tracked labels, pill-badge stacks, repeated disclaimers, logo, Inter default | ui-ux.md |
| UX-21 | — | deferred | Copy overclaims at the edges | ui-ux.md |
| UX-22 | — | deferred | Risk controls: no confirm on re-enabling, undefined limits, truncated audit log | ui-ux.md |
| UX-23 | — | deferred | Information architecture and help: Decide defaults to USO, Risk demoted on mobile, no glossary | ui-ux.md |
| UX-24 | — | deferred | Viewport behaviour 360–1920 (CSS inspection; screenshots UNVERIFIED) | ui-ux.md |
| REL-01 | Critical | deferred | Ephemeral ledger is the live evidence store | reliability-perf.md |
| REL-02 | Critical | partial | Safety state (kill-switch, max position) is per-instance memory | reliability-perf.md |
| REL-03 | High | partial | No idempotency on decision or paper-trade writes | reliability-perf.md |
| REL-04 | High | partial | Provider failure handling is fail-closed but has no backoff/circuit-breaker, and uncached failures amplify load | reliability-perf.md |
| REL-05 | High | partial | No price-staleness gate | reliability-perf.md |
| REL-06 | High | partial | Backup/restore is manual export only; no restore path | reliability-perf.md |
| REL-07 | High | partial | Cron surface is unauthenticated-by-default and unmonitored | reliability-perf.md |
| REL-08 | Medium | deferred | Restart recovery is "start empty" for everything except (future) ledger | reliability-perf.md |
| REL-09 | Medium | partial | Corrupt-row skipping in Redis reads hides evidence loss | reliability-perf.md |
| REL-10 | Medium | deferred | Single points of failure inventory | reliability-perf.md |
| PERF-01 | Medium | deferred | Polling cadence multiplies platform latency and function invocations | reliability-perf.md |
| PERF-02 | Medium | deferred | History MAX payload is 401 KB gz and duplicates series | reliability-perf.md |
| PERF-03 | Low | deferred | Initial bundle 211 KB gz incl. 41 KB polyfills | reliability-perf.md |
| PERF-04 | Medium | deferred | Scan fan-out: 160 Yahoo calls at concurrency 16, 5-min per-instance cache | reliability-perf.md |
| PERF-05 | Medium | deferred | Decision latency budget is implicit and large | reliability-perf.md |
| PERF-06 | Medium | deferred | No field performance data | reliability-perf.md |
| PERF-07 | High | partial | Cost gate structurally excludes most of the universe (≈35 bps EUR company passes, ≈185 bps USD company / ≈380 bps crypto fail at €1,000): fee schedule unverified, BUY-eligible subset unpublished. Shipped slice: €1,000 measurement vs paper amount shown side by side, schedule versioned and labelled unverified everywhere; Sprint 5: `cost-eligibility.ts` summary wired into `/api/universe` (catalogue has no currency, so eligible=0/currency_unknown honestly); remainder: join currency source, verify schedule against eToro FR | reliability-perf.md |
| PERF-08 | Medium | partial | No spend guardrails. Shipped slice: per-instance `AI_DAILY_CALL_CAP` (unset 200, `0` = none, invalid fails closed, 2-call headroom enforced); remainder: durable cross-instance budget + 80% alert | reliability-perf.md |
| OBS-01 | High | partial | No structured logs / correlation IDs: a user-reported failure cannot be traced across provider legs. Shipped slice: structured redacting log helper (secret/PII keys incl. `code`/`verifier`/`nonce`/`sub`/`pin`/`otp` redacted segment-aware, event name scrubbed, correlation id sanitised in every line), sanitised inbound correlation ids echoed by `/api/status`, and one structured `status.checked` log line carrying that id; remainder: adopt correlation ids + structured logs across all routes/provider legs, durable audit/log retention | reliability-perf.md |
| OBS-02 | Medium | partial | Decision reconstruction good in the ledger, incomplete outside it. Shipped slice: provider `ai_usage` recorded per row alongside model/prompt versions and hashes; Sprint 5: `decision-trace.ts` sanitised build/request/leg trace + build info in `/api/status`; Sprint 6: sanitised trace recorded per decision row (gate legs, status only) + backup validation; remainder: leg latencies wired | reliability-perf.md |
| OBS-03 | High | partial | Health ≠ readiness; no freshness/alerting (ephemeral ledger, cron miss, provider 429, stale prices, spend page nobody). `/api/status` exposes risk durability, but nothing alerts on it. Shipped slice: `/api/status` separates health from readiness (configuration booleans + stable blocker/degraded codes, no price-freshness claim) and exposes an alert-evaluation summary (counts + stable codes only, from the same booleans); remainder: alert delivery/paging, provider-error/staleness and AI-cap counters wired into evaluation, freshness alerting | reliability-perf.md |
| OBS-04 | Medium | partial | No runbooks. Shipped slice: `experiments-adrs-runbooks.md` (kill-switch/risk unavailable, ledger ephemeral, AI spend spike, secret rotation, provider outage, rollback); remainder: provider-outage matrix, eToro scope/token incident, game-day walkthrough | reliability-perf.md |
| OBS-05 | Medium | partial | Client errors invisible: error boundaries exist, no reporting/beacon | reliability-perf.md |
| TEST-01 | High | partial | No coverage measurement; route handlers and components untested. Shipped slice: `scripts/ztt20.test.ts` regression tests over guards/risk-store/ledger with fake fetch/store; remainder: coverage floor, true route-handler and component tests | reliability-perf.md |
| TEST-02 | High | partial | No e2e / a11y / visual tests. Sprint 5 slice: static label/a11y regression tests `scripts/a11y-labels-sprint5.test.ts`; remainder: browser e2e/axe/visual | reliability-perf.md |
| TEST-03 | Medium | deferred | No property/mutation/fuzz testing of parsers and gates | reliability-perf.md |
| TEST-04 | High | deferred | CI does not gate the Next.js app; 4 pre-existing legacy failures train ignoring red (blocked on GitHub `workflows` permission) | reliability-perf.md |
| TEST-05 | Medium | deferred | No contract tests against provider shapes (Yahoo/SEC/RSS/eToro/AI) | reliability-perf.md |
| TEST-06 | Low | deferred | Smoke is shallow and manual (read-only by design, but unscheduled; no ledger-mode assertion, no alerting) | reliability-perf.md |


Sprint 3 (2026-12-14, XQC-SWARM 4 slices, effective model Muse Spark):
pre-registered evidence bar + trial registry (QUANT-12/13, DOC-11, AI-09
partial; n=785 unadjusted / 2,369 Bonferroni over 877, legacy n=50
descriptive only, EXP-1/2 window predates registration so cannot claim,
cost-schedule verification a hard blocker, registry not yet persisted/wired);
correlation IDs + alert evaluation in status (OBS-01/03, AUTO-12 partial;
no alert delivery, provider/AI counters unwired); ledger backup envelope
with checksum + restore dry-run plan (REL-06, ARCH-04 partial; no apply
endpoint, no scheduled/off-site backup, export caps still truncate);
eToro portfolio sanitiser (SEC-09 fixed), OIDC nonce generated/sent/validated
when echoed (SEC-10, REG-02 partial; absent-claim accepted until live echo
verified, scopes/rotation owner action), SEC-13 residuals in callback/etoro.
First independent review BLOCKED; P1 fixes applied (evidence-bar
materiality ≥ 0.05R + 877 floor, ledger backup, eToro sanitiser);
second BLOCK (registry reorder) fixed; final re-review APPROVE WITH FIXES (docs-only), G5 passed for Sprint 3.
Tests 157 -> 223 at integration (typecheck/build pass, lint 1 pre-existing warning).

Sprint 4 (2026-12-14, XQC-SWARM 4 slices, effective model Muse Spark):
marking anti-starvation + dead-letter reporting (AUTO-06/EXE-04 partial;
no persistent attempt state, read-window truncation flagged not eliminated);
CSP Report-Only reporting endpoint + deterministic CycloneDX SBOM generator
(SEC-11/SEC-14/REG-14 deferred→partial; enforced CSP still minimal, no CI/
provenance/committed SBOM/own-code licence); news integrity dedupe/staleness/
word-boundary sentiment wired into /api/news + decision gate detail + NewsFeed
(AI-11 deferred→partial; QUANT-06 stays deferred — keyword veto still has no
measured edge); client-error beacon with sanitised bounded reports + evidence
as-of/denominators/offline-stale panel states (OBS-05/UX-09/UX-16
deferred→partial; log-only, guest permission buttons and other panels remain).
Tests 223 -> 282 at integration. Strategy validity still 0, research mode;
G2 not passed, G3 harness not passed, G4 BLOCKED_PENDING_OBSERVATION.
Owner blockers unchanged: CRON_SECRET, Upstash/KV, OWNER_ETORO_SUB, eToro
scopes/rotation, legal REG-01/03/04, paid data.

Sprint 7 plan (2026-12-14, XQC-SWARM, effective model Muse Spark;
DOCS slice only — coordinator integrates counts/scores, G5 review and
G6 owner approval still required before any production merge):
legal labelling slice shipped as docs/copy only — new canonical
register `docs/ztt-2.0/legal-labelling.md` (AI Act Article 50
transparency labelling, applies 2 Aug 2026, Art 50(2) marking
transition ended 2 Dec 2026; MiCA/AMF non-authorisation labelling,
PSAN transition ended 1 Jul 2026, no PSCA/CASP authorisation and not
AMF approved/supervised; approved EN/FR label text; prohibited
claims), `/privacy` expanded (tracker inventory REG-07, AI processing,
third parties), `/terms` expanded (AI-generated votes, no human
review, MiCA/AMF label, no measured edge), `/mentions-legales`
identity-field checklist with nothing invented (REG-08), README
pointers. No logic, API, UI-component or test files touched by this
slice. Proposed status moves at integration after G5 only: REG-07,
REG-09, REG-11 deferred→partial; REG-01/03/04/06/08/15 stay partial,
REG-10/12/13 stay deferred; this slice claims no count or score
change. Remainder in order: owner publisher identity + hosting
details; counsel classification (REG-01 advice/recommendation incl.
MiCA advice limb, AI Act provider/deployer + Art 50(2)
machine-readable marking, GDPR controller/processor/transfer/
retention, LCEN paragraph, cookie consent exemption); UI slice for
the MiCA/AMF sentence on the crypto tab + AI-output surface audit
(unslop); static label tests once counsel freezes copy; only then
consider removing draft banners. Strategy validity still 0, research
mode; G2/G3 not passed, G4 BLOCKED_PENDING_OBSERVATION. Owner
blockers unchanged: CRON_SECRET, Upstash/KV, OWNER_ETORO_SUB, eToro
scopes/rotation, legal REG-01/03/04, paid data.
