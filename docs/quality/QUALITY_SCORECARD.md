# Quality Scorecard — v0.2 (updated 2026-12-10)

**v0.2 method change (V2 mission §6): the official score is now criterion-level.**
`docs/quality/RUBRIC.json` defines weighted criteria with evidence states
(PASS/PARTIAL/FAIL/UNVERIFIED/BLOCKED/NA) and is scored reproducibly by:

```
python tools/quality_score.py docs/quality/RUBRIC.json
```

**Rubric v1 result (2026-12-10): research platform 54.5/100, target platform 55.0/100
over the seeded domains, lowest = testing 30.0 — and the binary safety gate reads
BLOCKED on five criteria:** SG-06 (risk budget enforced at the order boundary —
unverified), EX-02 (duplicate-order race tests), SE-02 (NR1 plaintext token), NW-04
(news injection resistance), AE-04 (provider-failure degradation). **The 81.2 figure
below is the generous domain-level v0.1 view retained for continuity; the rubric
supersedes it as the official measure.** Weights are frozen at v1; criterion set
grows per sprint (29 domains not yet seeded — reported UNVERIFIED, never scored).

**2026-12-25:** SG-06 moves from UNVERIFIED to PARTIAL (the demo pilot now asks
the risk budget before each order, and so does the owner's
local, untracked `place_and_close.py`; not yet run
against a real demo terminal). Aggregate 56.0. The safety gate still
reads BLOCKED on the same five criteria.

## What the criterion pass corrected

- Testing 90 → 30: test *count* is not test *effectiveness*; mutation/differential
  evidence is absent (TS-02/TS-03).
- News intelligence 45/68 → 60: disciplined statistics (NW-01/02 PASS) but
  credibility/dedup/injection absent (NW-03/04).
- New FAIL criteria are created, not discovered: SE-02 (NR1), SE-04 (NR2 — closed
  same day), AE-03 (NR6 render-guard).

## Closed during the criterion pass

- NR2: scan token → 256-bit OS CSPRNG (cargo 90/90).
- Desk CLS 0.4522 → 0.0652 via the fixed five-role mesh (contract change documented
  in the updated regression tests); full viewport audit re-run clean 56/56.
- Browser verification harness preserved in-repo: `dashboard/tests/browser/`
  (audit_viewports.py, contrast_probe.py, README) — session-temp scripts no longer
  acceptable evidence.

---

# v0.1 domain-level baseline (retained for continuity; superseded by the rubric)

*Updated 2026-12-10 after the repository inventory landed
(`docs/audit/REPOSITORY_INVENTORY_2026-12-10.md`) and the findings register was
built (`docs/audit/FINDINGS_REGISTER.md`).*

**Status: BASELINE, not a completion claim.** The mission gate is ≥95/100 in every
applicable domain with evidence. This v0.1 re-scores v0 after the full repository
inventory landed (`docs/audit/REPOSITORY_INVENTORY_2026-12-10.md`) and the findings
register was built (`docs/audit/FINDINGS_REGISTER.md`).

Evidence classes: (E1) executed locally — 1,901 Python tests green in 33s, 45/45
dashboard node tests, 56/56 browser-audit runs; (E2) verified by reading code/CI;
(E3) documented in reviewed docs; (E4) new — path-and-line-cited inventory findings.
Scores are defensible from these classes only; **no score was awarded for planned or
unverified work.** v0.1 limitation: domain-level aggregate weights (sum = 100);
per-criterion weights arrive in v1.

## Baseline by domain (v0 → v0.1 where evidence changed)

| # | Domain | Wt | Score | Evidence | Lowest unmet criterion |
|---|--------|----|-------|----------|------------------------|
| 1 | Architecture | 3 | 78→**82** | E4 — clean module boundaries, deliberate no-IPC file-tailing design, zero TODO debt (tracked in audit/ADRs) | dependency-direction formal review |
| 2 | Code quality & maintainability | 4 | **85** | E1/E2/E4 — pyright blocking (2 carve-outs noted NR5), ruff, 1,901 tests | repo-wide ruff-format coverage (legacy exclusions by design) |
| 3 | Backend & APIs | 3 | 80→**84** | E4 — scan CAS 409, 429 debounce, honest outcome via ledger byte-length, Sec-Fetch-Site guard, bounded logs | rate-limiting audit beyond scan endpoint |
| 4 | Database & data integrity | 3 | **82** | E4 — HMAC chains, atomic anchors, sqlite retention (KEEP=5000) + redaction; unbounded artifacts logged as NR3 | independent off-machine anchor on owner infra (N6) |
| 5 | Frontend engineering | 3 | **88** | E1 — 45/45 tests, 0 console errors, regression guards | none material this v0 |
| 6 | UI/UX & visual design | 3 | **85** | E1/E3 — 27-lane rubric round, DESIGN_SYSTEM.md, residuals documented | lane-by-lane re-score post-redesign |
| 7 | Responsiveness & accessibility | 3 | **85** | E1 — 7 widths, AA contrast both themes, keyboard/dialog/tab contracts | screen-reader manual verification (no AT in env) |
| 8 | Charts & diagrams | 2 | **80** | E1 — theme-aware charts, aria text alternatives, containLabel | archify architecture map vs current code |
| 9 | Market data intelligence | 3 | 75→**76** | E4 — single fetch path, closed-bar discipline, self-calibrated broker offset, fail-closed stale probes | independent feed crosscheck (N5/2.5) |
| 10 | News & event intelligence | 2 | 45→**68** | E4 — `news_edge.py`: RSS join, (stance,horizon) cells, permutation null + stationary bootstrap CI, Bonferroni comparison, signed trial ledger, verdict vocabulary limited to "no evidence"/"candidate" | source-credibility tiers, dedup/novelty, injection-resistance tests (E4 gaps) |
| 11 | Quant research methodology | 4 | 82→**83** | E4 — seed locked [19], permutations locked [1000], t-gate with negative-expectancy refusal, gate-calibration tests, LEGACY quarantine | content-derived seed (N1 step 2) |
| 12 | Trading strategy implementation | 3 | 78→**82** | E4 — StrategySpec contracts, registry quarantine, **exit policy imported from the supervisor so backtest == live exits** | volatility-targeted sizing (Phase-5 gate) |
| 13 | Backtesting integrity | 4 | 75→**76** | E4 — cm-v1 zero-cost impossible, cost-stress grid, permutation null required; `data_hash` prices artifact not raw bars (N2 residue) | untouched evaluation set (N4 residue) |
| 14 | Financial calculation accuracy | 4 | 84→**85** | E4 — validation_crosscheck + leakage_audit adopted, boundary fixtures, R-sign/stop-quantization property tests | symmetric commission/swap on gate path (N5 residue) |
| 15 | Portfolio management | 3 | **80** | E4 — position_manager 95% floor, class heat, gap stress ×3, margin level | volatility-targeted sizing (Phase-5 gate) |
| 16 | Financial risk management | 5 | 86→**87** | E4 — risk_budget fail-closed on unknown book (N12 closed), kill switch, daily caps, consent gates, demo preflight fail-closed on unset login pin | external alerting on budget breach (N11) |
| 17 | Trading execution | 3 | 78→**80** | E4 — demo pilot caps in code incl. HARD_MAX_OPEN invariant, refusal to auto-confirm approval-gated calls, bridge consent policy replayed | bridge conformance suite (N9) |
| 18 | Autonomous trading controls | 3 | 85→**88** | E4 — supervisor not schedulable until live trade exists, `--apply` needs shell env, digest model read-only | signed release path (N9/3.4) |
| 19 | Agent architecture | 3 | 80→**82** | E4 — four desk roles, provider caps (90s/256KB), pinned model alias drift proven, token accounting | provider-failure fallback audit |
| 20 | Agent intelligence & evaluation | 3 | 62→**74** | E4 — numeric-grounding guard with citation tests, JEV typed questions + probabilities, rejection journal, policy-switched decision layer | calibration/Brier evals, injection-resistance sets, render-guard evasion (NR6) |
| 21 | Persistent memory | 3 | 75→**77** | E4 — episodic+decision memory strong (chains, registries, journals, sqlite w/ redaction+retention) | semantic/procedural memory spec (E5) |
| 22 | Continuous learning & self-evolution | 3 | 70→**74** | E4 — `selfimprove.py` purged walk-forward promotion w/ MIN_TRADES=30 + green-day guard; forward power analysis | daily intelligence report cycle (E6) |
| 23 | Automations & hooks | 3 | 82→**83** | E4 — Task-Scheduler launchers, OS locks everywhere, keep_awake, 5MiB rotation, backup_market_watch | scheduler ground truth on owner machine (NR4) |
| 24 | External integrations | 2 | **72** | E4 — bridge consent gate replayed by policy_check; **`.mcp.json` plaintext shared bearer token (NR1)** | bridge version pinning/attestation (N9) |
| 25 | Cybersecurity & zero-trust | 5 | 74→**76** | E4 — SECURITY.md threat model exists, CSRF+Sec-Fetch implemented, identifier guards, desk redaction; RandomState token noted (NR2) | `--require-hashes`, SAST/secret scanning, CSP/axe/ZAP (N9/N10 residue) |
| 26 | Performance & resource efficiency | 2 | **75** | E1/E4 — LCP 0.56–0.70s, CLS documented, LTTB ring buffers, bounded tails | API/scan latency budgets (E8) |
| 27 | Reliability & resilience | 3 | **80** | E4 — deadman external-failure-domain checks, refuse-on-corrupt chain, restore tests | RPO/RTO drill evidence + automated off-box backup (N6/N11) |
| 28 | Observability | 3 | 68→**70** | E4 — audit.jsonl never-raises, server-derived alert rail (absence ≠ 0), deadman CLI | structured metrics/tracing, SLO tables (N11) |
| 29 | Testing & verification | 4 | **90** | E1/E4 — 1,901+71+45 green, 89%+ branch floors, 15 per-module floors, 3,000-case property test | mutation testing, differential replay CI status |
| 30 | CI/CD & deployment | 3 | **88** | E2 — 3-job matrix CI, SHA-pinned actions, pyright/ruff/coverage/pip-audit/cargo-audit/build check | `--require-hashes`, SBOM, signed releases (N9) |
| 31 | Documentation & reproducibility | 3 | 86→**87** | E2/E4 — check_docs mechanical agreement, ADRs 0001–0003, full docs map; planning set synced | MODEL-RISK.md, security.txt (N13 residue) |
| 32 | Operational & compliance boundaries | 2 | 75→**77** | E4 — ACCOUNT_CONTRACT ("real-money orders — never"), DISCLAIMER, demo-only everywhere | legal/compliance review (owner-gated, E11) |

## Aggregate

- **Weighted aggregate: ≈ 78.9 → 81.2 / 100**
- **Lowest applicable domain: #10 News & event intelligence — 68/100** (was 45; the
  inventory found a disciplined implementation whose gaps are now precise:
  credibility tiers, dedup/novelty, injection tests)
- Next-lowest: #28 Observability 70, #20 Agent evaluation 74, #22 Learning 74
- **Mission gate (every domain ≥95): NOT MET.** Path to the gate runs through the
  findings register (N1-step2, N4/N5/N6/N9/N10/N11 residues, NR1–NR6) and the gated
  new-capability epics (E4 news hardening, E6 daily cycle, E7 evals).

## Interpretation guardrails

- Scores moved **only** where the inventory produced path-cited evidence; the three
  largest gains (news +23, agent evaluation +12, learning +4) reflect found
  implementations, not generosity.
- Safety-critical gates are binary and cannot be bought by high scores elsewhere:
  no live trading, no gate relaxation, no autonomous limit increases — verified
  absent from the code paths this session (live-server refusal, kill switch, consent
  gates, demo-only preflight fail-closed on unset login pin).
- Trading profitability is **not** part of this score and is not claimed. The forward
  evidence lane (E3) is the only legitimate path to any performance claim.
- v1 of this scorecard will add per-criterion weights and fold in the disposition of
  findings NR1–NR6 as they close.
