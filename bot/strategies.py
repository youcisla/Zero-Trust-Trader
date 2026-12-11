#!/usr/bin/env python3
"""
Zero-Trust Trader v4 — Strategy library + ranking.

Every strategy is scored 0-100 on 12 dimensions (each 0-10, weighted
equally in the total shown here; the breakdown is what matters, not the
headline number). Scores are OUR judgement of the published evidence
as of 2026-12-11, not a measurement of this repo, and NOT a promise
of future profit. A high score means "the evidence base is stronger
and the failure modes are better understood", never "this will win".

Dimensions (0-10 each):
  evidence_oos   out-of-sample / pre-registered evidence
  sample_size    number of independent trades / years
  cost_adjusted  return after realistic costs (spread, fees, slippage, tax)
  drawdown       worst drawdown / recovery time
  win_rate       win rate + payoff asymmetry (avg win / avg loss)
  sharpe_dsr     Sharpe and Deflated Sharpe Ratio (multiple-testing aware)
  pbo_risk       Probability of Backtest Overfitting (low = good; scored inverted)
  data_quality   data is clean, survivorship-free, point-in-time
  liquidity      can a retail account actually trade it at size
  crowding       how crowded / arbitraged-away the edge is
  regime_dep     works across regimes, or dies in one (low dependence = good)
  live_paper     live/paper evidence from this project (0 until we have it)

Default strategy = highest-scoring paper-tested one, auto ONLY in
Demo/paper mode. The user can choose any strategy in the dashboard;
choosing one never enables live trading.

RESEARCH FINDINGS WIRED INTO THESE SCORES (see docs/research.md §6):
  * Wang et al., arXiv 2611.19530 (14 Nov 2026): 91 LLM trading-agent runs,
    6 models, 4 vendors, 3 regimes — 0 of 91 had significant 4-factor alpha;
    median 78% of return was market/style exposure. LLM agents earn beta,
    not alpha. That is why the edge here must come from deterministic rules
    + the Risk veto, with DeepSeek/Jev as votes only — never from the LLM.
  * Momentum crashes: Mar-Apr 2009 -42%/-46%; 1932 -61%/-74%.
  * Factor decay (McLean-Pontiff): returns 58% lower after publication;
    new factors should clear t > 3.0 (Harvey-Liu-Zhu).
  * PEAD look-ahead trap: +32 bp/trade by calendar date, -6.7 bp replayed
    by publication minute. News sentiment IR fell 0.76 (2003-07) to 0.25
    (2008-17), -66%. Pairs: CQF rebuild found nothing worth trading in
    three universes.
"""
RESEARCH_FINDINGS = {
    "wang_llm_alpha": "Wang et al. arXiv 2611.19530: 0 of 91 LLM trading-agent runs had significant 4-factor alpha; median 78% of return was market/style exposure. LLMs earn beta, not alpha — the edge must come from deterministic rules + Risk veto.",
    "momentum_crash": "Momentum crashes: Mar-Apr 2009 -42%/-46%; 1932 -61%/-74%.",
    "factor_decay": "Factor decay (McLean-Pontiff): returns 58% lower after publication; new factors should clear t > 3.0.",
    "pead_trap": "PEAD look-ahead trap: +32 bp/trade by calendar date, -6.7 bp replayed by publication minute.",
    "news_ir_decay": "News sentiment long-short IR fell 0.76 (2003-07) to 0.25 (2008-17), -66%.",
}

import json

# Scores are documented judgements, with the reason in each entry.
# Sources: see docs/strategies.md (Moskowitz-Ooi-Pedersen 2012, Asness et al.,
# Carver, Lopez de Prado, and the project's own backtests — all cited there).
STRATEGIES = [
    {
        "id": "ts_momentum_12m1m", "name": "Time-series momentum (12m - 1m)",
        "family": "Momentum / trend", "universe": "Cross-asset: equities, bonds, FX, commodities",
        "description": "Buy what has risen over 12m excluding the last month, if above its 200-day average. The only cross-asset signal with a large published literature.",
        "scores": {"evidence_oos": 8, "sample_size": 9, "cost_adjusted": 6, "drawdown": 5, "win_rate": 6, "sharpe_dsr": 6, "pbo_risk": 7, "data_quality": 8, "liquidity": 9, "crowding": 5, "regime_dep": 5, "live_paper": 0},
        "evidence": "Moskowitz-Ooi-Pedersen (2012), 1965-2012, 58 markets. In this project: USO +98% 12m (2026) — but that was an oil war shock, not a repeatable signal.",
        "failure_modes": "Momentum crashes: Mar-Apr 2009 -42%/-46%, 1932 -61%/-74% (losers +163% vs winners +8% in Mar-May 2009). Whipsaw in sideways markets, crowded in 2026. Needs a trend filter, long-only construction, and a cost gate.",
        "cost_note": "Monthly rebalance, liquid ETFs — costs ~0.1-0.3%/trade. Cost gate: reject if cost > 1/3 of expected edge.",
    },
    {
        "id": "quality_value", "name": "Quality + value (ROE, margin, low debt)",
        "family": "Factor", "universe": "CAC 40 + S&P 500 large caps",
        "description": "Buy profitable, low-debt companies at a reasonable price: ROE >10%, margin >10%, debt/equity <1.5. Slow, diversified, held for months.",
        "scores": {"evidence_oos": 7, "sample_size": 8, "cost_adjusted": 7, "drawdown": 6, "win_rate": 6, "sharpe_dsr": 6, "pbo_risk": 7, "data_quality": 6, "liquidity": 9, "crowding": 5, "regime_dep": 6, "live_paper": 0},
        "evidence": "Quality/momentum were the strongest factors (~3pp/yr since 1994 in one source); value disappoints after costs/taxes. This project's scan: PSX, AI.PA, KO passed the quality gate on 2026-12-11.",
        "failure_modes": "Value traps (cheap for a reason); factor decay — McLean-Pontiff: returns 58% lower after publication, new factors should clear t > 3.0; accounting data lags and can mix periods (known SEC flaw in fundamentals.py); a factor can be negative for a decade (value drew down 55% by mid-2020).",
        "cost_note": "Low turnover — costs are small. The risk is a bad company, not a bad fill.",
    },
    {
        "id": "trend_200d", "name": "200-day trend filter (buy above, cash below)",
        "family": "Trend", "universe": "Broad indices (SPY, CAC 40)",
        "description": "Hold the index when above its 200-day average, otherwise hold cash/T-bills. The simplest trend rule in the literature.",
        "scores": {"evidence_oos": 7, "sample_size": 9, "cost_adjusted": 7, "drawdown": 7, "win_rate": 5, "sharpe_dsr": 6, "pbo_risk": 8, "data_quality": 9, "liquidity": 10, "crowding": 6, "regime_dep": 6, "live_paper": 0},
        "evidence": "Long published history; reduces drawdown more than it adds return. Very few parameters, so low overfitting risk.",
        "failure_modes": "Whipsaw: repeated false exits in choppy markets eat returns in costs and missed rebounds.",
        "cost_note": "Few trades per year; costs negligible. Tax in France: selling to cash realises gains (PFU 31.4%).",
    },
    {
        "id": "mean_reversion_rsi", "name": "Mean reversion (RSI-14 oversold)",
        "family": "Mean reversion", "universe": "Liquid large caps / FX",
        "description": "Buy when RSI-14 is deeply oversold, sell on recovery. Bets that a sharp fall snaps back.",
        "scores": {"evidence_oos": 4, "sample_size": 6, "cost_adjusted": 4, "drawdown": 3, "win_rate": 6, "sharpe_dsr": 3, "pbo_risk": 4, "data_quality": 7, "liquidity": 8, "crowding": 4, "regime_dep": 3, "live_paper": 0},
        "evidence": "This project's own tests: ETHAUD/RSI z=-0.18 (5,000 bars) and z=-0.50 (15,000 bars) — no edge found. Short-horizon mean reversion is crowded and cost-sensitive.",
        "failure_modes": "Catching a falling knife: oversold can stay oversold, then fall further. Worst drawdowns of any family here.",
        "cost_note": "Frequent trades on short timeframes; spread is a large share of the move (EURUSD M15 spread ~16% of ATR in the original repo).",
    },
    {
        "id": "breakout_donchian", "name": "Donchian breakout (20-day high)",
        "family": "Breakout / trend", "universe": "FX, commodities",
        "description": "Buy a 20-day high, sell a 20-day low. Classic trend-following entry.",
        "scores": {"evidence_oos": 6, "sample_size": 7, "cost_adjusted": 4, "drawdown": 4, "win_rate": 4, "sharpe_dsr": 4, "pbo_risk": 5, "data_quality": 7, "liquidity": 7, "crowding": 5, "regime_dep": 4, "live_paper": 0},
        "evidence": "Original repo: Donchian-20 + EMA50/200 was a core family; cost per 1R was 61.2% on M1, 20.9% on M15, 3.3% on H4 — timeframe decides whether it survives costs.",
        "failure_modes": "False breakouts in range-bound markets; win rate is low (~35-45%), so it needs the few big winners to pay for many small losses.",
        "cost_note": "Only viable on H4+ timeframes for retail spreads. M1/M15 costs kill it.",
    },
    {
        "id": "pairs_statarb", "name": "Pairs / statistical arbitrage",
        "family": "Relative value", "universe": "Cointegrated pairs (e.g. two oil majors)",
        "description": "Buy the cheap leg, sell the expensive leg of a cointegrated pair; profit when the spread reverts.",
        "scores": {"evidence_oos": 5, "sample_size": 5, "cost_adjusted": 3, "drawdown": 5, "win_rate": 6, "sharpe_dsr": 4, "pbo_risk": 4, "data_quality": 5, "liquidity": 7, "crowding": 3, "regime_dep": 4, "live_paper": 0},
        "evidence": "Works in textbooks; in practice pairs break (mergers, regime change, one leg's fundamentals change). A CQF rebuild found nothing worth trading in three universes (S&P 500 stocks, ETFs, commodity futures). Gatev et al. ~11%/yr 1962-2002, declined later.",
        "failure_modes": "Cointegration breaks without warning; a 'cheap' leg can be cheap because it is dying. Two legs = two spreads + borrow costs.",
        "cost_note": "Short leg needs borrow; both legs pay spread. Retail costs usually erase the small spread edge.",
    },
    {
        "id": "news_event", "name": "News / event-driven (earnings, filings)",
        "family": "Event", "universe": "Single names with news flow",
        "description": "Trade on earnings surprises, filings, and news — with a human/AI read of the actual event, not a keyword count.",
        "scores": {"evidence_oos": 5, "sample_size": 6, "cost_adjusted": 4, "drawdown": 4, "win_rate": 5, "sharpe_dsr": 4, "pbo_risk": 4, "data_quality": 4, "liquidity": 7, "crowding": 3, "regime_dep": 5, "live_paper": 0},
        "evidence": "Post-earnings drift is documented (top-decile surprise beats bottom by 4-8% over 60 days), but the market moves in seconds. PEAD look-ahead trap: +32 bp/trade by calendar date, -6.7 bp replayed by publication minute. News sentiment long-short IR fell 0.76 (2003-07) to 0.25 (2008-17), -66%. Keyword sentiment here was noisy (Phillips 66: -16 despite positive headlines).",
        "failure_modes": "Latency: you are last. Headline sentiment is not the event — the numbers in the filing are, and they need a real read.",
        "cost_note": "Event moves are fast and spreads widen around them. Slippage is the main cost.",
    },
    {
        "id": "meme_sniper", "name": "Meme-coin launch sniping",
        "family": "Speculative", "universe": "New Solana tokens",
        "description": "Buy new Solana tokens at launch and sell fast. Included so the score can say, honestly, how bad it is.",
        "scores": {"evidence_oos": 1, "sample_size": 8, "cost_adjusted": 1, "drawdown": 1, "win_rate": 2, "sharpe_dsr": 1, "pbo_risk": 2, "data_quality": 5, "liquidity": 2, "crowding": 1, "regime_dep": 2, "live_paper": 0},
        "evidence": "VaultX sniper study (2026-11-19): buying new Solana coins at launch lost in almost every setting; copy-trading the best wallet lost 17%/trade even 0.5s late. DEV paper test: 16 bots, 2,639 trades, 0 profitable. 76,000 of 100,000 Solana tokens in H1 2025 were rugs.",
        "failure_modes": "Rugs, honeypots, bundled launches, snipers, MEV/sandwich, drainers, liquidity pulls. Insiders (pre-launch holders, pool creators) take the money; late buyers pay for it.",
        "cost_note": "Costs are the trade: priority fees + slippage + 1% fees on thin liquidity. Expected value is negative after costs in every replay we found.",
    },
    {
        "id": "diversified_factor", "name": "Diversified factor blend (momentum + quality, monthly)",
        "family": "Factor blend", "universe": "Cross-asset ETFs + quality large caps",
        "description": "Hold a monthly-rebalanced blend of the two best-evidenced factors (momentum + quality), diversified across assets. The boring, diversified default.",
        "scores": {"evidence_oos": 8, "sample_size": 8, "cost_adjusted": 7, "drawdown": 6, "win_rate": 6, "sharpe_dsr": 7, "pbo_risk": 7, "data_quality": 8, "liquidity": 9, "crowding": 5, "regime_dep": 6, "live_paper": 0},
        "evidence": "Value + momentum are negatively correlated (Asness et al.), so blending them smooths returns. Diversification is the only free lunch in the literature.",
        "failure_modes": "Still loses money in bad years; factors can both be negative for years. Boring is a feature — it is also why people abandon it at the worst time.",
        "cost_note": "Monthly rebalance of liquid ETFs; costs low. This is the default strategy in the dashboard.",
    },
]

DIMENSIONS = ["evidence_oos", "sample_size", "cost_adjusted", "drawdown",
              "win_rate", "sharpe_dsr", "pbo_risk", "data_quality",
              "liquidity", "crowding", "regime_dep", "live_paper"]
DIMENSION_LABELS = {
    "evidence_oos": "Out-of-sample evidence", "sample_size": "Sample size",
    "cost_adjusted": "Return after costs", "drawdown": "Drawdown / recovery",
    "win_rate": "Win rate + payoff", "sharpe_dsr": "Sharpe / Deflated Sharpe",
    "pbo_risk": "Overfitting risk (low = good)", "data_quality": "Data quality",
    "liquidity": "Liquidity / tradability", "crowding": "Crowding",
    "regime_dep": "Regime independence", "live_paper": "Live / paper evidence here",
}


def total_score(s):
    return round(sum(s["scores"].values()) / len(DIMENSIONS) * 10, 1)


def ranked():
    out = []
    for s in STRATEGIES:
        out.append({**s, "total": total_score(s),
                    "breakdown": [{"key": k, "label": DIMENSION_LABELS[k], "score": s["scores"][k]} for k in DIMENSIONS]})
    return sorted(out, key=lambda x: x["total"], reverse=True)


def get(strategy_id):
    for s in ranked():
        if s["id"] == strategy_id:
            return s
    return None


def default_strategy():
    return ranked()[0]


if __name__ == "__main__":
    for s in ranked():
        print(f"{s['total']:5.1f}  {s['name']} ({s['family']})")
        for b in s["breakdown"]:
            print(f"        {b['label']:28} {b['score']}/10")
        print(f"        Evidence: {s['evidence']}")
        print(f"        Fails when: {s['failure_modes']}")
