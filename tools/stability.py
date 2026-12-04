"""Is the candidate a plateau or a single point?

A result that survives only at Donchian-20/ATR-1.5/RR-1.5 is one parameter cell
out of a neighbourhood, and the audit named that spike as a selection artefact
(docs/audit-2026-12-04.md, Phase 2.9). This re-runs the deep test across local
perturbations and prints the gate margin for every cell.

    python tools/stability.py
    python tools/stability.py --dims donchian,atr

Needs the MT5 terminal. Read-only; every invocation is recorded in
research_history.log. Bootstrap intervals are not computed here - this is the
stability half of the diagnostic.
"""

from __future__ import annotations

import argparse
import json
import sys
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import research_ledger  # noqa: E402
import timemachine_mt5 as tm  # noqa: E402

DEFAULT = ROOT / "tier3_results.json"
GRID = {
    "donchian": (15, 20, 25),
    "atr": (1.0, 1.5, 2.0),
    "rr": (1.0, 1.5, 2.0),
    "horizon": (24, 32, 48),
}
BASE = {"donchian": 20, "atr": 1.5, "rr": 1.5, "horizon": 32}


def cells(dims: list[str]) -> list[dict]:
    return [dict(zip(dims, combo)) for combo in product(*(GRID[d] for d in dims))]


@research_ledger.research("stability")
def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tier3", default=str(DEFAULT))
    ap.add_argument("--tf", default="M15")
    ap.add_argument("--dims", default="donchian,atr,rr",
                    help=f"comma-separated subset of {sorted(GRID)}")
    a = ap.parse_args(argv)
    dims = [d.strip() for d in a.dims.split(",") if d.strip()]
    unknown = [d for d in dims if d not in GRID]
    if not dims or unknown:
        print(f"--dims: {unknown or 'empty'} (choose from {sorted(GRID)})")
        return 1
    doc = json.loads(Path(a.tier3).read_text(encoding="utf-8"))
    rows = doc.get("results") or []
    if not rows:
        print("no deep-test results in the artifact; nothing to perturb")
        return 1
    trials = int(doc.get("trials_cumulative") or 0)
    if not trials:
        print("WARNING: artifact carries no trials_cumulative; the reported "
              "bar is uncorrected")

    print(f"dims={','.join(dims)}  base={BASE}  cells per candidate={len(cells(dims))}")
    print(f"{'symbol/strategy':22} {'don':>4} {'atr':>4} {'rr':>4} {'hor':>4} "
          f"{'n':>5} {'avgR':>8} {'stat':>7}  gate")
    cache: dict = {}
    for row in rows:
        sym = row["symbol"]
        strat = row.get("strategy", "donchian")
        side = (row.get("tier2") or {}).get("side") or "both"
        passed = 0
        for cell in cells(dims):
            p = {**BASE, **cell}
            out = tm.analyse(sym, a.tf, strat, p["donchian"], 50, 200, p["atr"],
                             p["rr"], p["horizon"], side, 15000, 0, 19, 2, 1500,
                             trials, 0, None, False, bars_cache=cache)
            if out is None:
                print(f"{sym + '/' + strat:22} {p['donchian']:4d} {p['atr']:4.1f} "
                      f"{p['rr']:4.1f} {p['horizon']:4d} {'-':>5} {'-':>8} {'-':>7}  no setup")
                continue
            h, s = out["history"], out["significance"]
            stat = s["t_stat_R"] if s.get("gate") == "t" else s["z"]
            ok = s["passes_corrected"]
            passed += bool(ok)
            print(f"{sym + '/' + strat:22} {p['donchian']:4d} {p['atr']:4.1f} "
                  f"{p['rr']:4.1f} {p['horizon']:4d} {h['n_decided']:5d} "
                  f"{h['avg_R']:+8.3f} {stat:+7.2f}  {'PASS' if ok else 'fail'}")
        print(f"  -> {passed}/{len(cells(dims))} cells clear the corrected gate; "
              f"a single passing cell is a spike, not a plateau")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
