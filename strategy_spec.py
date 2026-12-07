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
from pathlib import Path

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


# Every section a pre-registered forward spec needs to be decidable before it
# starts (docs/forward/FORWARD-0001.json is the first one).
FORWARD_REQUIRED = (
    "forward_id", "created_utc", "question", "primary_metric", "universe_rule",
    "data_sources", "cost_model", "scan", "exit", "signal", "statistics",
    "duration", "operational_slos", "retirement_rule", "success_rule",
    "shadow_log", "pre_registration", "spec_hash",
)


def forward_spec_hash(spec: dict) -> str:
    """The pre-registration hash: canonical spec with `spec_hash` removed, first 32 hex."""
    body = {k: v for k, v in spec.items() if k != "spec_hash"}
    return hashlib.sha256(canonical(body).encode()).hexdigest()[:32]


def check_forward_spec(path: Path) -> list[str]:
    """Problems with a pre-registered forward spec; empty when it is verifiable.

    A pre-registration is evidence only if a third party can recompute its hash
    and every field the protocol needs is present. An unreadable file, a hash
    mismatch, or an empty retirement rule is a refusal, never a warning.
    """
    try:
        spec = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return [f"{path.name}: unreadable ({exc})"]
    if not isinstance(spec, dict):
        return [f"{path.name}: not a JSON object"]
    problems = [f"missing field: {k}" for k in FORWARD_REQUIRED if k not in spec]
    if "spec_hash" in spec and forward_spec_hash(spec) != spec["spec_hash"]:
        problems.append(f"spec_hash does not verify: recorded {spec['spec_hash']}, "
                        f"file hashes to {forward_spec_hash(spec)}")
    stats = spec.get("statistics") or {}
    if stats and not isinstance(stats, dict):
        problems.append("statistics must be an object")
        stats = {}
    if stats:
        try:
            alpha = float(stats.get("alpha_one_sided", 0))
        except (TypeError, ValueError):
            alpha = 0.0
        if not 0 < alpha < 0.5:
            problems.append("statistics.alpha_one_sided must be in (0, 0.5)")
        try:
            n_min = int(stats.get("n_min", 0))
        except (TypeError, ValueError):
            n_min = 0
        if n_min <= 0:
            problems.append("statistics.n_min must be declared before the test")
    rules = spec.get("retirement_rule")
    if isinstance(rules, list) and not rules:
        problems.append("retirement_rule is empty: a test with no stop is not pre-registered")
    return problems
