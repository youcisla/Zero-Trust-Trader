# Findings Register

Every audit finding with its task, implementation evidence and final disposition.
Sources: `docs/audit-2026-12-04.md` (findings N1–N15), repository discovery
(`docs/audit/REPOSITORY_INVENTORY_2026-12-10.md`, new findings NR1–NR6).
Dispositions: **CLOSED** (fix verified in code + tests) · **PARTIAL** (some sub-items
landed, named residue remains) · **OPEN** · **ADDRESSED** (mitigation exists,
residual accepted/documented) · **OWNER** (requires owner action/authorization).
Updated: 2026-12-10.

## Findings N1–N15 (Dec-4 audit)

| ID | Finding | Priority | Disposition | Evidence |
|----|---------|----------|-------------|----------|
| N1 | `--seed` lets a failing candidate be re-run until it passes | P1 | **PARTIAL** — step-1 closed: seed locked `choices=[19]` + gate-immutability tests + ADR 0001. Residue: content-derived permutation seed (step 2) not implemented; seed still a CLI literal | tier3_deep.py:162–166; tests/test_gate_immutability.py; docs/adr/0001 |
| N2 | Run identity is caller-supplied UUID, not content hash | P1 | **CLOSED** — spec_hash + data_hash in every ledger row; trials priced by scan_id+hashes, merge-max; TRIALS_RECONCILED repairs. Residue (folded into N5/Phase-2): `data_hash` covers the Tier-2 artifact, not raw bar bytes | strategy_spec.py:36–62; trials_total.py:47–116; docs/adr/0001 |
| N3 | Research selection info outside the trial ledger | P1 | **CLOSED** — `research_ledger.py` HMAC chain, lock-serialised; research tools wrapped; ADR 0002 | research_ledger.py:36–70; docs/adr/0002 |
| N4 | No untouched evaluation set or forward-test contract | P1 | **PARTIAL** — FORWARD-0001 frozen + `.ots`-timestamped, forward log record/settle with strict validation, power analysis, selfimprove walk-forward. Residue: no held-out price series untouched by tuning | docs/forward/FORWARD-0001.json(.ots); forward_log.py:50–88; selfimprove.py |
| N5 | Cost model is a single current spread; execution reality unmeasured | P2 | **PARTIAL** — versioned cm-v1 (spread+slippage, zero-cost impossible), cost-stress grid. Residue: commission/swap refused on gate path (asymmetric null), no tick TCA, `trades.csv` fee-less | cost_model.py:42–47; tools/cost_stress.py |
| N6 | Ledger anchor not independent of the machine it protects | P2 | **PARTIAL** — anchor tool + off-box publish/verify exist; external publication schedule + restore drill not evidenced | tools/anchor_ledger.py; tests (anchor/chain suites) |
| N7 | Test strength uneven where money and gates live | P2 | **LARGELY CLOSED** — 89% branch floor + 15 per-file floors (money paths 95%), pyright blocking, 3,000-case supervisor property test. Residue: no mutation testing | .github/workflows/ci.yml:76–92; docs/COVERAGE.md |
| N8 | Removed/legacy strategies executable outside the matrix | P2 | **CLOSED** — registry quarantine; CLI refuses unregistered families; MC off default path (`replays=0`) | strategies/registry.py:13–14; timemachine_mt5.py:1066 |
| N9 | Supply-chain and bridge assurance incomplete | P2 | **PARTIAL** — pip-audit, cargo-audit, SHA-pinned actions, vendored-JS PROVENANCE. Residue: requirements lack `--require-hashes`; no SBOM/signed release; bridge outside CI (the live boundary) | ci.yml; requirements.txt; §13 of inventory |
| N10 | Dashboard assurance stops short of a real browser | P2 | **PARTIAL** — CSRF token + Sec-Fetch-Site implemented; Playwright verification done + documented (56/56 clean). Residue: inline script/CSP state unverified, no axe/ZAP in CI | dashboard/src/main.rs:76–119; docs/UI_VALIDATION_REPORT.md |
| N11 | No independent backup, restore, or alerting loop | P2 | **PARTIAL** — deadman + heartbeat + anchor tool exist. Residue: no external pager or automated off-box encrypted backup | tools/deadman.py; tools/anchor_ledger.py |
| N12 | Risk is per-trade, not account-level | P2 | **CLOSED (read-only)** — `risk_budget.py` account-level book, explicit limits, unknown-book refusal | risk_budget.py:23–24 |
| N13 | Hygiene items | P3 | **PARTIAL** — ADRs 0001–0003, floors done. Residue: `docs/MODEL-RISK.md`, `security.txt` absent | docs/adr/ |
| N14 | External validation tools need an independent oracle | P2 | **ADDRESSED** — validation_crosscheck (direct PSR formula + skfolio venv; absence reported honestly); leakage_audit adopted | tools/validation_crosscheck.py; tools/leakage_audit.py |
| N15 | Research tooling needs licence + provenance gate | P2 | **ADDRESSED** — VENDOR-PROVENANCE doc, separate validation venv, permissive-only production deps | docs/VENDOR-PROVENANCE.md; requirements.txt |

## New findings NR1–NR6 (from the 2026-12-10 inventory)

| ID | Finding | Priority | Disposition | Evidence |
|----|---------|----------|-------------|----------|
| NR1 | `.mcp.json` stores a static plaintext Bearer token shared by both local MCP servers (gitignored, but readable by any local process) | P2 | **OPEN** — rotate to per-process/env-injected auth | REPOSITORY_INVENTORY_2026-12-10.md §7, §13 |
| NR2 | Dashboard scan token derives from `RandomState` (SipHash), not a CSPRNG | P3 | **OPEN** — acceptable local threat model; note + optional hardening | main.rs:82–90 |
| NR3 | Unbounded artifact growth: `funnel_history.log`, 765 reports, timestamped universes, `engine_state.<ns>.json` generations (orphans present) | P3 | **OPEN** — retention/rotation policy needed | inventory §3, §13 |
| NR4 | Scheduler ground truth unverified: `status.py` queries only two task names; actual registered tasks/cadences unknown to the repo | P2 | **OPEN** — enumerate `Get-ScheduledTask` on owner machine; align status.py | status.py:26; inventory §10 |
| NR5 | `place_and_close.py` hardcodes interpreter path + literal SL/TP; excluded from pyright | P3 | **OPEN** — parameterize or archive the one-shot script | place_and_close.py:26–30; pyrightconfig.json |
| NR6 | Desk numeric-grounding guard is render-based; a model could phrase numbers in words | P2 | **OPEN** — semantic/unit-aware parse or promote JEV `grounded` to a hard cross-check (still advisory to gates) | desk.py:349–404, 466 |

## Sprint-1 ordering (dependency + value)

1. N1 step-2 content-derived seed (P1, quant integrity, closes the last
   verdict-input loophole class) — with regression tests + gate-epoch note.
2. NR4 scheduler enumeration (cheap, removes an unknown from all ops claims).
3. NR1 token rotation (cheap, local secret hygiene).
4. N9 `--require-hashes` + SBOM step in CI (P2, supply chain).
5. N6 anchor publication schedule + first restore drill (needs owner machine).
