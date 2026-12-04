"""Structural truncation audit: a feature at bar k must ignore bars after k.

The method is adopted from zostaff/ai-quant-researcher (MIT, commit 9261b43) after
its own DSR/CPCV code failed an oracle check (docs/audit-2026-12-04.md, N14).
The idea is sound and cheap: recompute the feature on bars truncated at k+1 and
compare its value at k. A centered rolling window or a shift(-1) changes; a
causal indicator does not.

    python tools/leakage_audit.py        # exit 1 if any live feature leaks

Read-only, synthetic bars, no terminal, no network.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import marketdata as md  # noqa: E402


def synthetic(n: int = 400, seed: int = 7) -> dict:
    rng = np.random.default_rng(seed)
    c = 1.10 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
    pad = np.abs(c) * 0.0005
    return {"o": np.concatenate([[c[0]], c[:-1]]), "h": c + pad, "l": c - pad,
            "c": c, "t": np.arange(n) * 900 + 1_700_000_000}


def _centered(c: np.ndarray, w: int = 10) -> np.ndarray:
    """Positive control: a centered window sees the future by construction."""
    half = w // 2
    padded = np.pad(c, half, mode="edge")
    return np.convolve(padded, np.ones(w) / w, mode="valid")


def disagreements(fn, bars: dict, probes: int = 5) -> list[int]:
    """Indices where truncating the future changes the feature's own value."""
    full = np.asarray(fn(bars), dtype=float)
    n = len(full)
    out = []
    for k in sorted({n // 5, 2 * n // 5, 3 * n // 5, 4 * n // 5, n - 2}):
        short = {key: (v[:k + 1] if isinstance(v, np.ndarray) else v)
                 for key, v in bars.items()}
        part = np.asarray(fn(short), dtype=float)
        a, b = full[k], part[k]
        same = (np.isnan(a) and np.isnan(b)) or np.isclose(a, b, rtol=1e-12, atol=1e-12)
        if not same:
            out.append(k)
    return out


LIVE = {
    "ema": lambda b: md.ema(b["c"], 50),
    "rsi": lambda b: md.rsi(b["c"], 14),
    "atr": lambda b: md.atr(b["h"], b["l"], b["c"], 14),
    "donchian_upper": lambda b: md.donchian(b["h"], b["l"], 20)[0],
    "bollinger_upper": lambda b: md.bollinger(b["c"], 20, 2.0)[1],
    "macd_line": lambda b: md.macd(b["c"])[0],
}

CONTROLS = {
    # must leak: the detector cannot be trusted if these pass
    "centered_rolling": (lambda b: _centered(b["c"], 10), True),
    "shift_minus_one": (lambda b: np.concatenate([b["c"][1:], [np.nan]]), True),
    # must not leak: a causal lag is legitimate
    "causal_lag": (lambda b: np.concatenate([[np.nan], b["c"][:-1]]), False),
}


def audit(bars: dict | None = None) -> dict:
    bars = bars or synthetic()
    live = {name: disagreements(fn, bars) for name, fn in LIVE.items()}
    controls = {name: (disagreements(fn, bars), leaks)
                for name, (fn, leaks) in CONTROLS.items()}
    ok = (all(not v for v in live.values())
          and all(bool(v) == leaks for v, leaks in controls.values()))
    return {"live": live, "controls": controls, "ok": ok}


def main() -> int:
    result = audit()
    for name, bad in result["live"].items():
        print(f"  {name:18} {'LEAKS at ' + str(bad) if bad else 'causal'}")
    for name, (bad, expected) in result["controls"].items():
        verdict = "leaks" if bad else "causal"
        want = "leaks" if expected else "causal"
        print(f"  control {name:16} {verdict} (expected {want})")
    print("leakage audit:", "ok" if result["ok"] else "FAILED")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
