// Strategy library + ranking (spec: docs/strategies.md).
// Written fresh for the Next.js rewrite. Scores are judgements of the
// published evidence as of 2026-12-11 — not a measurement of this repo
// and NOT a promise of future profit. A high score means "the evidence
// base is stronger and the failure modes are better understood".
// Every strategy scores 0/10 on live/paper evidence here: we have not
// earned a point yet, which caps every total at ~92. That is honest.

import type { Strategy } from "./types";
import { RESEARCH } from "./research";

export const DIMENSIONS: { key: string; label: string }[] = [
  { key: "evidence_oos", label: "Out-of-sample evidence" },
  { key: "sample_size", label: "Sample size" },
  { key: "cost_adjusted", label: "Return after costs" },
  { key: "drawdown", label: "Drawdown / recovery" },
  { key: "win_rate", label: "Win rate + payoff" },
  { key: "sharpe_dsr", label: "Sharpe / Deflated Sharpe" },
  { key: "pbo_risk", label: "Overfitting risk (low = good)" },
  { key: "data_quality", label: "Data quality" },
  { key: "liquidity", label: "Liquidity / tradability" },
  { key: "crowding", label: "Crowding" },
  { key: "regime_dep", label: "Regime independence" },
  { key: "live_paper", label: "Live / paper evidence here" },
];

type Raw = Omit<Strategy, "total" | "breakdown"> & {
  scores: Record<string, number>;
};

const RAW: Raw[] = [
  {
    id: "trend_200d",
    name: "200-day trend filter (buy above, cash below)",
    family: "Trend",
    universe: "Broad indices (SPY, CAC 40)",
    description:
      "Hold the index when above its 200-day average, otherwise hold cash/T-bills. The simplest trend rule in the literature.",
    scores: { evidence_oos: 7, sample_size: 9, cost_adjusted: 7, drawdown: 7, win_rate: 5, sharpe_dsr: 6, pbo_risk: 8, data_quality: 9, liquidity: 10, crowding: 6, regime_dep: 6, live_paper: 0 },
    evidence:
      "Long published history; reduces drawdown more than it adds return. Very few parameters, so low overfitting risk.",
    failureModes:
      "Whipsaw: repeated false exits in choppy markets eat returns in costs and missed rebounds.",
    costNote:
      "Few trades per year; costs negligible. Tax in France: selling to cash realises gains (PFU 31.4%).",
  },
  {
    id: "diversified_factor",
    name: "Diversified factor blend (momentum + quality, monthly)",
    family: "Factor blend",
    universe: "Cross-asset ETFs + quality large caps",
    description:
      "Hold a monthly-rebalanced blend of the two best-evidenced factors (momentum + quality), diversified across assets. The boring, diversified default.",
    scores: { evidence_oos: 8, sample_size: 8, cost_adjusted: 7, drawdown: 6, win_rate: 6, sharpe_dsr: 7, pbo_risk: 7, data_quality: 8, liquidity: 9, crowding: 5, regime_dep: 6, live_paper: 0 },
    evidence:
      "Value + momentum are negatively correlated (Asness et al.), so blending them smooths returns. Diversification is the only free lunch in the literature.",
    failureModes:
      "Still loses money in bad years; factors can both be negative for years. Boring is a feature — it is also why people abandon it at the worst time.",
    costNote: "Monthly rebalance of liquid ETFs; costs low. This is the default strategy in the dashboard.",
  },
  {
    id: "ts_momentum_12m1m",
    name: "Time-series momentum (12m − 1m)",
    family: "Momentum / trend",
    universe: "Cross-asset: equities, bonds, FX, commodities",
    description:
      "Buy what has risen over 12m excluding the last month, if above its 200-day average. The only cross-asset signal with a large published literature.",
    scores: { evidence_oos: 8, sample_size: 9, cost_adjusted: 6, drawdown: 5, win_rate: 6, sharpe_dsr: 6, pbo_risk: 7, data_quality: 8, liquidity: 9, crowding: 5, regime_dep: 5, live_paper: 0 },
    evidence:
      "Moskowitz–Ooi–Pedersen (2012), 1965–2012, 58 markets. In this project: USO +98% 12m (2026) — but that was an oil war shock, not a repeatable signal.",
    failureModes: `${RESEARCH.momentumCrash} Whipsaw in sideways markets, crowded in 2026. Needs a trend filter, long-only construction, and a cost gate.`,
    costNote:
      "Monthly rebalance, liquid ETFs — costs ~0.1–0.3%/trade. Cost gate: reject if cost > 1/3 of expected edge.",
  },
  {
    id: "quality_value",
    name: "Quality + value (ROE, margin, low debt)",
    family: "Factor",
    universe: "CAC 40 + S&P 500 large caps",
    description:
      "Buy profitable, low-debt companies at a reasonable price: ROE >10%, margin >10%, debt/equity <1.5. Slow, diversified, held for months.",
    scores: { evidence_oos: 7, sample_size: 8, cost_adjusted: 7, drawdown: 6, win_rate: 6, sharpe_dsr: 6, pbo_risk: 7, data_quality: 6, liquidity: 9, crowding: 5, regime_dep: 6, live_paper: 0 },
    evidence:
      "Quality/momentum were the strongest factors (~3pp/yr since 1994 in one source); value disappoints after costs/taxes. This project's scan: PSX, AI.PA, KO passed the quality gate on 2026-12-11.",
    failureModes: `Value traps (cheap for a reason); ${RESEARCH.factorDecay} Accounting data lags and can mix periods; a factor can be negative for a decade (value drew down 55% by mid-2020).`,
    costNote: "Low turnover — costs are small. The risk is a bad company, not a bad fill.",
  },
  {
    id: "breakout_donchian",
    name: "Donchian breakout (20-day high)",
    family: "Breakout / trend",
    universe: "FX, commodities",
    description: "Buy a 20-day high, sell a 20-day low. Classic trend-following entry.",
    scores: { evidence_oos: 6, sample_size: 7, cost_adjusted: 4, drawdown: 4, win_rate: 4, sharpe_dsr: 4, pbo_risk: 5, data_quality: 7, liquidity: 7, crowding: 5, regime_dep: 4, live_paper: 0 },
    evidence:
      "Original repo: Donchian-20 + EMA50/200 was a core family; cost per 1R was 61.2% on M1, 20.9% on M15, 3.3% on H4 — timeframe decides whether it survives costs.",
    failureModes:
      "False breakouts in range-bound markets; win rate is low (~35–45%), so it needs the few big winners to pay for many small losses.",
    costNote: "Only viable on H4+ timeframes for retail spreads. M1/M15 costs kill it.",
  },
  {
    id: "mean_reversion_rsi",
    name: "Mean reversion (RSI-14 oversold)",
    family: "Mean reversion",
    universe: "Liquid large caps / FX",
    description: "Buy when RSI-14 is deeply oversold, sell on recovery. Bets that a sharp fall snaps back.",
    scores: { evidence_oos: 4, sample_size: 6, cost_adjusted: 4, drawdown: 3, win_rate: 6, sharpe_dsr: 3, pbo_risk: 4, data_quality: 7, liquidity: 8, crowding: 4, regime_dep: 3, live_paper: 0 },
    evidence:
      "This project's own tests: ETHAUD/RSI z=−0.18 (5,000 bars) and z=−0.50 (15,000 bars) — no edge found. Short-horizon mean reversion is crowded and cost-sensitive.",
    failureModes:
      "Catching a falling knife: oversold can stay oversold, then fall further. Worst drawdowns of any family here.",
    costNote:
      "Frequent trades on short timeframes; spread is a large share of the move (EURUSD M15 spread ~16% of ATR in the original repo).",
  },
  {
    id: "pairs_statarb",
    name: "Pairs / statistical arbitrage",
    family: "Relative value",
    universe: "Cointegrated pairs (e.g. two oil majors)",
    description:
      "Buy the cheap leg, sell the expensive leg of a cointegrated pair; profit when the spread reverts.",
    scores: { evidence_oos: 5, sample_size: 5, cost_adjusted: 3, drawdown: 5, win_rate: 6, sharpe_dsr: 4, pbo_risk: 4, data_quality: 5, liquidity: 7, crowding: 3, regime_dep: 4, live_paper: 0 },
    evidence: `Works in textbooks; in practice pairs break. ${RESEARCH.pairsRebuild} Gatev et al. ~11%/yr 1962–2002, declined later.`,
    failureModes:
      "Cointegration breaks without warning; a 'cheap' leg can be cheap because it is dying. Two legs = two spreads + borrow costs.",
    costNote: "Short leg needs borrow; both legs pay spread. Retail costs usually erase the small spread edge.",
  },
  {
    id: "news_event",
    name: "News / event-driven (earnings, filings)",
    family: "Event",
    universe: "Single names with news flow",
    description:
      "Trade on earnings surprises, filings, and news — with a human/AI read of the actual event, not a keyword count.",
    scores: { evidence_oos: 5, sample_size: 6, cost_adjusted: 4, drawdown: 4, win_rate: 5, sharpe_dsr: 4, pbo_risk: 4, data_quality: 4, liquidity: 7, crowding: 3, regime_dep: 5, live_paper: 0 },
    evidence: `Post-earnings drift is documented, but the market moves in seconds. ${RESEARCH.peadTrap} ${RESEARCH.newsIrDecay} Keyword sentiment here was noisy (Phillips 66: −16 despite positive headlines).`,
    failureModes:
      "Latency: you are last. Headline sentiment is not the event — the numbers in the filing are, and they need a real read.",
    costNote: "Event moves are fast and spreads widen around them. Slippage is the main cost.",
  },
  {
    id: "meme_sniper",
    name: "Meme-coin launch sniping",
    family: "Speculative",
    universe: "New Solana tokens",
    description:
      "Buy new Solana tokens at launch and sell fast. Included so the score can say, honestly, how bad it is.",
    scores: { evidence_oos: 1, sample_size: 8, cost_adjusted: 1, drawdown: 1, win_rate: 2, sharpe_dsr: 1, pbo_risk: 2, data_quality: 5, liquidity: 2, crowding: 1, regime_dep: 2, live_paper: 0 },
    evidence: RESEARCH.memeEvidence,
    failureModes:
      "Rugs, honeypots, bundled launches, snipers, MEV/sandwich, drainers, liquidity pulls. Insiders (pre-launch holders, pool creators) take the money; late buyers pay for it.",
    costNote:
      "Costs are the trade: priority fees + slippage + 1% fees on thin liquidity. Expected value is negative after costs in every replay we found.",
  },
];

function toStrategy(raw: Raw): Strategy {
  const breakdown = DIMENSIONS.map((d) => ({
    key: d.key,
    label: d.label,
    score: raw.scores[d.key] ?? 0,
  }));
  const total =
    Math.round(
      (breakdown.reduce((s, b) => s + b.score, 0) / DIMENSIONS.length) * 10 * 10,
    ) / 10;
  const { scores: _scores, ...rest } = raw;
  void _scores;
  return { ...rest, total, breakdown };
}

export function rankedStrategies(): Strategy[] {
  return RAW.map(toStrategy).sort((a, b) => b.total - a.total);
}

export function getStrategy(id: string): Strategy | null {
  return rankedStrategies().find((s) => s.id === id) ?? null;
}

export function defaultStrategy(): Strategy {
  return rankedStrategies()[0];
}
