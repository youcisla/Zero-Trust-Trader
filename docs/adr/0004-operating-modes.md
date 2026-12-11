# ADR 0004 — Operating modes and the autonomy/authority boundary

Date: 2026-12-10 · Status: **Accepted** · Supersedes: nothing · Complements:
`ACCOUNT_CONTRACT.md` (real money: never, by any component or flag),
`docs/AUTONOMY.md`, `docs/audit-2026-12-04.md` §5.

## Context

The platform must become continuously operating autonomous intelligence, while the
account contract prohibits real-money autonomous execution and the bridge consent
gate requires human approval for entries. These are not in conflict once authority
is separated from intelligence: **the system may think, learn and propose
autonomously; it may act on money only through explicitly authorized modes.**
Standing down remains a legitimate, desirable outcome in every mode.

This ADR also records a fact established by the 2026-12-10 challenge pass: the
repository contains **two execution channels** — (1) the consent-gated `mt5_mcp`
bridge used by `demo_pilot.py` / `place_and_close.py`, and (2) **direct MT5 API
calls** in `position_manager.py` (`TRADE_ACTION_DEAL` session-close on an existing
ticket; `TRADE_ACTION_SLTP` stop-modify via `next_stop`/`wire_stop`, dry-run default,
`--apply` requires `ZTT_ALLOW_APPLY=1`). Channel (2) is protective-only by code and
tests, but it bypasses the bridge's consent gate and must appear in the threat model.

## Decision — six named operating modes

| # | Mode | Purpose | Order authority | Implemented today by |
|---|------|---------|-----------------|----------------------|
| 1 | **Offline research** | Evaluate hypotheses on historical data | none | `run_funnel.py` (research paths), `timemachine_mt5.py`, `tools/*`, research ledger |
| 2 | **Historical replay** | Deterministic re-execution of past decisions on recorded data | none (paper rows only) | timemachine + clean-room replayers (`audit/replay_reference.py`) |
| 3 | **Shadow trading** | Signals without orders; outcomes settled later for evidence | none — append-only signed log | `forward_log.py` (FORWARD-0001) |
| 4 | **Autonomous simulation** | End-to-end autonomy testing (decisions + simulated fills + risk + failures) inside a **digital twin**; no broker connection at all | simulated fills only; credentials and broker routes unreachable by construction | **planned epic** (digital twin, ADR-driven); nothing implements this yet |
| 5 | **Authorized demo trading** | Bounded autonomy on a demo account | bridge consent gate + caps in code (`HARD_MAX_OPEN=5`), demo-server preflight, account pin | `demo_pilot.py` (exists; **unattended operation requires an explicit owner contract before activation**) |
| 6 | **Human-approved execution** | Entries only with human `APPROVED` + bridge consent | human + bridge | current contract (`place_and_close.py`, one-shot) |

**Real-money autonomous trading: prohibited.** Mode 6 is the ceiling; anything above
it requires a separate owner contract and release process (Dec-4 Phase 5 gates).

## Rules binding every mode

1. **Mode is a property of the entry point, not a global flag.** Each script already
   encodes its mode (funnel=research, forward=shadow, demo_pilot=demo, supervisor=
   protective supervision). New code must declare its mode in code, and the mode must
   be visible in its audit records (`audit.jsonl` events carry the acting component).
2. **The risk engine is mode-independent and authoritative.** `risk_budget.py`,
   `daily_stop`, kill switch and consent gates apply to any mode that touches
   positions; the simulation mode must run the **same contracts** so twin results
   transfer to reality.
3. **No mode may weaken a gate.** Bonferroni/permutation/`LEGACY_TRIALS` stay frozen;
   mode selection never relaxes significance or risk limits.
4. **Degradation is honest.** An unavailable agent/provider in any mode renders
   absence (`—`/null), never zeros or fabricated analysis.
5. **Zero trades is a valid outcome** of any mode when no evidence clears the bar.
6. **Fail closed.** Missing authorization, unknown account identity, stale data or an
   unverifiable ledger refuses the action (existing behavior; preserved).

## Consequences

- The intelligence roadmap (market context, news, regimes, memory, learning) proceeds
  **inside modes 1–4 without any new money authority** — unblocking the "product
  contradiction".
- The digital twin (mode 4) becomes the safe substrate for autonomy testing,
  fault injection, counterfactual learning and regression tests; its fills must be
  labelled synthetic in every artifact it emits.
- Unattended mode-5 operation stays **off** until the owner signs a demo-autonomy
  contract (scope: symbols, caps, session windows, abort switch, monitoring
  requirements). Implementation may proceed; activation may not.
- The threat model (`SECURITY.md`) gains the two-channel execution fact above.

## Verification

- Mode declarations: greppable per entry point; a criterion in the quality rubric
  (`RUBRIC.json`) checks each executable entry point declares its mode.
- No route/scheduler activates mode 5 unattended: verified by scheduler ground truth
  (NR4) and the absence of any Task-Scheduler entry for `demo_pilot`.
