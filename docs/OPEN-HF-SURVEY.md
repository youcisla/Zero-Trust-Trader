# The open-hf survey: 187 trading systems, triaged

**Source:** <https://quantleak.zip/open-hf>, fetched 2026-12-07. Every card on the
page was parsed (187/187); the eleven most relevant were cloned and read at source
level. This document is the record of what each one is worth to *this* tree -
Zero-Trust-Trader - and why.

**Verdicts.** `ORACLE` = an independent implementation to check our maths against.
`ADOPT` = a concrete mechanism worth porting (the mechanism, never the code).
`READ` = worth a source read, no action yet. `WATCH` = keep on the radar.
`SKIP` = not this tree's problem. Entries marked `*` are source-checked; the rest
are card-level triage, and the table says so per row.

---

## 0. The four answers

**(1) What a top professional would do here that you are not asking for.** Not
read 187 cards and nod. They would pin each candidate to a commit, read its
LICENSE before its README, read the source of the one module that matters, run
its own tests, and reproduce *one* claim against a known-answer fixture before
adopting anything. They would also reject most of the list on purpose: a
directory of 187 systems is a discovery tool, not evidence, and "111 tests pass"
has already coexisted with a wrong DSR implementation in this very list
(`ai-quant-researcher`, see `docs/audit-2026-12-04.md`). The professional output
is a decision per entry - adopt the mechanism, use it as an oracle, or refuse -
with the reason recorded so the next person does not redo it.

**(2) The rawest material they would start from.** The git repository at a
pinned commit: `LICENSE`, the source bytes of the core module, its tests, and
the fixture data - not the card, not the star count, not the README's claim. For
a numerical library, the rawest material is a *known-answer comparison* against
another implementation on the same input. That is exactly what was run here for
the indicators.

**(3) The specific methods and tools.** Shallow clone at HEAD and record the
SHA; read the licence text; read the module that owns the idea; count the tests;
run a differential test against our own implementation on one seeded series and
separate warm-up transients from persistent differences; for statistics, compare
against a second maintained package on boundary cases; for execution ideas,
check whether the assumption they model (queue position, latency) even exists in
our fill model. Record verdict, commit, evidence and the limit of the evidence.

**(4) What, other than you or me, would show the result is right.** The upstream
project's own test suite; a second independent implementation agreeing on
known-answer fixtures; the licence text for what may be reused; and our own gate
calibration (`tests/test_gate_calibration.py`) for anything that would touch the
statistics. A card's star count shows popularity, never correctness.

---

## 1. What was actually executed

| Step | Scope | Result |
| --- | --- | --- |
| Parse the page | all 187 cards | 187/187 entries with name, URL, category, licence field |
| Triage | all 187 | 8 ORACLE, 3 ADOPT, 21 READ, 25 WATCH, 130 SKIP |
| Shallow clone at HEAD | the 11 most relevant | see the commit table below |
| Source read | the 10 clones | notes in §3 |
| Differential indicator test | our `marketdata` vs `ta` | §2 |

Pinned commits (all cloned 2026-12-07, `--depth 1`, so the SHA is the upstream
HEAD of that day, not necessarily the commit the card shows):

| System | Commit | Date | Licence |
| --- | --- | --- | --- |
| ta | `a890410710` | 2026-03-18 | MIT |
| pysystemtrade | `bbf5cf823e` | 2026-11-02 | GPL-3.0 |
| pybroker | `b3aa337fea` | 2026-11-15 | Commons Clause |
| qstrader | `4c59e1584e` | 2024-06-24 | MIT |
| Riskfolio-Lib | `344b899eb7` | 2026-11-04 | Copyright notice (check before use) |
| day-trader-skill | `3d0f4ef698` | 2026-10-20 | MIT |
| volatility-trading | `0318608928` | 2024-10-21 | GPL-3.0 |
| hftbacktest | `5f3ec40b2a` | 2025-12-23 | MIT |
| vectorbt | `16eae937db` | 2026-11-28 | Commons Clause |
| QuantStats | `d1a214fb90` | 2026-11-02 | Apache-2.0 |
| grok-agents | `2f9c509788` | 2026-08-27 | MIT |

**A licence fact that decides reuse:** Commons Clause (`pybroker`, `vectorbt`) is
not an open-source licence; it forbids selling the software. GPL-3.0
(`pysystemtrade`, `volatility-trading`) would propagate to this tree. Neither is
a reason not to *read* them - it is the reason the verdict is "adopt the idea,
never the code".

---

## 2. Measured: our indicators against an independent implementation

`ta` (MIT, pure pandas) on one seeded 2,000-bar random walk, comparing our
`marketdata` functions to theirs. "Warm-up" is bars before index 500, "after" is
everything later, so a seed transient is separated from a real definitional gap.

| Indicator | Warm-up max abs diff | After 500 bars (max / mean) | Verdict |
| --- | --- | --- | --- |
| RSI(14) | 3.84 | 0 / 0 | same definition, different seed; converges exactly |
| EMA(20) | 0.045 | 0 / 0 | same |
| Bollinger(20, 2σ) | - | ~1e-13 | identical (both population σ) |
| Donchian(20) | - | 0 (after shifting theirs by one bar) | identical, and ours has no look-ahead |
| **ATR(14)** | 0.033 | **0.030 / 0.008** | **different definition: ours is the simple mean of true range; `ta`, TA-Lib and MT5 use Wilder's smoothing** |

The ATR row is the one finding with operational weight: `md.atr` feeds the stop
distance (`1.5 × ATR`), the spread/ATR veto in Tier 1, and the minimum trail step.
A persistent few-percent difference from the industry definition is not a bug in
either, but it must be a *documented choice*, and changing it moves every
measured number - a counted re-baseline, never a quiet edit.

---

## 3. Source-checked notes

**ta** (MIT) - pure-pandas indicators with no C build: the cheapest oracle for
our RSI/ATR/Bollinger. Result in §2. Its ATR is Wilder-smoothed.

**pysystemtrade** (GPL-3.0) - Rob Carver's system. `systems/forecast_scale_cap.py`
scales each rule's forecast to an average absolute value of 10 and caps at ±20,
and `systems/forecast_mapping.py` maps small forecasts to **zero** below a
threshold, explicitly because a small account cannot trade a tiny forecast.
Two lessons: (a) our `tier2_patterns.normalise` divides by *today's* best of each
family, so scores are not comparable across days - a rolling long-run scale is
the stable version; (b) on a 50 EUR account, a weak signal should round to no
trade, which is the same argument as our stand-down default.

**pybroker** (Commons Clause) - `Strategy.walkforward_split(df, windows,
lookahead, train_size)` with a documented purge: "No bar in a window's test set
is ever used to fit that window's models", and `lookahead` is re-expressed in the
bars of each model's interval. This is the purged walk-forward the 2026-12-04
audit asks us for, in a small readable implementation. Idea only; the licence
forbids reuse.

**qstrader** (MIT) - its package layout separates `alpha_model`, `portcon`,
`risk_model`, `execution` and `broker`. Our `risk_budget.py` is a report, not a
risk model; if it ever gates, it should have that seam rather than growing inside
`run_funnel`.

**Riskfolio-Lib** - a catalogue of risk measures (CVaR, CDaR, EVaR, max
drawdown, ...). Its value here is the *definitions* to choose from when
`risk_budget.py` reports more than stop risk. Its LICENSE is a copyright notice,
so read it before reusing anything.

**day-trader-skill** (MIT) - the upstream our Time Machine's slot-pool method
came from. Two things it has that we lost in the port: an explicit `--until`
flat-by time and handling for exchange early-close days (its session length is
data, not a constant), and a graded verdict sentence ("close to a coin flip",
"leans toward the target", "strongly toward the target") that reads better than
a bare number. Ours added the gates, the permutation null and costs; theirs still
has the better session calendar.

**volatility-trading** (GPL-3.0) - eight realised-volatility estimators
(close-to-close, Parkinson, Garman-Klass, Rogers-Satchell, Yang-Zhang, Hodges-
Tompkins, skew, kurtosis). Our ATR is one estimator; §2 already showed the
estimator choice is a decision, not a detail.

**hftbacktest** (MIT) - models feed/order latency and **queue position** for
fill simulation (`power_prob_queue_model` and friends). Our backtest fills stops
and targets exactly at their price, which is the optimistic bound; this is the
tool that quantifies how optimistic, if we ever want that number.

**vectorbt** (Commons Clause) - the reference for vectorised parameter sweeps;
the API design is worth reading, the licence blocks reuse.

**QuantStats** (Apache-2.0) - `stats.probabilistic_sharpe_ratio`,
`probabilistic_ratio`, `win_rate`, `profit_factor`, `sortino`: a second,
maintained definition for every metric we publish. `validation_crosscheck.py`
already uses skfolio; QuantStats is the second opinion that catches a
copy-pasted formula in either.

**grok-agents** (MIT) - a desk that deliberately does not trade. Its
`eval/precision.py` is the best idea on the whole page: base-rate arithmetic.
With a low share of genuinely good candidates, even a 90% TPR / 5% FPR verifier
yields mostly false positives - "no amount of agent orchestration moves that
number: it is set by the base rate, not by the filter". That is the quantitative
argument for this project's stand-down default, and `eval/power.py` does the
same for power with tabulated z values and no scipy.

---

## 4. What was adopted, decided or refused

1. **ATR definition - decided, not switched.** Keeping the simple mean is now an
   explicit, documented choice pinned by a test (`marketdata.atr`,
   `tests/test_math.py::TheDefinitionIsTheSimpleMeanNotWilders`). Switching to
   Wilder moves every stop, veto and trail step; it is a counted re-baseline
   with no evidence yet that it is better here. **Applied as a decision.**
2. **Tier 2 score stability - refused for now.** A rolling scale needs persisted
   per-family strength history (or a pre-registered constant), and it changes
   which candidates reach Tier 3. That is a research change that needs its own
   before/after, not a drive-by edit.
3. **Purged walk-forward - applied.** `tools/walkforward.py` (+
   `tests/test_walkforward.py`) implements the PyBroker `lookahead` idea in our
   own code: contiguous test blocks, an expanding (or rolling) train set, and a
   purge gap of at least `lookahead` bars.
4. **Base-rate arithmetic - applied.** `docs/TRIALS.md` now carries the
   precision formula and the table showing why a passing candidate is a
   proposal, not a trade.
5. **Second metric oracle - applied.** `tools/validation_crosscheck.py` checks
   our PSR against QuantStats as well as skfolio, with `periods=1` so both
   measure the non-annualised Sharpe. `quantstats==0.0.86` joined
   `requirements-validation.txt`; absence is still reported, never a pass.
6. **Session calendar - refused for now.** This MT5 build exposes no session
   API and the tree has no holiday calendar; guessing one would be worse than a
   fixed close time. It becomes worth doing when shares are a real part of the
   book.

None of these touched a gate threshold, the permutation count or
`LEGACY_TRIALS`.

---

## 5. The full inventory

Every entry on the page, grouped by the card's own category. `*` = source
checked in this pass; the rest are card-level.

### Data (40)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 42 | [a-stock-data](https://github.com/simonlin1212/a-stock-data) | Apache-2.0 | SKIP | A-share data client; not our market. |
| 49 | [QuestDB](https://github.com/questdb/questdb) | Apache-2.0 | WATCH | if tick history ever outgrows JSON/CSV, this is the shape of the answer; today our files are the right size. |
| 50 | [tectonicdb](https://github.com/0b01/tectonicdb) | See the licence file | SKIP | L2 book store; no L2 here. |
| 51 | [HFT-Orderbook](https://github.com/Crypto-toolbox/HFT-Orderbook) | MIT | READ | a compact LOB in three languages; the queue/price-level rules are the interesting part even if we have no book. |
| 52 | [limit-order-book](https://github.com/mansoor-mamnoon/limit-order-book) | See the licence file | SKIP | C++ book. |
| 55 | [roq-api](https://github.com/roq-trading/roq-api) | MIT | SKIP | C++ gateway. |
| 59 | [lse-data](https://github.com/londonstrategicedge/lse-data) | MIT | SKIP | another data vendor. |
| 60 | [tastytrade](https://github.com/tastyware/tastytrade) | MIT | SKIP | broker client. |
| 61 | [robin_stocks](https://github.com/jmfernandes/robin_stocks) | MIT | SKIP | broker client. |
| 143 | [tidyquant](https://github.com/business-science/tidyquant) | See the licence file | SKIP | R data wrapper. |
| 150 | [CCXT](https://github.com/ccxt/ccxt) | MIT | SKIP | exchange API; no exchange path in this tree. |
| 151 | [yfinance](https://github.com/ranaroussi/yfinance) | Apache-2.0 | SKIP | display-only Yahoo data; also a terms problem, see docs/ALTERNATIVES.md. |
| 152 | [OpenBB](https://github.com/OpenBB-finance/OpenBB) | See the licence file | SKIP | data terminal. |
| 153 | [AKShare](https://github.com/akfamily/akshare) | MIT | SKIP | Chinese data. |
| 154 | [Tushare](https://github.com/waditu/tushare) | BSD-3-Clause | SKIP | Chinese data. |
| 155 | [pandas-datareader](https://github.com/pydata/pandas-datareader) | See the licence file | SKIP | data readers. |
| 156 | [yahooquery](https://github.com/dpguthrie/yahooquery) | MIT | SKIP | Yahoo data. |
| 157 | [edgartools](https://github.com/dgunning/edgartools) | MIT | SKIP | SEC filings. |
| 158 | [sec-edgar-downloader](https://github.com/jadchaar/sec-edgar-downloader) | MIT | SKIP | SEC filings. |
| 159 | [FinanceToolkit](https://github.com/JerBouma/FinanceToolkit) | MIT | SKIP | fundamental statements. |
| 160 | [FinanceDatabase](https://github.com/JerBouma/FinanceDatabase) | MIT | WATCH | a symbol/asset-class metadata dump; we derive class from the broker path instead. |
| 161 | [Alpaca SDK](https://github.com/alpacahq/alpaca-py) | Apache-2.0 | SKIP | broker. |
| 162 | [ib_insync](https://github.com/erdewit/ib_insync) | BSD-2-Clause | SKIP | IB client. |
| 163 | [ib_async](https://github.com/ib-api-reloaded/ib_async) | BSD-2-Clause | SKIP | IB client. |
| 164 | [Kite Connect](https://github.com/zerodha/pykiteconnect) | MIT | SKIP | Indian broker. |
| 165 | [Hyperliquid Python SDK](https://github.com/hyperliquid-dex/hyperliquid-python-sdk) | MIT | SKIP | exchange SDK. |
| 166 | [Polymarket CLOB client](https://github.com/Polymarket/py-clob-client) | MIT | SKIP | prediction market. |
| 167 | [Cryptofeed](https://github.com/bmoscon/cryptofeed) | See the licence file | WATCH | feed normalisation across venues; the timestamp discipline is worth a look. |
| 168 | [ccapi](https://github.com/crypto-chassis/ccapi) | MIT | SKIP | C++ exchange API. |
| 169 | [python-binance](https://github.com/sammchardy/python-binance) | MIT | SKIP | exchange client. |
| 170 | [findatapy](https://github.com/cuemacro/findatapy) | Apache-2.0 | READ | Cuemacro's data plumbing: instrument mapping, timezone handling and validation of vendor frames - the same problems our marketdata.py has. |
| 171 | [ArcticDB](https://github.com/man-group/ArcticDB) | See the licence file | WATCH | versioned dataframe storage; the versioning model is what our data_hash wants to be when the bars are stored, not just fingerprinted. |
| 172 | [efinance](https://github.com/Micro-sheep/efinance) | MIT | SKIP | Chinese data. |
| 173 | [XChange](https://github.com/knowm/XChange) | MIT | SKIP | Java exchange library. |
| 174 | [alpha_vantage](https://github.com/RomelTorres/alpha_vantage) | MIT | SKIP | data vendor. |
| 175 | [finnhub-python](https://github.com/Finnhub-Stock-API/finnhub-python) | Apache-2.0 | SKIP | data vendor. |
| 176 | [Polygon client](https://github.com/polygon-io/client-python) | MIT | SKIP | data vendor. |
| 177 | [Twelve Data client](https://github.com/twelvedata/twelvedata-python) | MIT | SKIP | data vendor. |
| 178 | [quantmod](https://github.com/joshuaulrich/quantmod) | GPL-3.0 | SKIP | R charting/data. |
| 179 | [MarketData.jl](https://github.com/JuliaQuant/MarketData.jl) | See the licence file | SKIP | Julia data. |

### Research (31)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 1 | [ai-quant-researcher](https://github.com/zostaff/ai-quant-researcher) | See the licence file | READ | the structural truncation leakage test is worth porting (audit-2026-12-04 already found its DSR/CPCV wrong, so read the test, not the statistics). |
| 5 | [multi-model trading desk](https://github.com/zostaff/grok-claude-gpt-gemini-trading-desk) | MIT | SKIP | LLM desk; ours is the same idea with a citation guard. |
| 6 | [grok-agents *](https://github.com/zostaff/grok-agents) | MIT | ADOPT | a kindred design: a research desk with no order path and a sourced note. Compare how it proves the absence of a path. |
| 9 | [ZooLab](https://github.com/zostaff/zoolab) | See the licence file | SKIP | toy agents. |
| 11 | [vice-grok-desk](https://github.com/zostaff/vice-grok-desk) | MIT | SKIP | paper desk toy. |
| 13 | [reverse-research-funds](https://github.com/zostaff/reverse-research-funds) | MIT | SKIP | fund inference from filings. |
| 14 | [agent-arena](https://github.com/zostaff/agent-arena) | MIT | SKIP | virtual trading game. |
| 25 | [Vibe-Trading](https://github.com/HKUDS/Vibe-Trading) | MIT | SKIP | LLM agent app. |
| 38 | [daily_stock_analysis](https://github.com/ZhuLinsen/daily_stock_analysis) | MIT | SKIP | LLM daily note. |
| 39 | [Finance toolkit](https://github.com/shashankvemuri/Finance) | MIT | SKIP | notebooks. |
| 40 | [day-trader-skill *](https://github.com/Jakeschincariol/day-trader-skill) | MIT | READ | the upstream of our Time Machine's slot-pool method (our module says it is a port); read the original intent before changing ours. MIT. |
| 41 | [stock](https://github.com/myhhub/stock) | Apache-2.0 | SKIP | Chinese-market toolkit. |
| 43 | [crypto-rl](https://github.com/sadighian/crypto-rl) | See the licence file | SKIP | RL on LOB. |
| 44 | [example-hftish](https://github.com/alpacahq/example-hftish) | See the licence file | SKIP | Alpaca sample. |
| 45 | [HFT model with IB](https://github.com/jamesmawm/High-Frequency-Trading-Model-with-IB) | MIT | SKIP | teaching pairs model. |
| 114 | [Qlib](https://github.com/microsoft/qlib) | MIT | READ | Microsoft's quant platform: point-in-time data, rolling-window training and a clean factor interface. The data-layout discipline is the lesson. |
| 115 | [RD-Agent](https://github.com/microsoft/RD-Agent) | MIT | WATCH | LLM-driven factor mining; interesting as a record-of-trials problem, not as a tool. |
| 116 | [FinRL](https://github.com/AI4Finance-Foundation/FinRL) | MIT | SKIP | RL trading; the environment code teaches nothing about gating. |
| 117 | [FinGPT](https://github.com/AI4Finance-Foundation/FinGPT) | MIT | SKIP | LLM finance. |
| 118 | [FinRobot](https://github.com/AI4Finance-Foundation/FinRobot) | Apache-2.0 | SKIP | LLM research agents. |
| 119 | [ElegantRL](https://github.com/AI4Finance-Foundation/ElegantRL) | See the licence file | SKIP | RL library. |
| 120 | [FinRL-Meta](https://github.com/AI4Finance-Foundation/FinRL-Meta) | MIT | SKIP | RL environments. |
| 121 | [TensorTrade](https://github.com/tensortrade-org/tensortrade) | Apache-2.0 | SKIP | RL trading framework. |
| 122 | [Gym AnyTrading](https://github.com/AminHP/gym-anytrading) | MIT | SKIP | toy RL env. |
| 123 | [BTGym](https://github.com/kismuz/btgym) | LGPL-3.0 | SKIP | backtrader RL env. |
| 124 | [TradingAgents](https://github.com/TauricResearch/TradingAgents) | Apache-2.0 | WATCH | multi-agent research; the debate structure is the idea, the LLM is replaceable. |
| 125 | [AI Hedge Fund](https://github.com/virattt/ai-hedge-fund) | MIT | SKIP | LLM agent fund; no evidence discipline. |
| 126 | [Dexter](https://github.com/virattt/dexter) | See the licence file | SKIP | LLM agent. |
| 127 | [Kronos](https://github.com/shiyu-coder/Kronos) | MIT | WATCH | a time-series foundation model; only relevant as an input, never as a gate. |
| 128 | [Machine Learning for Trading](https://github.com/stefan-jansen/machine-learning-for-trading) | MIT | READ | the course notebooks: clean illustrations of leakage, walk-forward and overfitting - teaching material for the tests we write. |
| 129 | [finmarketpy](https://github.com/cuemacro/finmarketpy) | Apache-2.0 | READ | Cuemacro's event-driven backtest; small and readable. |

### Live bot (24)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 10 | [GROMO](https://github.com/zostaff/gromo) | See the licence file | SKIP | Solana agents. |
| 16 | [trading-bot](https://github.com/zostaff/trading-bot) | See the licence file | SKIP | no README, no claim. |
| 26 | [Krypto trading bot](https://github.com/ctubio/Krypto-trading-bot) | See the licence file | SKIP | C++ market making. |
| 27 | [mmb](https://github.com/purefinance/mmb) | GPL-3.0 | SKIP | exchange bot. |
| 28 | [Tribeca](https://github.com/michaelgrosner/tribeca) | See the licence file | SKIP | 9-year-old Node market maker. |
| 29 | [OctoBot market making](https://github.com/Drakkar-Software/OctoBot-Market-Making) | GPL-3.0 | SKIP | market making. |
| 32 | [godzilla](https://github.com/godzilla-foundation/godzilla-community) | Apache-2.0 | SKIP | funding-rate/MM tooling. |
| 83 | [Trade Executor](https://github.com/tradingstrategy-ai/trade-executor) | See the licence file | SKIP | execution layer. |
| 84 | [Freqtrade](https://github.com/freqtrade/freqtrade) | GPL-3.0 | READ | dry-run vs backtest parity and its 'protections' (cooldowns, max drawdown guards) are the closest thing here to our supervisor model. |
| 85 | [Freqtrade strategies](https://github.com/freqtrade/freqtrade-strategies) | GPL-3.0 | SKIP | strategy zoo; not our research. |
| 86 | [NostalgiaForInfinity](https://github.com/iterativv/NostalgiaForInfinity) | GPL-3.0 | SKIP | one large strategy file; nothing structural. |
| 87 | [Hummingbot](https://github.com/hummingbot/hummingbot) | Apache-2.0 | WATCH | order tracking and inventory state; only the state-machine discipline is relevant. |
| 88 | [OctoBot](https://github.com/Drakkar-Software/OctoBot) | GPL-3.0 | SKIP | live bot. |
| 89 | [Jesse](https://github.com/jesse-ai/jesse) | MIT | READ | backtest/live parity is its selling point; see how it keeps one strategy contract for both. |
| 90 | [Passivbot](https://github.com/enarjord/passivbot) | - | WATCH | a small, opinionated risk/sizing implementation worth skimming. |
| 91 | [Superalgos](https://github.com/Superalgos/Superalgos) | Apache-2.0 | SKIP | visual trading platform. |
| 92 | [Lumibot](https://github.com/Lumiwealth/lumibot) | GPL-3.0 | WATCH | a readable strategy API across brokers. |
| 93 | [ThetaGang](https://github.com/brndnmtthws/thetagang) | AGPL-3.0 | SKIP | options wheel. |
| 94 | [Binance trading bot](https://github.com/chrisleekr/binance-trading-bot) | Apache-2.0 | SKIP | exchange bot. |
| 95 | [OpenTrader](https://github.com/Open-Trader/opentrader) | Apache-2.0 | SKIP | crypto trading platform. |
| 96 | [PyCryptoBot](https://github.com/whittlem/pycryptobot) | Apache-2.0 | SKIP | exchange bot. |
| 97 | [Binance volatility bot](https://github.com/CyberPunkMetalHead/Binance-volatility-trading-bot) | MIT | SKIP | exchange bot. |
| 98 | [easytrader](https://github.com/shidenggui/easytrader) | See the licence file | SKIP | Chinese broker automation. |
| 99 | [ctpbee](https://github.com/ctpbee/ctpbee) | MIT | SKIP | Chinese futures. |

### Engine (23)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 17 | [StockSharp](https://github.com/StockSharp/StockSharp) | See the licence file | SKIP | C# platform, .NET stack. |
| 18 | [Fincept Terminal](https://github.com/Fincept-Corporation/FinceptTerminal) | AGPL-3.0 | SKIP | desktop terminal. |
| 19 | [QuantDinger](https://github.com/OpenByteInc/QuantDinger) | Apache-2.0 | SKIP | self-hosted stack with a live-order path; not our model. |
| 20 | [Qbot](https://github.com/UFund-Me/Qbot) | MIT | SKIP | Chinese-market workspace. |
| 21 | [OsEngine](https://github.com/AlexWan/OsEngine) | See the licence file | SKIP | C# terminal. |
| 22 | [Investing algorithm framework](https://github.com/coding-kitties/investing-algorithm-framework) | Apache-2.0 | WATCH | a small deployment hook around a backtest; see how it pins the strategy contract. |
| 23 | [VisualHFT](https://github.com/visualHFT/VisualHFT) | Apache-2.0 | SKIP | live screen. |
| 24 | [trade-frame](https://github.com/rburkholder/trade-frame) | See the licence file | SKIP | C++ sample apps. |
| 53 | [exchange-core](https://github.com/exchange-core/exchange-core) | Apache-2.0 | SKIP | matching engine; we never match. |
| 54 | [wtpy](https://github.com/wondertrader/wtpy) | MIT | SKIP | Chinese futures stack. |
| 70 | [NautilusTrader](https://github.com/nautechsystems/nautilus_trader) | LGPL-3.0 | READ | the reference for one code path from backtest to live: how it separates the engine from adapters, and how it accounts fills. |
| 71 | [LEAN](https://github.com/QuantConnect/Lean) | Apache-2.0 | READ | the most complete open engine; read the fill models and the data reader contracts, not the whole thing. |
| 72 | [VeighNa](https://github.com/vnpy/vnpy) | MIT | SKIP | Chinese futures workstation. |
| 73 | [WonderTrader](https://github.com/wondertrader/wondertrader) | MIT | SKIP | Chinese futures stack. |
| 74 | [OpenAlgo](https://github.com/marketcalls/openalgo) | AGPL-3.0 | SKIP | Indian broker bridge with a live order path. |
| 75 | [pysystemtrade *](https://github.com/robcarver17/pysystemtrade) | GPL-3.0 | ADOPT | Rob Carver's sizing: forecast scaling, volatility targeting, and a backtest that shares the live rule. The sizing chapter is the one to read. |
| 76 | [QUANTAXIS](https://github.com/yutiansut/QUANTAXIS) | MIT | SKIP | Chinese-market stack. |
| 77 | [BBGO](https://github.com/c9s/bbgo) | AGPL-3.0 | SKIP | crypto exchange bot. |
| 78 | [Barter](https://github.com/barter-rs/barter-rs) | MIT | WATCH | Rust execution toolkit with explicit risk-check points; the pre-trade check ordering is the lesson. |
| 79 | [Basana](https://github.com/gbeced/basana) | See the licence file | SKIP | crypto event loop. |
| 80 | [Blankly](https://github.com/Blankly-Finance/Blankly) | LGPL-3.0 | SKIP | broker abstraction for live trading. |
| 81 | [AutoTrader](https://github.com/kieran-mackle/AutoTrader) | GPL-3.0 | SKIP | live deployment framework. |
| 82 | [Trading Strategy](https://github.com/tradingstrategy-ai/trading-strategy) | See the licence file | READ | clean separation of data, strategy, execution and vault; its smart-contract execution is irrelevant, the structure is not. |

### Backtest (21)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 33 | [Zipline](https://github.com/quantopian/zipline) | Apache-2.0 | SKIP | archived; Reloaded is the maintained line. |
| 34 | [quant-trading](https://github.com/je-suis-tm/quant-trading) | Apache-2.0 | SKIP | notebook collection, no reusable machinery. |
| 35 | [optopsy](https://github.com/goldspanlabs/optopsy) | AGPL-3.0 | SKIP | options research; no options path here. |
| 36 | [Prediction-market backtesting](https://github.com/evan-kolberg/prediction-market-backtesting) | See the licence file | SKIP | prediction markets are not this tree's domain. |
| 37 | [paperbroker](https://github.com/philipodonnell/paperbroker) | MIT | SKIP | options paper broker. |
| 100 | [vectorbt *](https://github.com/polakowo/vectorbt) | Commons Clause | READ | vectorised sweeps: how to price thousands of parameter cells without a loop; the licence (Commons Clause) rules out copying. |
| 101 | [Backtesting.py](https://github.com/kernc/backtesting.py) | AGPL-3.0 | WATCH | small event-ish backtester; its trade accounting is a readable reference. |
| 102 | [Backtrader](https://github.com/mementum/backtrader) | GPL-3.0 | WATCH | the classic event-driven engine; its broker simulation (slippage, margin) is a useful checklist. |
| 103 | [bt](https://github.com/pmorissette/bt) | MIT | WATCH | portfolio-level backtesting with allocation trees; relevant only if we ever size more than one position. |
| 104 | [Zipline Reloaded](https://github.com/stefan-jansen/zipline-reloaded) | Apache-2.0 | WATCH | pipeline API and slippage models; the data-bundle discipline is worth reading. |
| 105 | [HftBacktest *](https://github.com/nkaz001/hftbacktest) | MIT | READ | queue-position and latency modelling on L2/L3 data: the honest way to show what a backtest overstates when it assumes fills at the touch. |
| 106 | [PyBroker *](https://github.com/edtechre/pybroker) | Commons Clause | ADOPT | walk-forward analysis built in: the out-of-sample machinery our audit says we lack, in a small Python codebase. |
| 107 | [pinkfish](https://github.com/fja05680/pinkfish) | MIT | WATCH | simple event backtester with SQLite data; readable accounting. |
| 108 | [QSTrader](https://github.com/mhallsmoore/qstrader) | MIT | READ | event-driven engine with an explicit portfolio/sizing layer - a clean example of separating signal, sizing and execution. |
| 109 | [PyAlgoTrade](https://github.com/gbeced/pyalgotrade) | See the licence file | SKIP | unmaintained. |
| 110 | [RQAlpha](https://github.com/ricequant/rqalpha) | See the licence file | SKIP | Chinese-market focus. |
| 111 | [Hikyuu](https://github.com/fasiondog/hikyuu) | Apache-2.0 | SKIP | C++/Chinese-market focus. |
| 112 | [ZVT](https://github.com/zvtvz/zvt) | MIT | SKIP | Chinese-market framework. |
| 113 | [fastquant](https://github.com/enzoampil/fastquant) | MIT | SKIP | thin wrapper over backtrader. |
| 141 | [quantstrat](https://github.com/braverock/quantstrat) | See the licence file | WATCH | R signal/rule engine; the rule-ordering model is instructive. |
| 187 | [abu](https://github.com/bbfamily/abu) | GPL-3.0 | SKIP | tutorial project, Chinese-market focus. |

### Portfolio (12)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 130 | [Riskfolio-Lib *](https://github.com/dcajasn/Riskfolio-Lib) | BSD-3-Clause | READ | a wide catalogue of risk measures (CVaR, CDaR, EVaR); check which ones our risk_budget should report and how they define them. |
| 131 | [PyPortfolioOpt](https://github.com/robertmartin8/PyPortfolioOpt) | MIT | WATCH | mean-variance and shrinkage estimators; only relevant if sizing ever stops being 0.01 lots. |
| 132 | [skfolio](https://github.com/skfolio/skfolio) | BSD-3-Clause | ORACLE | already cited by tools/validation_crosscheck.py for PSR/DSR; keep it the independent formula oracle, never a runtime dependency. |
| 133 | [cvxportfolio](https://github.com/cvxgrp/cvxportfolio) | GPL-3.0 | WATCH | multi-period portfolio optimization; not our problem while one position at a time is the policy. |
| 134 | [QuantStats *](https://github.com/ranaroussi/quantstats) | Apache-2.0 | ORACLE | the standard tear-sheet metrics; compare its Sharpe/Sortino/PSR definitions with ours before we publish any of them. |
| 135 | [Pyfolio Reloaded](https://github.com/stefan-jansen/pyfolio-reloaded) | Apache-2.0 | WATCH | the maintained pyfolio; its tearsheet layout is a good checklist of what a result page should show. |
| 136 | [Empyrical Reloaded](https://github.com/stefan-jansen/empyrical-reloaded) | Apache-2.0 | READ | small, well-tested risk/return metric implementations - a second definition to diff against QuantStats. |
| 137 | [Alphalens Reloaded](https://github.com/stefan-jansen/alphalens-reloaded) | Apache-2.0 | WATCH | factor analysis (IC, turnover, quantile returns); the shape a multi-signal study would need. |
| 138 | [ffn](https://github.com/pmorissette/ffn) | MIT | WATCH | compact performance measures; another definition to compare. |
| 139 | [Empyrial](https://github.com/ssantoshp/Empyrial) | Apache-2.0 | SKIP | a thin wrapper over the same metrics; nothing new for us. |
| 140 | [PerformanceAnalytics](https://github.com/braverock/PerformanceAnalytics) | See the licence file | WATCH | the R canonical for risk metrics; use it to settle a definition dispute. |
| 142 | [blotter](https://github.com/braverock/blotter) | See the licence file | WATCH | R trade blotter/accounting; the position-to-PnL bookkeeping pattern is the interesting part. |

### Prediction (10)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 2 | [hft-pm](https://github.com/zostaff/hft-pm) | MIT | SKIP | Polymarket market making. |
| 3 | [poly-arbitrage-bot](https://github.com/zostaff/poly-arbitrage-bot) | MIT | SKIP | Polymarket. |
| 4 | [poly-trading-bot](https://github.com/zostaff/poly-trading-bot) | MIT | SKIP | Polymarket. |
| 7 | [weather-predict-bot](https://github.com/zostaff/weather-predict-bot) | See the licence file | SKIP | Kalshi/Polymarket. |
| 8 | [hft-elon-bot](https://github.com/zostaff/hft-elon-bot) | See the licence file | SKIP | Polymarket sniper. |
| 30 | [poly-maker](https://github.com/warproxxx/poly-maker) | MIT | SKIP | Polymarket market making. |
| 31 | [Polymarket agents](https://github.com/Polymarket/agents) | MIT | SKIP | Polymarket LLM agents. |
| 56 | [prediction-market-analysis](https://github.com/Jon-Becker/prediction-market-analysis) | MIT | SKIP | prediction market data study. |
| 57 | [poly_data](https://github.com/warproxxx/poly_data) | GPL-3.0 | SKIP | Polymarket data. |
| 58 | [pmxt](https://github.com/pmxt-dev/pmxt) | MIT | SKIP | prediction market client. |

### Pricing (9)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 46 | [volatility-trading *](https://github.com/jasonstrimpel/volatility-trading) | GPL-3.0 | READ | realised-volatility estimators (close-to-close, Parkinson, Garman-Klass, Rogers-Satchell): our ATR is one estimator and the spread/ATR veto depends on it. Compare them on the same bars. |
| 47 | [optionlab](https://github.com/rgaveiga/optionlab) | GPL-3.0 | SKIP | options payoff. |
| 48 | [options-implied probability](https://github.com/Open-Lemma/options-implied-probability) | Apache-2.0 | SKIP | options. |
| 144 | [QuantLib](https://github.com/lballabio/QuantLib) | See the licence file | SKIP | pricing library; no derivatives here. |
| 145 | [FinancePy](https://github.com/domokane/FinancePy) | GPL-3.0 | SKIP | pricing library. |
| 146 | [py_vollib](https://github.com/vollib/py_vollib) | MIT | SKIP | options greeks. |
| 147 | [rateslib](https://github.com/attack68/rateslib) | See the licence file | SKIP | rates. |
| 148 | [TF Quant Finance](https://github.com/google/tf-quant-finance) | Apache-2.0 | SKIP | tensorflow quant. |
| 149 | [gs-quant](https://github.com/goldmansachs/gs-quant) | Apache-2.0 | SKIP | Goldman's SDK; not addable to this tree. |

### On-chain (8)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 12 | [curvegap](https://github.com/zostaff/curvegap) | MIT | SKIP | Solana arbitrage. |
| 15 | [mevstreamer](https://github.com/zostaff/mevstreamer) | See the licence file | SKIP | MEV. |
| 62 | [Artemis](https://github.com/paradigmxyz/artemis) | Apache-2.0 | SKIP | MEV framework. |
| 63 | [brontes](https://github.com/SorellaLabs/brontes) | Apache-2.0 | SKIP | chain analytics; the data-engineering ideas are interesting but out of scope. |
| 64 | [mev-inspect-rs](https://github.com/flashbots/mev-inspect-rs) | MIT | SKIP | MEV history. |
| 65 | [rbuilder](https://github.com/flashbots/rbuilder) | Apache-2.0 | SKIP | block building. |
| 66 | [jito-solana](https://github.com/jito-foundation/jito-solana) | Apache-2.0 | SKIP | validator client. |
| 67 | [degenbot](https://github.com/BowTiedDevil/degenbot) | MIT | SKIP | DeFi building blocks. |

### Indicators (6)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 180 | [TA-Lib Python](https://github.com/TA-Lib/ta-lib-python) | BSD-2-Clause | ORACLE | the industry's C reference for RSI/ATR/EMA/Bollinger; a differential test on a fixture is the strongest indicator evidence we can get (needs the C library). |
| 181 | [ta *](https://github.com/bukosabino/ta) | MIT | ORACLE | pure pandas, no C build: the easiest independent RSI/ATR/Bollinger to diff against ours in CI. |
| 182 | [finta](https://github.com/peerchemist/finta) | LGPL-3.0 | ORACLE | second pure-Python indicator set; agreement between ta, finta and us is stronger than either alone. |
| 183 | [stockstats](https://github.com/jealous/stockstats) | See the licence file | ORACLE | another independent implementation, useful for the degenerate cases (flat series, zero range). |
| 184 | [Tulip Indicators](https://github.com/TulipCharts/tulipindicators) | LGPL-3.0 | ORACLE | C library with published formulas; a third opinion when two Python libraries agree by copying each other. |
| 185 | [TTR](https://github.com/joshuaulrich/TTR) | GPL-2.0 | ORACLE | the R reference quantmod uses; good for spot-checking a formula by hand, not for CI. |

### Index (3)

| # | system | licence | verdict | what we can learn |
| --- | --- | --- | --- | --- |
| 68 | [awesome-systematic-trading](https://github.com/paperswithbacktest/awesome-systematic-trading) | See the licence file | READ | a maintained map of the field; use it to find the one library that solves a problem, then read that library. |
| 69 | [financial-machine-learning](https://github.com/firmai/financial-machine-learning) | See the licence file | READ | the ML-finance map; same rule - discovery only. |
| 186 | [Awesome Quant](https://github.com/wilsonfreitas/awesome-quant) | See the licence file | READ | the broadest map; useful for a yearly sweep, not for a decision. |


---

## 6. Limits

- **Depth:** 11 of 187 were read at source level. The other 177 have a verdict
  from the card's own description plus knowledge of the project - a triage, not
  an audit. The table marks the difference.
- **Pinning:** clones are upstream HEAD on 2026-12-07, not the commit the card
  shows; a project can change after this document.
- **Tests:** none of the upstream test suites were run, and no upstream code was
  copied into this tree.
- **The indicator comparison** is one implementation (`ta`), one seeded series,
  one timeframe of data. It establishes a difference, not its size on every
  instrument.
- **Cards are not evidence:** star counts, "NEW", and one-line descriptions
  were used only to decide what to read, never as a reason something is good.
