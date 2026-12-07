"""Stationary-bootstrap interval on mean R — a diagnostic, never a gate.

The audit asked for a resampling interval beside the parametric one
(docs/audit-2026-12-04.md, N4/N7): mean R over a few hundred trades is not
normal, and an iid bootstrap is wrong for autocorrelated trade sequences.
Politis-Romano stationary bootstrap keeps that autocorrelation.

    python tools/bootstrap_ci.py --rs r_values.json
    python tools/bootstrap_ci.py --rs trades_R.csv --reps 4000 --seed 19

Read-only, no terminal, no network, no write. This number never promotes
anything; the gates in AGENTS.md §3 stay the only promotion path.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def load_rs(path: Path) -> np.ndarray:
    """JSON array, JSONL objects with R, or CSV with an R column."""
    text = path.read_text(encoding="utf-8")
    stripped = text.lstrip()
    if stripped.startswith("["):
        rows = json.loads(text)
        return np.asarray([float(x) for x in rows], dtype=float)
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if lines and lines[0].lstrip().startswith("{"):
        return np.asarray([float(json.loads(ln)["R"]) for ln in lines], dtype=float)
    header = lines[0].split(",")
    if "R" not in [h.strip() for h in header]:
        raise ValueError("CSV needs an R column")
    col = [h.strip() for h in header].index("R")
    return np.asarray([float(ln.split(",")[col]) for ln in lines[1:]], dtype=float)


def stationary_bootstrap(rs: np.ndarray, reps: int = 2000, seed: int = 19,
                         block: float | None = None) -> np.ndarray:
    """Politis-Romano: geometric block lengths, expected length `block`."""
    n = rs.size
    if n < 2:
        raise ValueError("need at least two observations")
    mean_block = block if block else max(2.0, n ** (1.0 / 3.0))
    p = 1.0 / mean_block
    rng = np.random.default_rng(seed)
    out = np.empty(reps, dtype=float)
    for b in range(reps):
        idx = np.empty(n, dtype=np.int64)
        idx[0] = rng.integers(n)
        restart = rng.random(n) < p
        for i in range(1, n):
            idx[i] = rng.integers(n) if restart[i] else (idx[i - 1] + 1) % n
        out[b] = rs[idx].mean()
    return out


def summarise(rs: np.ndarray, reps: int = 2000, seed: int = 19,
              block: float | None = None) -> dict:
    dist = stationary_bootstrap(rs, reps, seed, block)
    lo, hi = np.percentile(dist, [2.5, 97.5])
    return {"n": int(rs.size), "mean_R": round(float(rs.mean()), 6),
            "ci95": [round(float(lo), 6), round(float(hi), 6)],
            "p_mean_le_0": round(float((dist <= 0).mean()), 6),
            "reps": reps, "seed": seed,
            "block": round(block if block else max(2.0, rs.size ** (1 / 3)), 3)}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rs", required=True, help="R values: JSON array, JSONL {R}, or CSV R column")
    ap.add_argument("--reps", type=int, default=2000)
    ap.add_argument("--seed", type=int, default=19)
    ap.add_argument("--block", type=float, default=None)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    rs = load_rs(Path(a.rs))
    doc = summarise(rs, a.reps, a.seed, a.block)
    if a.json:
        print(json.dumps(doc, indent=2))
    else:
        print(f"n {doc['n']}  mean R {doc['mean_R']:+.4f}  "
              f"95% CI [{doc['ci95'][0]:+.4f}, {doc['ci95'][1]:+.4f}]  "
              f"P(mean<=0) {doc['p_mean_le_0']:.3f}")
        print("diagnostic only: the corrected gates remain the promotion path")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
