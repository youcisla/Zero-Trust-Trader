# Progress ledger

Companion to `MASTER_PLAN.md`. Newest entries first. The live agent to-do state also
mirrors this file (claude-mem work state list `ztt-ui-transformation` → superseded by
`ztt-institutional-transformation`).

**Standing documentation rule (owner directive, 2026-12-09): progress is always
documented in the markdown files.** Every work package updates the relevant docs
before it is considered done: `docs/planning/PROGRESS.md` after each work package;
`docs/quality/QUALITY_SCORECARD.md` whenever a domain's evidence changes;
`docs/planning/MASTER_PLAN.md` when scope/status shifts; findings and evidence in
`docs/audit/`; research decisions in `docs/research/`. A work package without its
documentation update is incomplete.

## 2026-12-25 — BUY reachability, pilot safety, company figures

- **BUY was reachable for 1 of 877 symbols (AI.PA).** USD instruments cost an
  estimated 165–185 bps against the 150 bps limit (150 of them currency
  conversion), and euro shares lack company figures. The limit is unchanged.
  42 euro-listed ETFs were added (owner decision, 2026-12-25), one per
  exposure, each with two years of EUR bars on Yahoo. On 2026-12-25, 23 of
  them cleared the price and news checks. Catalogue: 919.
- `demo_pilot.py` now obeys the kill switch and the account risk budget, and
  handles a silent bridge, a lost order answer and R after a trailed stop.
- The company gate requires one currency, one balance-sheet date and figures
  under 550 days old. It previously accepted Dover's 2009 liabilities. It now
  also reads IFRS filers, and 16 European listings are mapped to their SEC
  filings. SAP.DE and QIA.DE pass on them, so with AI.PA three euro shares can
  reach BUY. filings.xbrl.org (ESEF) did not answer from the owner's PC.
- A risk veto on the final recheck is no longer recorded as an AI refusal (EXP-1).
- `scripts/decision-invariants.test.ts` runs the real decision handler over
  1,500 generated worlds.
- Practice sells now close the owner's oldest open buys and record a net result.
  Sells already in a journal keep their old meaning, so its hash chain still
  replays. The daily loss limit is a decision gate and blocks practice buys. It
  counts results closed today and today's moves on open positions, as a share of
  a €1,000 practice account, and refuses when any part is unknown.
- **Open:** the practice journal holds 500 records in total; about 50 catalogue symbols return no recent Yahoo prices; an outcome whose
  entry or exit date has no ACWI bar (a US holiday) is deferred indefinitely and
  counts toward the 10% unresolved cap, which matters for euro listings.

## 2026-12-10 (later) — V2 adversarial re-audit: challenge pass + first fixes

**Independent challenge of prior claims (all re-verified in source, corrections
recorded in `docs/audit/FINDINGS_REGISTER.md`):**

- Entry-order paths exist in-repo for demo-gated modes (bridge `place_order` at
  demo_pilot.py:862, place_and_close.py:170); the supervisor's direct
  `mt5.order_send` calls are close-only + stop-modify. **Two execution channels**
  now explicit (ADR 0004).
- Authoritative trials: **257,810** (chain ok, 1,076 signed rows; legacy 2,205;
  research 4, promoted 0) — the archived ~254,585 figure is stale.
- `selfimprove.py` confirmed evaluator-injected only — no wired real evaluator.
- v0.1 scores challenged: criterion-level rubric (`docs/quality/RUBRIC.json` +
  `tools/quality_score.py`) yields **research 54.5 / target 55.0** over seeded
  domains, lowest testing 30.0 — v0.1's 81.2 was generous; the rubric is now the
  official measure. **Safety gate BLOCKED** on SG-06, EX-02, SE-02, NW-04, AE-04.

**Implemented this pass (runtime changes, verified):**

- **NR2 closed:** scan token = 256-bit OS CSPRNG (`getrandom::fill`); fail-to-start
  on entropy failure; constant-time compare unchanged. cargo test **90/90**.
- **Desk CLS 0.4522 → 0.0652:** `deskGraph` now renders the fixed five-role mesh
  (absence as a visibly-absent node; edges never touch absent roles — no invented
  facts). Regression tests updated to the new contract (45/45). Full viewport audit
  re-run via the durable harness: **56/56 clean, 0 horiz/0 console/0 pageerr**.
- **Browser harness preserved in-repo:** `dashboard/tests/browser/`
  (audit_viewports.py, contrast_probe.py, README with evidence convention).
- **ADR 0004** — six operating modes with authority boundaries; real-money autonomy
  prohibited; mode-5 unattended activation owner-gated.
- **NR1 investigated:** `.mcp.json` untracked, gitignored, no git history (never
  committed); scope = local-disk plaintext, shared by both local MCP servers;
  rotation steps documented for the owner; values never printed.
- New observation **NR7** (P3): suite-vs-live-dashboard race suspected in one
  combined run; isolated reruns 1,901/1,901 OK twice.

**Verification commands:** `python tools/run_tests.py --annotate` (1,901 OK) ·
`node --test dashboard/tests/ui.test.cjs` (45/45) · `cargo test --locked` (90/90) ·
`python tools/quality_score.py docs/quality/RUBRIC.json` ·
`python dashboard/tests/browser/audit_viewports.py http://127.0.0.1:8793`.

**Next (sprint 2, ordered by the rubric's BLOCKED safety items):** SG-06 risk-budget
enforcement at the order boundary (wire `risk_budget.check` into the demo order path
with a test) · EX-02 duplicate-order race tests · NW-04 news injection-resistance
tests · AE-04 provider-failure degradation contract · SE-02 owner rotation · TS-02/03
mutation + differential evidence.

## 2026-12-10 — inventory landed, register built, scorecard re-scored

- **T1.1 done:** `docs/audit/REPOSITORY_INVENTORY_2026-12-10.md` — path+line-cited
  14-section inventory (31,827 LOC Python, 4,005 Rust, 117 test files, 3-job CI).
- **T1.5 done:** `docs/audit/FINDINGS_REGISTER.md` — N1–N15 dispositions verified in
  code (N2/N3/N8/N12 CLOSED; N14/N15 ADDRESSED; N1/N4/N5/N6/N9/N10/N11 PARTIAL with
  named residues) + six new findings NR1–NR6 (plaintext `.mcp.json` bearer token,
  RandomState scan token, unbounded artifacts, scheduler ground truth,
  place_and_close hardcoding, desk render-guard evasion surface).
- **T1.3 re-scored:** `docs/quality/QUALITY_SCORECARD.md` v0.1 — aggregate
  **78.9 → 81.2**; news intelligence 45→68 (news_edge.py found: permutation null +
  stationary bootstrap + Bonferroni comparison, disciplined verdict vocabulary);
  agent evaluation 62→74 (numeric-grounding guard, typed JEV); learning 70→74
  (selfimprove.py purged walk-forward promotion). **Gate still NOT met (lowest 68).**
- **MASTER_PLAN updated:** epic register refreshed; sprint 1 now has T1.6 (N1
  step-2 content-derived seed — next), T1.7 (scheduler ground truth), T1.8
  (`.mcp.json` token rotation).

## 2026-12-09 — mission kickoff (this session)

**Verified this session (evidence, not claims):**
- Python suite: **1,901 tests, all green, 33s** (`tools/run_tests.py --annotate`,
  sockets blocked, terminal stubbed).
- Dashboard: **45/45 node tests**; prior browser audit **56/56 runs clean** (8 routes ×
  7 widths; 0 horizontal scroll, 0 console/page errors, 0 undersized targets); both
  themes AA contrast; chart text alternatives + URL view state verified in DOM.
- Safety machinery exercised by the suite: kill-switch fail-closed, live-server
  refusal (`Pepperstone-Live is not a DEMO server`), daily loss caps, risk budget
  refusing on unknown risk, signed ledger chains + off-box anchors, maintenance and
  research locks, dead-man checks, purged walk-forward, cost-model gate refusals,
  parameter-plateau diagnostics, DRY-RUN default with caps printed at preflight.
- CI inventory: `.github/workflows/ci.yml` — 4-cell matrix, SHA-pinned actions,
  pyright, ruff, branch-coverage floors (89% aggregate, 90–95% money-path modules),
  pip-audit, cargo-audit, node tests, `tools/build_public.py --check`.
- Baseline docs created: `docs/planning/MASTER_PLAN.md`,
  `docs/quality/QUALITY_SCORECARD.md` (aggregate ≈78.9, lowest domain 45/100 —
  **gate not met, honestly recorded**), `docs/research/EXTERNAL_RESEARCH.md`.

**In flight:**
- T1.1 repository inventory (background discovery agent) → will land as
  `docs/audit/REPOSITORY_INVENTORY_2026-12-09.md`; feeds the N1–N15 disposition
  table and re-scores UNVERIFIED scorecard domains.
- T1.5/T1.6 disposition of Dec-4 findings → close cheapest P1 residuals with tests.

**Uncommitted-work note:** `demo_pilot.py`, `docs/forward/signals-0001.jsonl`,
`tests/test_demo_pilot.py` are the owner's uncommitted changes — untouched.
All new work also remains uncommitted on `main` per standing instruction.

**Blocked / owner-gated:** live trading (E11), paid data sources (E4), external
review engagement, any commit/branch operation.

## Continuation point for a fresh session

1. Read `docs/planning/MASTER_PLAN.md` + this file.
2. Collect the inventory report (docs/audit/REPOSITORY_INVENTORY_2026-12-09.md);
   build the N1–N15 disposition table from it.
3. Pick the highest-priority open P1 finding, close it with a regression test,
   run `tools/run_tests.py --annotate` + `node --test dashboard/tests/ui.test.cjs`.
4. Re-score the affected scorecard rows with cited evidence.
