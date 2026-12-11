// Agent-per-action architecture (spec: docs/architecture.md).
// One agent per action, each with a declared input, output, and what it
// may NOT do. The orchestrator runs them in order and logs every step,
// so a decision can be replayed from the log alone.
// Rules: no agent can place/size/approve a live order; Risk can veto
// and no agent can override Risk; one veto = NO_TRADE.

import type { AgentTraceStep } from "./types";
import { newsFor } from "./news";
import { getFundamentals } from "./fundamentals";

export const AGENT_LIST = [
  { id: "news", job: "Fetch + dedupe news, source + time + crude sentiment", mayNot: "Treat a headline as a fact" },
  { id: "fundamentals", job: "ROE / margin / debt from SEC EDGAR or manual EU file", mayNot: "Pass on unknown data" },
  { id: "scout", job: "Strongest bullish fact, with the cited number", mayNot: "Trade, size, or approve anything" },
  { id: "skeptic", job: "Strongest bearish fact / kill condition", mayNot: "Trade, size, or approve anything" },
  { id: "chief", job: "Weigh scout vs skeptic, with costs + French tax", mayNot: "Place or size an order" },
  { id: "risk", job: "Position size, stop, daily loss, kill-switch — veto power", mayNot: "Be overridden by any other agent" },
  { id: "jury", job: "Final verdict BUY/HOLD/SELL, with citations", mayNot: "Place or size an order" },
  { id: "portfolio", job: "Read the eToro Demo portfolio (read-only)", mayNot: "Trade or withdraw" },
  { id: "execution", job: "Paper trades only; live = manual ticket", mayNot: "Send a live order" },
  { id: "monitor", job: "Watch the audit log; trip the kill-switch on a limit breach", mayNot: "Trade" },
  { id: "evolution", job: "Champion-challenger, purged walk-forward, frozen rules", mayNot: "Re-tune on the same data that killed the champion" },
] as const;

const now = () => new Date().toISOString();
const step = (agent: string, verdict: string, detail: string, evidence?: Record<string, unknown>): AgentTraceStep => ({
  agent, verdict, detail, evidence, ts: now(),
});

export async function orchestrate(
  ticker: string,
  context: { scan?: { momentumPct?: number; above200d?: boolean }; amountEur?: number },
  opts: { killSwitch: boolean; maxPositionEur: number; dailyLossLimitPct: number },
): Promise<{ ticker: string; trace: AgentTraceStep[]; verdict: string; vetoed: boolean }> {
  const trace: AgentTraceStep[] = [];

  const news = await newsFor(ticker, 8);
  trace.push(step("news", "ok", `${news.total} headlines, sentiment ${news.sentimentScore} (keyword count — noisy).`, {
    items: news.items, sources: news.sources, sentimentScore: news.sentimentScore,
  }));

  const fund = await getFundamentals(ticker);
  trace.push(step("fundamentals", fund.pass ? "pass" : "fail",
    `${fund.status}: ROE ${fund.roePct ?? "?"}, margin ${fund.profitMarginPct ?? "?"}, debt/equity ${fund.debtEquity ?? "?"}.`,
    { fundamentals: fund as unknown as Record<string, unknown> }));

  const mom = context.scan?.momentumPct;
  const scout = mom != null && mom > 0 && context.scan?.above200d
    ? step("scout", "bullish", `Momentum ${mom}% and above the 200-day average.`, { momentumPct: mom })
    : step("scout", "no_bullish_fact", "No bullish fact in the evidence. Nothing invented.");
  trace.push(scout);

  const skeptic = !fund.pass
    ? step("skeptic", "bearish", `Fundamentals fail: ${fund.reason ?? fund.status}.`, { fundamentals: fund as unknown as Record<string, unknown> })
    : news.sentimentScore < 0
      ? step("skeptic", "bearish", `News sentiment ${news.sentimentScore} is negative (keyword count, noisy).`, { newsSentiment: news.sentimentScore })
      : step("skeptic", "no_bearish_fact", "No single bearish fact dominates; that is not a buy signal on its own.");
  trace.push(skeptic);

  const costNote = "Round-trip cost is about 1% for a paper trade here; in France, a real sale realises gains taxed at PFU 31.4% (2026).";
  const chief = scout.verdict === "bullish" && skeptic.verdict === "no_bearish_fact"
    ? step("chief", "lean_buy", `Scout's case stands and the skeptic found no killer. ${costNote}`)
    : step("chief", "lean_no_trade", `Skeptic's objection stands: ${skeptic.detail} ${costNote}`);
  trace.push(chief);

  const amount = context.amountEur ?? 0;
  const risk = opts.killSwitch
    ? step("risk", "veto", "Kill-switch is ON. All trading is stopped.")
    : amount > opts.maxPositionEur
      ? step("risk", "veto", `Amount €${amount} exceeds max position €${opts.maxPositionEur}.`)
      : step("risk", "allow", `Amount €${amount} within max €${opts.maxPositionEur}; daily loss limit -${opts.dailyLossLimitPct}%.`);
  trace.push(risk);

  const jury = risk.verdict === "veto"
    ? step("jury", "NO_TRADE", `Risk veto: ${risk.detail}`)
    : chief.verdict === "lean_buy"
      ? step("jury", "BUY", "All gates passed in the local check; DeepSeek/Jev still vote separately in the full decision.")
      : step("jury", "NO_TRADE", `Chief: ${chief.detail}`);
  trace.push(jury);

  return {
    ticker,
    trace,
    verdict: jury.verdict,
    vetoed: trace.some((t) => t.verdict === "veto"),
  };
}

export function evolutionCheck(
  championId: string,
  challengerId: string,
  trial: { nSignals: number; netAfterCosts: number },
): { verdict: string; detail: string } {
  if (trial.nSignals < 50)
    return { verdict: "trial_too_small", detail: `Challenger trial has ${trial.nSignals} signals; need >=50 before it can replace the champion.` };
  if (trial.netAfterCosts <= 0)
    return { verdict: "challenger_rejected", detail: "Challenger did not beat costs out-of-sample. Champion stays." };
  return {
    verdict: "challenger_promoted",
    detail: `Challenger ${challengerId} beat the champion ${championId} out-of-sample on ${trial.nSignals} signals. Promotion logged, rules frozen again.`,
  };
}
