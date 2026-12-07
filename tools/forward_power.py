"""How many forward trades would a claimed edge need? (Phase 4 input.)

The forward test must declare its sample before it starts, or "enough" is
whatever the result happens to be (docs/audit-2026-12-04.md, Phase 4).

    python tools/forward_power.py --mu 0.10 --sigma 1.0
    python tools/forward_power.py --mu 0.05 --sigma 1.2 --per-month 30

Normal approximation, one-sided alpha (the hypothesis is mean R > 0). A t
correction raises the count by a few percent at these sizes; this is a
planning figure, not a gate, and it writes nothing.
"""

from __future__ import annotations

import argparse
import math
from statistics import NormalDist

NORMAL = NormalDist()


def n_for_power(mu: float, sigma: float, alpha: float = 0.05,
                power: float = 0.8) -> int:
    if mu <= 0 or sigma <= 0:
        raise ValueError("mu and sigma must be positive; an edge at or below zero has no finite n")
    if not 0 < alpha < 0.5 or not 0.5 < power < 1:
        raise ValueError("alpha in (0, 0.5), power in (0.5, 1)")
    z_a = NORMAL.inv_cdf(1.0 - alpha)
    z_b = NORMAL.inv_cdf(power)
    return math.ceil(((z_a + z_b) * sigma / mu) ** 2)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mu", type=float, required=True, help="expected mean R per trade")
    ap.add_argument("--sigma", type=float, required=True, help="standard deviation of R")
    ap.add_argument("--alpha", type=float, default=0.05)
    ap.add_argument("--per-month", type=float, default=None,
                    help="trades expected per month, to turn n into a duration")
    a = ap.parse_args(argv)
    try:
        n80 = n_for_power(a.mu, a.sigma, a.alpha, 0.80)
        n90 = n_for_power(a.mu, a.sigma, a.alpha, 0.90)
    except ValueError as exc:
        print(f"forward power: {exc}")
        return 1
    print(f"mu {a.mu:+.3f}R  sigma {a.sigma:.3f}R  alpha {a.alpha} one-sided")
    print(f"trades for 80% power: {n80}")
    print(f"trades for 90% power: {n90}")
    if a.per_month and a.per_month > 0:
        print(f"at {a.per_month:g} trades/month: {n80 / a.per_month:.1f} months (80%), "
              f"{n90 / a.per_month:.1f} months (90%)")
    print("normal approximation; declare this before the forward test starts")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
