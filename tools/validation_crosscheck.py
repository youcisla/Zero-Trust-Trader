"""Certify a statistical routine against a direct formula and an outside oracle.

No imported statistical routine is trusted because its own tests pass: the
ai-quant-researcher PSR/DSR implementation shipped 111 green tests and still
disagreed with the direct formula on 200 of 80,000 near-boundary series
(docs/audit-2026-12-04.md, N14).

This file holds the direct implementation of the probabilistic Sharpe ratio
and checks it on known-answer and boundary cases. When skfolio is installed in
an isolated venv (`requirements-validation.txt`), it is compared against this
formula on the same series; a disagreement is reported as a failure.

    python tools/validation_crosscheck.py

Read-only, no terminal, no network.
"""

from __future__ import annotations

import math

import numpy as np

PSR_TOL = 1e-6


def psr(returns, sr_star: float = 0.0) -> float:
    """P(SR > sr_star) using the published closed form.

    PSR = Φ( (SR - SR*) * sqrt(n - 1) /
             sqrt(1 - g3*SR + ((g4 - 1)/4)*SR^2) )
    g3 is skewness (normal 0), g4 is kurtosis (normal 3), SR is the sample
    Sharpe of the series (non-annualised). Returns nan for n < 2.
    """
    r = np.asarray(returns, dtype=float)
    n = r.size
    if n < 2:
        return float("nan")
    sd = r.std(ddof=1)
    if sd == 0 or not math.isfinite(sd):
        return float("nan")
    sr = r.mean() / sd
    z = (r - r.mean()) / sd
    g3 = float(np.mean(z ** 3))
    g4 = float(np.mean(z ** 4))
    denom = 1.0 - g3 * sr + ((g4 - 1.0) / 4.0) * sr ** 2
    if denom <= 0:
        return float("nan")
    return 0.5 * (1.0 + math.erf((sr - sr_star) * math.sqrt(n - 1) / math.sqrt(denom) / math.sqrt(2)))


def check_direct() -> list[str]:
    """Known-answer checks; returns names that failed."""
    failures = []
    r = np.array([1.0, -1.0, 1.0, -1.0])
    if abs(psr(r) - 0.5) > PSR_TOL:
        failures.append("zero-sharpe case")
    rng = np.random.default_rng(3)
    good = rng.normal(0.05, 0.01, 2000)
    bad = rng.normal(0.0, 0.01, 2000)
    if not psr(good) > psr(bad):
        failures.append("positive series must score above zero-mean series")
    if not (0.0 <= psr(bad) <= 1.0 and 0.0 <= psr(good) <= 1.0):
        failures.append("PSR outside [0, 1]")
    # Scale invariance: multiplying every return by a constant keeps SR.
    if abs(psr(good) - psr(good * 100.0)) > PSR_TOL:
        failures.append("scale invariance")
    return failures


def check_skfolio() -> tuple[str, list[str]]:
    """("absent" | "ok" | "failed", failing case names)."""
    try:
        # Optional dev-only oracle (requirements-validation.txt), absent by default.
        from skfolio.stats import probabilistic_sharpe_ratio  # noqa: PLC0415  # pyright: ignore[reportMissingImports]
    except Exception:
        return "absent", []
    failures = []
    rng = np.random.default_rng(11)
    series = {
        "zero-mean": rng.normal(0.0, 0.01, 500),
        "positive": rng.normal(0.03, 0.01, 500),
        "skewed": rng.normal(0.01, 0.01, 500) ** 1.0 + np.r_[5.0, np.zeros(499)],
    }
    for name, r in series.items():
        try:
            theirs = float(probabilistic_sharpe_ratio(r))
        except Exception as exc:
            failures.append(f"{name}: oracle raised {type(exc).__name__}")
            continue
        ours = psr(r)
        if not abs(theirs - ours) <= 1e-3:
            failures.append(f"{name}: ours {ours:.6f} vs skfolio {theirs:.6f}")
    return ("failed" if failures else "ok"), failures


def check_quantstats() -> tuple[str, list[str]]:
    """("absent" | "ok" | "failed", failing case names) - the second PSR oracle.

    QuantStats is a maintained, widely used implementation. It annualises the
    Sharpe by sqrt(periods) before applying the PSR formula, so `periods=1` is
    what makes it the same quantity as ours. A disagreement can be their sample
    variance convention or ours - it is a finding to explain either way, not
    automatically their bug.
    """
    try:
        # Optional dev-only oracle (requirements-validation.txt), absent by default.
        from quantstats import stats as qs  # noqa: PLC0415  # pyright: ignore[reportMissingImports]
    except Exception:
        return "absent", []
    failures = []
    rng = np.random.default_rng(11)
    series = {
        "zero-mean": rng.normal(0.0, 0.01, 500),
        "positive": rng.normal(0.03, 0.01, 500),
        "skewed": rng.normal(0.01, 0.01, 500) + np.r_[5.0, np.zeros(499)],
    }
    for name, r in series.items():
        try:
            theirs = float(qs.probabilistic_sharpe_ratio(r, periods=1))
        except Exception as exc:
            failures.append(f"{name}: oracle raised {type(exc).__name__}")
            continue
        ours = psr(r)
        if not abs(theirs - ours) <= 1e-3:
            failures.append(f"{name}: ours {ours:.6f} vs quantstats {theirs:.6f}")
    return ("failed" if failures else "ok"), failures


def main() -> int:
    failures = check_direct()
    for name in failures:
        print(f"  FAIL direct: {name}")
    states = {}
    for label, check in (("skfolio", check_skfolio), ("quantstats", check_quantstats)):
        state, oracle_failures = check()
        states[label] = state
        for name in oracle_failures:
            print(f"  FAIL {label}: {name}")
    print(f"  direct formula: {'ok' if not failures else 'FAILED'}")
    for label, state in states.items():
        print(f"  external oracle {label}: {state}")
    if all(state == "absent" for state in states.values()):
        print("  (install requirements-validation.txt in a separate venv to "
              "compare; absence is reported, never a pass)")
    ok = not failures and "failed" not in states.values()
    print("validation crosscheck:", "ok" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
