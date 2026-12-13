# fast-anything applied to the whole repo (2026-12-13)

Tool: [EL4CTEO/fast-anything](https://github.com/EL4CTEO/fast-anything)
**v1.8.1**, pinned exactly (`@el4cteo/fast-anything@1.8.1` from npm,
repository field verified against the GitHub repo; installed locally
with `--ignore-scripts`, not from fast-anything.com, no curl|sh).
Rust 1.100.1 (official rustup-init binary, SHA-256 verified against
static.rust-lang.org), Node v24.22.1, Python 3.12.3, bun 1.4.4.
Profiling ran with no production secrets in the environment.

Method, per the tool: *don't rewrite it in Rust — profile, port the
hot 5%, prove they behave the same.* Workloads are repeatable and
network-free, built from real code paths:

- TypeScript: `scripts/fast-anything-workload.ts`
  (`node --import ./scripts/test-register.mjs scripts/fast-anything-workload.ts`)
- Python: `scripts/fast-anything-workload.py` (`python3 scripts/fast-anything-workload.py`)

Both workloads print a sink value; it was identical before and after
every change below (TS `74490687.55015363`, Python `1927332.7544975234`).

## TypeScript / Next.js app — profile

`fast-anything scan` on the TS workload (6.77s under the profiler):

| # | function | total | self | verdict |
|---|---|---|---|---|
| 1 | `searchUniverse` | 31.8% | 14.3% | port it |
| 2 | `decisionsToCsv` | 16.7% | 1.8% | time in callees |
| 3 | `evidenceSummary` | 16.2% | 6.5% | port it |
| 4 | `rankByMomentum` | 6.0% | 3.4% | port it |
| 5 | `csvCell` | 6.1% | 4.2% | port it |
| 6 | `defaultScanSet` | 5.6% | 2.5% | port it |
| 7 | `summarizePortfolio` | 2.6% | 1.8% | time in callees |
| 8 | `momentum` | 0.8% | 0.5% | too small |
| 9 | `estimateCosts` | 0.2% | 0.1% | too small |

The rest of a real request is network I/O (Yahoo, eToro, DeepSeek,
Jev, SEC, news RSS) — no port speeds that up, and none was attempted.

### Rust port attempted: `searchUniverse` — verified, then beaten by TS

Crate: `fast-anything/ports/search-universe/` (napi-rs, catalogue
embedded, precomputed normalised index).

- First verify vs the original TS: **629/629 calls identical**
  (400 recorded + 100 held out + 42 edge cases + 87 derived),
  **1.5× faster** per call (656.1µs JS → 428.8µs Rust).
- The profile showed the real waste was re-normalising all 877
  instruments on every query. Fixing that in TypeScript (precomputed
  search index in `src/lib/universe.ts`, identical scoring/order)
  dropped `searchUniverse` from 31.8% to ~4% of the workload.
- Re-recorded and re-verified against the optimised TS:
  **629/629 identical again**, but now **46.6µs JS vs 444.9µs Rust —
  the port is 9.5× slower**, because returning full instrument
  objects across napi costs more than the search itself.
- **Decision: Rust port stays OFF in production.** Native bindings
  also do not deploy reliably on Vercel serverless, and the GitHub
  push tool rejects binaries, so enabling it would risk the live
  deployment for a slowdown. The crate is kept for local/CI
  experimentation only. This is the tool working as designed:
  *nothing enabled until all match, a slower port stays off.*

### Optimisations shipped in TypeScript instead (deployable on Vercel)

- `searchUniverse`: precomputed normalised index (above).
- `evidenceSummary`: repeated filter/map passes → one accumulating
  pass, same counts and same floating-point sum order.
- `decisionsToCsv`/`csvCell`: `includes` checks instead of regex on
  the common path.
- `rankByMomentum`: decorate-sort-undecorate.
- `defaultScanSet`: static catalogue sample computed once, copy returned.

Whole TS workload: **~6.5s → ~3.35s (≈1.95×)**, sink identical,
`npm test` 59/59 + callback PASS. No decision logic, gate, Risk veto,
cost gate or parser behaviour changed — these are pure-function
optimisations with identical outputs, covered by the existing tests.

## Python pipeline — profile

`fast-anything scan` on the Python workload (11.12s under profiler):

| # | function | total | self | calls | verdict |
|---|---|---|---|---|---|
| 1 | `bot.news_scan.score` | 64.3% | 14.4% | 300 | port it |
| 2 | `bot.cross_asset_scan.momentum` | 11.7% | 4.5% | 263,100 | port it |
| 3 | `bot.paper_bot.safety_check` | 9.3% | 5.7% | 200,000 | portable, not ported |
| 4 | `bot.strategies.ranked` | 8.8% | 4.5% | 20,000 | portable, not ported |
| 5 | `bot.paper_bot.cost_gate` | 0.2% | 0.2% | 200,000 | too small |

### Rust port enabled (locally): `bot.news_scan.score` — 4.4×

Crate: `fast-anything/ports/news-score/` (PyO3).
Verify: **506/506 calls identical** (240 recorded + 60 held out +
6 edge + 200 derived), **9.1ms → 2.1ms per call (4.4×)**.
Whole Python workload bench (`fast-anything bench --runs 2`, A/A
control ±1.4%): **4.87s → 2.74s, 1.8× faster end to end**, sink
identical. Full generated report: `fast-anything/report-python.md`.

`bot/news_scan.py` carries the fast-anything loader: it uses the Rust
port only if a built `fa_bot_news_scan_score` module is present in
`.fast/lib/` or `fast-anything/lib/`; otherwise it silently falls
back to the original Python. **`FAST_ANYTHING_DISABLE=1` always runs
the original.** The native binary is never committed (`.gitignore`
covers `.fast/` and `fast-anything/lib/`), so a fresh clone behaves
exactly as before until someone builds the port:

```bash
cargo build --release --manifest-path fast-anything/ports/news-score/Cargo.toml
mkdir -p fast-anything/lib
cp fast-anything/ports/news-score/target/release/libfa_bot_news_scan_score.so \
   fast-anything/lib/fa_bot_news_scan_score.so   # .dylib/.dll on macOS/Windows
```

### Rust port verified but NOT enabled: Python `momentum`

Crate: `fast-anything/ports/python-momentum/`.
Verify: **765/765 identical** (400 recorded + 100 held out + 65 edge
+ 200 derived; edge cases caught Python returning int `0`, not
`0.0`, for short series — port reproduces that). Per call:
3.8µs Python vs 4.1µs Rust — **1.1× slower**, FFI cost exceeds the
work. Stays off. Porting its caller (batch scan) is the future option.

## Not ported, and why

- Network/I/O code (Yahoo, eToro, DeepSeek/Jev, SEC, RSS, Upstash):
  waiting, not computing.
- Trading decision gates, Risk veto, cost gate, AI parsers: small
  share of CPU, highest correctness stakes. `estimateCosts` was
  0.2–0.4% — porting it risks behaviour drift for nothing.
- `safety_check` / `ranked` (Python): portable, but they are legacy
  pipeline code (AGENTS.md: preserved for audit, no new features);
  `score` was the 64% hot spot that mattered.
- Three.js orb, charts, React rendering: GPU/browser-bound, not in
  these CPU workloads.
- Original ~187-file Python research pipeline at repo root: its hot
  paths are the same momentum/score shapes profiled here; the
  verified-but-slower momentum port is the evidence that per-call
  FFI ports do not help it. Batch-level ports would need a separate
  pre-registered trial.

## Disable / revert

- Python Rust score: `FAST_ANYTHING_DISABLE=1`, or delete
  `fast-anything/lib/`, or `fast-anything disable bot.news_scan.score`.
- TS optimisations: plain TypeScript, revert the commit; outputs are
  identical either way.
- Nothing here touches live trading: paper trading only, no real orders,
  `live_trading_enabled: false`, no order endpoint added.
