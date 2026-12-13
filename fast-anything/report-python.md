# ⚡ zero-trust-trader-v2: 1.8× faster

Measured 2026-12-13 on AMD EPYC 9D25 126-Core Processor (4 logical CPUs), Linux x86_64.

`python3 fast_anything_workload.py` went from **4.87s** to **2.74s** (median of 2 rounds, each running the original twice and Rust once in rotated order; middle half of the rounds 1.8–1.8×).

- CPU time 1.8×: **4.87s** → **2.74s** (user + system, the app and the processes it waits for)
- A/A control, the original against itself in the same rounds: +0.3% (middle half -0.7% to +1.4%); the Rust ports' change is clearly beyond that

![fast-anything report](report.svg)

| function | per call | checked against |
|---|---|---|
| `bot.news_scan.score` | **4.4×** (9.1ms → 2.1ms) | 506/506 replay cases, 300 recorded real calls |

## How the ports were chosen

The last scan profiled `python3 fast_anything_workload.py`, which took **11.12s** under the profiler against **4.87s** without it (the original's median above): profiling made it run 2.3× as long. Shares are of that profiled run (`total` includes callees; `self` is the function's own body). They are not direct ratios: the profiler slows some code more than the rest, so a share isn't the part of the original's time a port can save.

| # | function | total | self | calls | outcome |
|---|---|---|---|---|---|
| 1 | `bot.news_scan.score` | 64.3% | 14.4% | 300 | ported and enabled |
| 2 | `bot.cross_asset_scan.momentum` | 11.7% | 4.5% | 263,100 | ported and verified, not enabled |
| 3 | `bot.paper_bot.safety_check` | 9.3% | 5.7% | 200,000 | portable, not ported |
| 4 | `bot.strategies.ranked` | 8.8% | 4.5% | 20,000 | portable, not ported |
| 5 | `bot.paper_bot.cost_gate` | 0.2% | 0.2% | 200,000 | too small to matter (0.2% of the run, 2% needed) |
| 6 | `bot.strategies.total_score` | 3.4% | 1.6% | 180,000 | covered by bot.strategies.ranked |

The original code stays in place: set `FAST_ANYTHING_DISABLE=1` to run it, or `fast-anything disable <id>` to remove the switch.

<sub>Made with [fast-anything](https://github.com/EL4CTEO/fast-anything)</sub>
