# ADR 0003 — Versioned cost model; spread and slippage on the gate path

- **Status:** accepted (2026-12-04)
- **Context:** audit finding N5 (`docs/audit-2026-12-04.md`)

## Decision

1. Every deep-test result carries `cost_model` with a version (`cm-v1`), its
   parameters, and a content hash (`cost_model.py`).
2. v1 prices spread (validated live ask-bid, optionally scaled) and slippage
   (price units per side; a round trip pays two). Defaults reproduce the
   previous spread-only result exactly.
3. Commission and swap are parameters of the model but `gate_ready()` refuses
   them on the scan path: the permutation null does not pay them, so charging
   only the real trades would be asymmetric.
4. Every result also carries a `data` fingerprint: sha256 over the OHLC and
   timestamps the test read (`data_snapshot.py`), so a replay can be matched to
   the exact series without storing it.

## Why

A backtest that charges one current spread and nothing else can be internally
exact and economically false. Naming the assumptions and hashing them makes a
zero-cost path impossible and makes any cost change a new run identity
(`strategy_spec` includes the cost parameters).

## Consequences

- `tier3_deep` and the Time Machine CLI accept `--spread-scale`, `--slippage`,
  `--commission-r`, `--swap-r`; negative values are refused.
- `tools/cost_stress.py` re-runs a shortlist across 0.5×–3× spread and
  0–1-spread slippage, reporting the corrected gate margin and expectancy.
- Commission/swap remain diagnostic (`CostModel.net_R`) until a symmetric null
  exists; a cost-aware export and raw-deal reconciliation are later Phase 2
  steps.
- Raw bar persistence is not implemented: the fingerprint is the identity, not
  a copy.
