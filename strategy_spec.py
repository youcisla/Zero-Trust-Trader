"""Content identity for a deep test: what was tested, not which UUID was passed.

scan_id is a per-run binding between the Tier 2 and Tier 3 artifacts. It is
chosen by the caller, so on its own it cannot answer "was this a new
hypothesis?". Two hashes do:

    spec_hash  the verdict-bearing parameters (timeframe, horizon, strategy
               knobs, seed, gate, permutation count, cost model)
    data_hash  the Tier 2 universe and shortlist the parameters were applied to

The ledger prices a run by scan_id + spec_hash + data_hash. A changed seed, ATR
multiple, RR or horizon is therefore a new trial even when the caller reuses the
scan_id; an identical rerun under the same id is idempotent. Raw bar snapshots
are Phase 2 work - data_hash covers the artifact, not the bytes of every bar.
"""

from __future__ import annotations

import hashlib
import json

import cost_model

SPEC_VERSION = 1


def canonical(obj: dict) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str)


def spec_hash(spec: dict) -> str:
    return hashlib.sha256(canonical(spec).encode()).hexdigest()[:32]


def build_spec(a, src: dict) -> dict:
    """The verdict-bearing inputs of one tier3_deep run."""
    return {
        "spec_version": SPEC_VERSION,
        "tf": a.tf,
        "horizon": a.horizon,
        "session_close": a.session_close,
        "bars": a.bars,
        "donchian": a.donchian,
        "ema_fast": a.ema_fast,
        "ema_slow": a.ema_slow,
        "atr_k": a.atr_k,
        "rr": a.rr,
        "seed": a.seed,
        "permutations": a.permutations,
        "gate": "t" if a.t_gate else "z",
        "corr_max": a.corr_max,
        "exit_policy": "trail-stop-v1",
        "cost_model_version": cost_model.VERSION,
        "spread_scale": getattr(a, "spread_scale", 1.0),
        # tier3's argparse dest is `slippage`; a wrong name here would let a
        # cost change reuse the previous run identity.
        "slippage_px": getattr(a, "slippage", getattr(a, "slippage_px", 0.0)),
        "commission_r": getattr(a, "commission_r", 0.0),
        "swap_r_per_day": getattr(a, "swap_r", 0.0),
        "strategies": src.get("strategies"),
    }


def build_data_manifest(a, src: dict) -> dict:
    """The Tier 2 artifact a spec was applied to, without its timestamp."""
    shortlist = [
        [row.get("symbol"), row.get("strategy"), row.get("side")]
        for row in src.get("top", [])
    ]
    return {
        "tf": a.tf,
        "symbols_tested": src.get("symbols_tested"),
        "total_tests": src.get("total_tests"),
        "strategies": src.get("strategies"),
        "shortlist": shortlist,
    }
