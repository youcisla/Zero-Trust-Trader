# External research study — je-suis-tm/quant-trading (v0)

Source: https://github.com/je-suis-tm/quant-trading · accessed 2026-12-09 ·
11.4k stars, 859 commits, branch `master`.

## Licence and adoption constraints

- **Apache-2.0.** Reuse of code requires attribution + NOTICE preservation.
  Standing repo rule (Dec-4 audit N15/§5): any external tool enters only after a
  licence decision **and** a known-answer oracle; upstream green tests prove nothing.
  Default disposition: **reimplement from the paper/math with citation**, copy code
  only when a byte-level oracle comparison is cheaper than a rewrite.

## Declared assumptions (confirmed by reading the README)

> "all scripts are historical data backtesting/forward testing … The assumption is
> that all trades are frictionless. No slippage, no surcharge, no illiquidity."

**This assumption is inherited by nothing.** ZTT's versioned `CostModel` (spread,
commission, swap, slippage, per-side charges; commission/swap refused on the gate
path) is the authority; any adopted concept is evaluated under ZTT's cost-stress grid
(0.5×–3×) and its corrected gates. Data sources upstream (Bloomberg/Eikon, HistData,
Stooq, Reddit WSB) are also **not** adopted wholesale: WSB-class sources are
lower-confidence untrusted evidence per the mission's news rules.

## Strategy inventory and initial disposition

| Upstream strategy | Family | Disposition | Rationale |
|---|---|---|---|
| MACD, Awesome Oscillator | momentum/MA cross | **defer** | candidate future family only via promotion protocol; power analysis + plateau diagnostics required first; no evidence of edge on ZTT's universe yet |
| RSI pattern recognition | momentum/pattern | **defer** | RSI already in session matrix (tier2); pattern layer is a research-lane hypothesis, not a gate change |
| Bollinger Bands (pattern/vol) | volatility/mean-reversion | **defer** | BB already in session matrix; expansion/contraction regime use belongs to E4 regime intelligence as a *diagnostic*, never a gate |
| Heikin-Ashi | momentum smoothing | **reject (for now)** | repainting-adjacent smoothing conflicts with ZTT's completed-bar/time discipline; would need leakage audit proof |
| London Breakout, Dual Thrust | opening-range breakout | **defer** | intraday ORB fits the 05:00–17:00Z session structure conceptually; requires tick-level cost realism first (open N5) |
| Parabolic SAR | trend stop-and-reverse | **defer** | recursive indicator; only as a managed-exit candidate under promotion protocol |
| Shooting Star / hammer patterns | candlestick patterns | **reject** | subjective definitions, low statistical defensibility vs permutation gates; not worth trial budget |
| Pair trading / stat-arb (Engle-Granger) | stat-arb | **defer** | cointegration family is the strongest *new* candidate scientifically; blocked on multi-symbol data pipeline + N4 holdout discipline |
| Monte Carlo project | simulation | **already present** | ZTT's timemachine implements this role with 1,000-permutation locks; no adoption needed |
| Options Straddle, VIX Calculator | options/vol | **N/A** | FX/spot scope; no options chain data authorized |
| Portfolio Optimization, Smart Farmers, Wisdom of Crowds | allocation/alt-data | **defer/reject** | portfolio-level allocation is owner-gated (Phase 5); alt-data requires licensed sources (E4 constraints) |

## What the study contributes immediately

1. Confirms ZTT's gate architecture (Bonferroni/permutation/de-correlation) is stricter
   than anything upstream offers — **nothing upstream may replace a gate** (DSR/PSR
   are diagnostics only).
2. Supplies a concrete candidate backlog for the promotion protocol: stat-arb pairs and
   session ORB families, each requiring the Phase-2 cost/data prerequisites first.
3. Validates the frictionless-warning: upstream equity-curve claims must never be
   quoted as ZTT expectations.

## Open items for v1 of this study

- Read actual implementations (not READMEs) for MACD/BB/pair-trading math and record
  known-answer fixtures for any concept promoted to research-lane evaluation.
- Cross-check upstream papers' primary sources (Wilder, Engle-Granger) and record
  citations per the mission's source discipline.
- Licence text review: confirm no Commons-Clause/BSL/AGPL files hide inside project
  subdirectories before any code-adjacent borrowing.
