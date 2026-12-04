"""Versioned execution-cost model for the deep test.

The audit found the backtest charged one current ask-bid for the whole history
and nothing else (docs/audit-2026-12-04.md, N5). This names the assumptions in
one object so every result can carry the version it used, and makes a zero-cost
backtest impossible.

v1 prices what the scan can price symmetrically on both the actual trades and
the permutation null:

    spread      validated live ask-bid, optionally scaled (cost-stress)
    slippage    price units per side; one round trip pays two sides

Commission and swap are recorded in the model but are refused on the gate path:
the permutation null does not pay them, so charging only the real trades would
make the candidate look worse than random entry, which is a false refusal. They
are diagnostic shading in tools/cost_stress.py until a symmetric model exists.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, replace

VERSION = "cm-v1"


@dataclass(frozen=True)
class CostModel:
    spread_price: float
    spread_scale: float = 1.0
    slippage_price: float = 0.0
    commission_r: float = 0.0
    swap_r_per_day: float = 0.0
    version: str = VERSION

    def effective_spread(self) -> float:
        """Price units a round trip pays before commission or swap."""
        return self.spread_price * self.spread_scale + 2.0 * self.slippage_price

    def gate_ready(self) -> None:
        if self.commission_r or self.swap_r_per_day:
            raise ValueError(
                "commission/swap are not priced on the gate path: the "
                "permutation null does not pay them, so the comparison would "
                "be asymmetric (cost_model v1). Use tools/cost_stress.py.")

    def net_R(self, gross_R: float, bars_held: int = 0, bars_per_day: int = 96) -> float:
        """Commission and swap shading, for diagnostics and cost-aware reports."""
        nights = bars_held // bars_per_day if bars_per_day else 0
        return gross_R - self.commission_r - nights * self.swap_r_per_day

    def as_dict(self) -> dict:
        return {"version": self.version,
                "spread_price": round(self.spread_price, 10),
                "spread_scale": self.spread_scale,
                "slippage_price": self.slippage_price,
                "commission_r": self.commission_r,
                "swap_r_per_day": self.swap_r_per_day,
                "effective_spread": round(self.effective_spread(), 10)}

    def sha256(self) -> str:
        body = json.dumps(self.as_dict(), sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(body.encode()).hexdigest()[:32]

    def scaled(self, **changes) -> "CostModel":
        return replace(self, **changes)
