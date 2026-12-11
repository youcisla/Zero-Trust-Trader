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

## Updates 2026-12-10 — V2 independent challenge pass

**Corrections to prior claims (challenged and re-verified):**

- "No entry-order path exists in this repo" was **imprecise**. Entry paths exist for
  demo-gated modes: `demo_pilot.py:862` and `place_and_close.py:170` call the bridge's
  `place_order`; `policy_check.py` replays the gate. What is true: **no path places a
  real-money order**, and the supervisor's direct `mt5.order_send` calls
  (position_manager.py:192, 358) are **close-only** (`TRADE_ACTION_DEAL` on an existing
  ticket) and **stop-modify** (`TRADE_ACTION_SLTP` via `next_stop`/`wire_stop`).
- **Two execution channels** now explicit: consent-gated bridge (entries, demo) and
  direct MT5 API (supervisor close/stop). Recorded in ADR 0004; must enter
  `SECURITY.md`'s threat model.
- Authoritative trials: **257,810** (chain ok, 1,076 signed rows, legacy=2,205,
  research=4, promoted=0, policy=v1) — verified via `trials_total.py` +
  `ledger_head.json` 2026-12-10. The archived "~254,585" figure is stale; scans are
  still accumulating trials across the same three families (see rubric QM-04:
  information-gain per experiment UNVERIFIED).
- `selfimprove.py` confirmed **evaluator-injected only** (selfimprove.py:19, 49, 195):
  no wired connection to the timemachine replay — CL-01 PARTIAL.

**Finding status changes:**

| ID | Change | Evidence |
|----|--------|----------|
| NR1 | **Investigated / contained-by-fact**: `.mcp.json` is untracked, gitignored (`.gitignore:113`), no git history — never committed. Exposure scope: local-disk plaintext shared by both local MCP servers. Values never printed. **Rotation requires owner action** on the local metaeditor/terminal MCP servers; precise instructions below | metadata probe 2026-12-10 (token count/lengths only) |
| NR2 | **CLOSED** — scan token now 256 bits from the OS CSPRNG (`getrandom::fill`); fail-to-start on entropy failure; constant-time compare unchanged | main.rs `new_scan_token()`; Cargo.toml (getrandom 0.3, already in lock transitively); cargo test 90/90 |
| FP-03 (rubric) | **CLOSED** — desk CLS 0.4522 → **0.0652** (≤0.1 met). Root cause: `deskGraph` skipped absent roles, so the mesh grew 3→5 nodes as fields landed. Contract change: fixed five-role topology, absence as a visibly-absent node, edges never touch absent roles; regression tests updated to the new contract | index.html `deskGraph`/`nodeCard`; ui.test.cjs; audit 56/56 clean post-fix |

**Owner instructions for NR1 rotation (authorized mechanisms only):**

1. Regenerate the bearer token in each local MCP server's own config (metaeditor
   :22345, terminal :22346) — per-server distinct values.
2. Move the values out of `.mcp.json`: inject via environment (e.g.
   `METAEDITOR_MCP_TOKEN`, `TERMINAL_MCP_TOKEN`) and reference
   `${...}`-style expansion if the client supports it, or keep `.mcp.json` with
   per-server tokens acceptable **only** as an interim, given it is confirmed
   untracked and uncommitted.
3. Never paste token values into tickets, chat, or reports.

**New observation (P3):** running the Python suite concurrently with a live dashboard
client traffic produced one run-level error once (unreproduced in isolated reruns:
1,901/1,901 OK twice after). Suspected environment race on the dashboard's own
journal/heartbeat files; worth a test-isolation fix. Tracked as NR7.

## Sprint-1 ordering (dependency + value)

1. N1 step-2 content-derived seed (P1, quant integrity, closes the last
   verdict-input loophole class) — with regression tests + gate-epoch note.
2. NR4 scheduler enumeration (cheap, removes an unknown from all ops claims).
3. NR1 token rotation (cheap, local secret hygiene).
4. N9 `--require-hashes` + SBOM step in CI (P2, supply chain).
5. N6 anchor publication schedule + first restore drill (needs owner machine).
