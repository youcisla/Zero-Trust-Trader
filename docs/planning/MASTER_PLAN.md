# Master Implementation Plan — Zero-Trust Trader institutional transformation

Date: 2026-12-09 · Branch: `main` · Status: **v1 — baseline established, execution starting**

## 0. How this plan relates to what already exists

This plan does not supersede anything. It consolidates three layers:

1. **`docs/audit-2026-12-04.md`** — the standing quant-integrity audit (findings N1–N15,
   execution plan Phases 0–5, "definition of next level"). Its phases are the **critical
   path** for anything touching trading logic, gates, or evidence.
2. **Committed work since that audit** — git history shows Phase 0/1 items landed
   (`strategy_spec.py`, research ledger, spec verifier, forward-log signing, consent
   gates, coverage floors). Each epic below tracks the *current* disposition, verified
   by reading, not assumed.
3. **The new institutional mission** (2026-12-09) — adds domains the Dec-4 audit did not
   cover (market/news/regime intelligence, memory formalisation, continuous-learning
   cycles, agent evaluations). These enter as **gated epics**, not free-form features.

### Standing constraints (inherited, binding on every epic)

From `docs/audit-2026-12-04.md` §5 and the mission's non-negotiables:

- No live trading, no AutoTrading enablement, no size increase — ever, without the
  Phase-5 gate and an explicit owner decision.
- No relaxation of Bonferroni/permutation/t gates; no change to the permutation lock;
  no edit to `LEGACY_TRIALS`.
- No new strategy family, indicator, LLM agent, or dashboard write endpoint **except
  through the promotion protocol** (`docs/STRATEGY-PROMOTION.md`) with signed research
  records, power analysis, and licence/oracle gates for any external tool.
- External tools (including `je-suis-tm/quant-trading`, Apache-2.0) are candidates, not
  oracles: licence decision + known-answer cross-check before adoption; a green test
  suite upstream proves nothing here.
- Git: no force-push, no resets, no commits unless asked; uncommitted user work
  (`demo_pilot.py`, forward signals, their tests) is preserved untouched.

## 1. Epic register

Status legend: ✅ done+verified · 🟡 in progress · ⬜ open · 🔒 requires owner
authorization · first column = priority (P0 safety/integrity, P1 major, P2 quality,
P3 polish).

| ID | Pr | Epic | Scope | Status | Evidence / acceptance |
|----|----|------|-------|--------|------------------------|
| E1 | P0 | **Quant integrity** (Dec-4 Phases 0–2) | Seed/run-identity immutability, research registry, leakage audit, cost model, raw-data snapshots, validation oracle | 🟡 inventory-verified: N2/N3/N8/N12/N14/N15 closed; N1 step-1 closed (step-2 open), N4/N5/N6 partial — see `docs/audit/FINDINGS_REGISTER.md` | Each finding closes only with its named regression test; register tracks every row |
| E2 | P1 | **Execution & security boundary** (Dec-4 Phase 3) | Bridge conformance suite, external anchor + off-box backup, hash-locked deps/SBOM/SAST/secret scanning, signed releases, account-level risk budget, dashboard browser hardening, SLOs/dead-man alerting | 🟡 — dashboard CSRF/browser assurance closed (N10 partial); risk budget closed (N12); 3.1/3.2/3.3/3.4/3.7 + NR1/NR4 open | `docs/audit/FINDINGS_REGISTER.md` N9/N10/N11/NR1–NR5 |
| E3 | P1 | **Forward evidence** (Dec-4 Phase 4) | Pre-registered FORWARD-0001, append-only signed signal log, sequential monitoring, external reproduction | 🟡 running — spec frozen + `.ots`-timestamped, signals log live, power analysis in code; owner decision pending on demo orders | Phase 4 steps 1–6; negative results publishable |
| E4 | P2 | **Market & news intelligence** (mission §10) | Event schema with provenance/publication-time/dedup/credibility; regime classification (deterministic-first); **no** unverified-source trading influence | 🟡 exists in disciplined form — `news_edge.py` (permutation null + stationary bootstrap + Bonferroni comparison + trial ledger, verdict vocabulary limited to "no evidence"/"candidate"); gaps: credibility tiers, dedup/novelty, injection tests | Findings register NR6; acceptance = hardened schema + tests + ADR, zero gate coupling |
| E5 | P2 | **Memory architecture formalisation** (mission §11) | Episodic (ledger/forward log/desk history — exists), decision memory (spec-hash run identity — exists), semantic/procedural (docs + skill files) mapped onto one provenance spec | ⬜ — largely a documentation/contract task over existing stores; **no new database** | Every record carries source, timestamps, version, confidence; untrusted content can never become authoritative memory |
| E6 | P2 | **Continuous learning cycle** (mission §17) | Daily intelligence report over existing funnel/desk/forward outputs; champion–challenger via the existing promotion protocol; drift detection | 🟡 — `selfimprove.py` implements purged walk-forward promotion (MIN_TRADES=30, green-day guard); daily report formalisation open | Daily report artifact + drift metrics + one recorded promote/retire decision cycle |
| E7 | P2 | **Agent evaluations** (mission §18) | Eval sets for JEV/desk: grounding, abstention, injection resistance, structured-output validity; portable across providers | 🟡 — numeric-grounding guard with citation tests, JEV typed questions + probabilities, rejection journal exist; calibration/Brier + injection sets open (NR6) | Deterministic checks first; protected fixtures; Brier/calibration reporting on logged answers |
| E8 | P2 | **Observability & performance** (mission §23) | Dashboard perf done (LCP 0.56–0.70s, CLS ≤0.1 except desk 0.44 documented); extend to API latency, queue/scan durations, structured logs, dead-man alerting (overlaps E2/3.7) | 🟡 partial | SLOs written; drill evidence recorded |
| E9 | ✅ | **Frontend & product** (mission §13–15/19) | Full UI transformation, design system, responsive 320–2560, WCAG 2.2 AA (contrast/keyboard/focus/dialogs), chart aria, URL view state | ✅ done + verified | `docs/UI_UX_AUDIT.md`, `docs/DESIGN_SYSTEM.md`, `docs/UI_VALIDATION_REPORT.md`; 45/45 node tests; 56/56 browser-audit runs clean |
| E10 | P3 | **Documentation consolidation** (mission §27) | This planning set + quality scorecard; docs map from inventory; ADRs for new decisions | 🟡 started | Each epic closes with its doc + ADR |
| E11 | 🔒 | **Real-money gates** (Dec-4 Phase 5) | Owner-only: legal review, funded account, abort switch | 🔒 blocked by design | Phase-4 success + independent reproduction are preconditions |

## 2. Dependency-aware critical path

```
E1 (integrity) ──► E3 (forward evidence credibility) ──► E11 (real money, owner-gated)
   │                                    │
   └──► E2.3.5 (risk budget) ───────────┘
E4/E5/E6/E7 (intelligence/learning) depend on E1's provenance contracts
E9 done; E8 rides with E2.3.7; E10 continuous
```

Cosmetic and P3 work never delays E1/E2. The Dec-4 audit's own sequencing
(Phase 0 → 1 → 2 → 3 → 4 → gated 5) remains the authority for trading logic.

## 3. Sprint 1 (current) — concrete tasks

| Task | Epic | Acceptance | Status |
|------|------|-----------|--------|
| T1.1 Full-repository inventory (discovery agent) | E1/E10 | `docs/audit/REPOSITORY_INVENTORY_2026-12-10.md` — path+line-cited, 14 sections | ✅ done 2026-12-10 |
| T1.2 Canonical test baseline on this machine | E1 | 1,901/1,901 green in 33s (`tools/run_tests.py --annotate`) | ✅ done 2026-12-09 |
| T1.3 Quality scorecard with evidence refs | E10 | `docs/quality/QUALITY_SCORECARD.md` v0 → v0.1 (aggregate 78.9 → 81.2, lowest 68) | ✅ done 2026-12-10 |
| T1.4 External research study v0 (quant-trading) | E4/E10 | `docs/research/EXTERNAL_RESEARCH.md`: Apache-2.0, frictionless caveat, per-strategy dispositions | ✅ done 2026-12-09 |
| T1.5 Findings disposition register | E1 | `docs/audit/FINDINGS_REGISTER.md`: N1–N15 dispositions + new NR1–NR6, sprint ordering | ✅ done 2026-12-10 |
| T1.6 Close N1 step-2: content-derived permutation seed | E1 | Seed derived from data/spec hash per ADR 0001; regression test; gate-epoch note; suite green | **next** |
| T1.7 Scheduler ground truth (NR4) | E2/E8 | Enumerate actual Task-Scheduler entries; align `status.py` queries + docs | queued |
| T1.8 `.mcp.json` token rotation (NR1) | E2/E25 | Per-process or env-injected auth for both local MCP servers | queued |

## 4. What requires the owner (do not proceed without)

- Enabling live/AutoTrading, size changes, risk-limit changes (🔒 E11, §31).
- Paid or licensed data sources for news/market intelligence (E4).
- Any commit/branch operation — currently everything stays uncommitted on `main`
  per the standing instruction.
- Independent external review engagement (Phase 4 step 6).

## 5. Honest completion position

The mission's 95/100 all-domain gate is **not met and cannot be honestly claimed
this session**. Verified strengths exist (testing backbone, CI, UI/product, parts of
quant integrity); several domains are UNVERIFIED pending the inventory; E4/E6/E7 are
design-stage. Progress is tracked in `docs/quality/QUALITY_SCORECARD.md` and
`docs/planning/PROGRESS.md`; the live to-do ledger is in agent work state.
