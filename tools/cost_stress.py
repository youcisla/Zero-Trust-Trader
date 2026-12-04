"""Does the candidate survive realistic and stressed execution costs?

Re-runs the deep test on the last scan's shortlist under a grid of spread
multipliers and spread-relative slippage. The permutation null is not run here
(it needs the terminal twice over); this reports the corrected z/t gate margin
and expectancy, which is the part that moves with cost.

    python tools/cost_stress.py                     # shortlist from tier3_results.json
    python tools/cost_stress.py --scales 0.5,1,2,3 --slippage-spreads 0,1

Needs the MT5 terminal: it re-reads bars. Read-only, never places anything.
Every invocation is recorded in research_history.log.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import research_ledger  # noqa: E402
import timemachine_mt5 as tm  # noqa: E402

DEFAULT = ROOT / "tier3_results.json"


def scenarios(scales, slippage_spreads) -> list[tuple[float, float]]:
    return [(s, sl) for s in scales for sl in slippage_spreads]


def _floats(text: str) -> list[float]:
    return [float(x) for x in text.split(",") if x.strip()]


@research_ledger.research("cost_stress")
def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tier3", default=str(DEFAULT))
    ap.add_argument("--tf", default="M15")
    ap.add_argument("--scales", default="0.5,1,2,3")
    ap.add_argument("--slippage-spreads", default="0,1")
    a = ap.parse_args(argv)
    doc = json.loads(Path(a.tier3).read_text(encoding="utf-8"))
    rows = doc.get("results") or []
    if not rows:
        print("no deep-test results in the artifact; nothing to stress")
        return 1
    trials = int(doc.get("trials_cumulative") or 0)
    if not trials:
        print("WARNING: artifact carries no trials_cumulative; the reported "
              "bar is uncorrected")

    print(f"{'symbol/strategy':22} {'scale':>5} {'slip':>5} {'n':>5} "
          f"{'avgR':>8} {'stat':>7} {'bar':>6}  gate")
    for scale, slip in scenarios(_floats(a.scales), _floats(a.slippage_spreads)):
        for row in rows:
            sym = row["symbol"]
            strat = row.get("strategy", "donchian")
            side = (row.get("tier2") or {}).get("side") or "both"
            out = tm.analyse(sym, a.tf, strat, 20, 50, 200, 1.5, 1.5, 32, side,
                             15000, 0, 19, 2, 1500, trials, 0, None, False,
                             spread_scale=scale, slippage_in_spreads=slip)
            if out is None:
                print(f"{sym + '/' + strat:22} {scale:5.1f} {slip:5.1f} "
                      f"{'-':>5} {'-':>8} {'-':>7} {'-':>6}  no setup")
                continue
            h, s = out["history"], out["significance"]
            stat = s["t_stat_R"] if s.get("gate") == "t" else s["z"]
            mark = "PASS" if s["passes_corrected"] else "fail"
            print(f"{sym + '/' + strat:22} {scale:5.1f} {slip:5.1f} "
                  f"{h['n_decided']:5d} {h['avg_R']:+8.3f} {stat:+7.2f} "
                  f"{s['z_crit_bonferroni']:6.2f}  {mark}")
    print("\npermutation null not run here; the deep gate still requires it.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
