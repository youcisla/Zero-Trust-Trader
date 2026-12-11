# Strategies — library, ranking, and what the scores mean

**Research date: 2026-12-11. Scores are judgements of the published evidence, not a measurement of this repo, and not a promise of future profit. A high score means "the evidence base is stronger and the failure modes are better understood".**

## The 12 scoring dimensions (each 0–10, total = mean × 10)

| Dimension | What it asks |
|---|---|
| Out-of-sample evidence | Was it tested on data the author had not seen when designing it? Pre-registered? |
| Sample size | How many independent trades / years? (More = less luck) |
| Return after costs | Return after spread, fees, slippage, and (in France) tax. Before-cost returns do not count. |
| Drawdown / recovery | Worst fall, and how long to recover. |
| Win rate + payoff | Win rate AND average win / average loss. A 40% win rate can win if winners are 3× losers. |
| Sharpe / Deflated Sharpe | Sharpe, adjusted for how many strategies were tried (Lopez de Prado's Deflated Sharpe Ratio). Trying 568 strategies and reporting the best is not evidence. |
| Overfitting risk (PBO) | Probability of Backtest Overfitting — low risk scores high. |
| Data quality | Clean, survivorship-free, point-in-time data? Or data that leaks the future? |
| Liquidity / tradability | Can a retail account trade it at size without moving the price? |
| Crowding | How many others are doing the same thing? Crowded edges decay. |
| Regime independence | Does it work across regimes, or die in one (e.g. momentum in a crash)? |
| Live / paper evidence here | Evidence from THIS project. Currently 0/10 for every strategy — we have not earned a point here yet. That is honest, and it caps every total at ~92. |

## The ranking (2026-12-11, see `bot/strategies.py`)

| Rank | Strategy | Total /100 | Why it ranks there |
|---|---|---|---|
| 1 | 200-day trend filter | 66.7 | Fewest parameters, lowest overfitting, liquid, cheap. Reduces drawdown more than it adds return. |
| 2 | Diversified factor blend (momentum + quality, monthly) | 64.2 | Best-evidenced factors, negatively correlated, diversified. Still loses money in bad years. |
| 3 | Time-series momentum (12m − 1m) | 61.7 | Large literature (Moskowitz–Ooi–Pedersen 2012, 58 markets, 1965–2012). Crowded, crash-prone. |
| 4 | Quality + value | 60.8 | Strong factor evidence; value disappoints after costs/taxes; accounting data lags. |
| 5 | Donchian breakout (20-day) | 47.5 | Costs decide it: 61% of 1R on M1, 21% on M15, 3% on H4 in the original repo. |
| 6 | Mean reversion (RSI-14) | 43.3 | This project's own tests found no edge (ETHAUD z=-0.18, -0.50). |
| 7= | Pairs / stat-arb | 42.5 | Pairs break without warning; borrow + two spreads erase the edge for retail. |
| 7= | News / event-driven | 42.5 | Market moves in seconds; free RSS is last. Keyword sentiment was noisy here. |
| 9 | Meme-coin launch sniping | 21.7 | Every replay lost money. Insiders take it; late buyers pay for it. Included so the score can say so. |

**Default strategy: 200-day trend filter** (highest-ranked). It is auto ONLY in Demo/paper mode. The user can choose any strategy in the dashboard; choosing one never enables live trading.

## Evidence base

- Moskowitz, Ooi, Pedersen (2012), time-series momentum across 58 markets, 1965–2012.
- Asness et al., value + momentum negatively correlated; quality/momentum ~3pp/yr since 1994 in one source, value disappointing after costs/taxes.
- Carver, cost gate: reject if expected round-trip cost > 1/3 of expected edge.
- Lopez de Prado: purged cross-validation with embargo, Deflated Sharpe Ratio, Probability of Backtest Overfitting, triple-barrier labelling.
- This project's own evidence: original repo — 187 files, 568 tests, best z=+2.40 refused vs corrected bar z=3.92; HNR1d.DE, ETHAUD/RSI, XAUUSD/Bollinger (see PROFESSIONAL_PLAN.md). Forward test FORWARD-0001: 1 open / 31 closed, mean R -0.7663 as of 2026-12-07.
- Meme coins: VaultX sniper study (2026-11-19, https://www.vaultx.llc/research/sniper-study) — buying new Solana coins at launch lost in almost every setting; copy-trading the best wallet lost 17%/trade even 0.5s late. DEV paper test (https://dev.to/timothymycompc/i-ran-16-paper-memecoin-bots-for-two-weeks-all-16-lost-heres-who-actually-makes-the-money-2bbj): 16 bots, 2,639 trades, 0 profitable. 100,000 Solana tokens H1 2025: 76,000 rugs, ≥$151M taken.

## Failure modes, per family

See `bot/strategies.py` — every strategy lists its failure modes and cost note. The common ones: momentum crashes, whipsaw, value traps, falling knives, pair breaks, latency, rugs. No strategy here is "safe". The ranking is a ranking of *evidence*, not of safety.

## How a score changes (self-evolution, frozen rules)

A score changes only after a NEW pre-registered out-of-sample paper trial (≥50 signals, frozen rules, costs included). Re-tuning a failed strategy on the same data/window is forbidden — that is backtest overfitting, and it is how a 21.7 becomes a fake 80. See `docs/architecture.md`.
