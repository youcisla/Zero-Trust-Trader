"""Shared forward-test fixtures: the artifact shape a real scan writes.

The CLI requires an artifact to say what it ran and when it was generated, so
tests that are about the CLI's wiring - not about validation - build their
payload through here instead of retyping a valid spec. The values are read from
the frozen spec, never hardcoded, so this cannot drift from the protocol.
"""

from __future__ import annotations

import json

import forward_log as fl


def scan_spec(**overrides) -> dict:
    """The tier3 spec object, as strategy_spec.build_spec would write it."""
    s = json.loads(fl.SPEC.read_text(encoding="utf-8"))
    scan, exit_spec, cost = s["scan"], s["exit"], s["cost_model"]
    spec = {
        "tf": scan["timeframe"], "horizon": exit_spec["horizon_bars"],
        "session_close": exit_spec["session_close_utc"],
        "donchian": scan["donchian"]["n"], "ema_fast": scan["donchian"]["ema_fast"],
        "ema_slow": scan["donchian"]["ema_slow"], "atr_k": scan["atr"]["stop_k"],
        "rr": scan["rr"], "corr_max": scan["corr_max"], "gate": "t",
        "exit_policy": exit_spec["policy"], "cost_model_version": cost["version"],
        "commission_r": cost["commission_r"], "swap_r_per_day": cost["swap_r_per_day"],
        "spread_scale": 1.0, "slippage_px": 0.0, "strategies": ["donchian"],
    }
    spec.update(overrides)
    return spec
