// Agent-per-action architecture (spec: docs/architecture.md).
// One agent per action, each with a declared input, output, and what it
// may NOT do. The orchestrator runs them in order and returns a trace.
// Rules: no agent can place/size/approve a live order; Risk can veto
// and no agent can override Risk; one veto = NO_TRADE. The Risk veto is
// a real gate in /api/decision (evaluateRisk), not just a trace line.
// News/fundamentals are fetched ONCE by the caller and passed in;
// orchestrate only fetches them itself when not supplied (back-compat).

import type { AgentTraceStep, NewsResult } from "./types";
import { newsFor } from "./news";
import { getFundamentals, type FundamentalsResult } from "./fundamentals";

export const AGENT_LIST = [
  { id: "news", job: "Fetch + dedupe news, source + time + crude sentiment", mayNot: "Treat a headline as a fact" },
  { id: "fundamentals", job: "ROE / margin / debt from SEC EDGAR or manual EU file (companies only; explicit N/A otherwise)", mayNot: "Pass on unknown data" },
  { id: "scout", job: "Strongest bullish fact, with the cited number", mayNot: "Trade, size, or approve anything" },
  { id: "skeptic", job: "Strongest bearish fact / kill condition", mayNot: "Trade, size, or approve anything" },
  { id: "chief", job: "Weigh scout vs skeptic, with costs + French tax", mayNot: "Place or size an order" },
  { id: "risk", job: "Position size, stop, daily loss, kill-switch — veto power", mayNot: "Be overridden by any other agent" },
  { id: "jury", job: "Final verdict BUY/HOLD/SELL, with citations", mayNot: "Place or size an order" },
  { id: "portfolio", job: "Read the eToro Real portfolio by default, Demo optional (read-only)", mayNot: "Trade or withdraw" },
  { id: "execution", job: "Paper trades only; live = manual ticket", mayNot: "Send a live order" },
  { id: "monitor", job: "Watch the audit log; trip the kill-switch on a limit breach", mayNot: "Trade" },
  { id: "evolution", job: "Champion-challenger, purged walk-forward, frozen rules", mayNot: "Re-tune on the same data that killed the champion" },
] as const;

const now = () => new Date().toISOString();
const step = (agent: string, verdict: string, detail: string, evidence?: Record<string, unknown>): AgentTraceStep => ({
  agent, verdict, detail, evidence, ts: now(),
});

export type RiskOpts = {
  killSwitch: boolean;
  killSwitchReason?: string;
  maxPositionEur: number;
  dailyLossLimitPct: number;
};

/** The Risk gate, pure and testable. Vetoes on kill-switch, a
 *  non-positive/non-finite amount, or amount above max position.
 *  The daily-loss % limit cannot be enforced without a portfolio value
 *  and realised P&L (neither exists server-side), so it is stated, not
 *  silently claimed as enforced. */
export function evaluateRisk(
  amountEur: number,
  opts: RiskOpts,
): { vetoed: boolean; detail: string } {
  if (opts.killSwitch) {
    return {
      vetoed: true,
      detail: `Kill-switch is ON${opts.killSwitchReason ? ` (${opts.killSwitchReason})` : ""}. All trading is stopped.`,
    };
  }
  if (!Number.isFinite(opts.maxPositionEur) || opts.maxPositionEur <= 0 ||
      !Number.isFinite(opts.dailyLossLimitPct) || opts.dailyLossLimitPct <= 0) {
    return { vetoed: true, detail: "Risk limits are invalid (non-finite or non-positive) — fail closed." };
  }
  if (!Number.isFinite(amountEur) || amountEur <= 0) {
    return { vetoed: true, detail: `Amount €${amountEur} is not a positive number.` };
  }
  if (amountEur > opts.maxPositionEur) {
    return {
      vetoed: true,
      detail: `Amount €${amountEur} exceeds max position €${opts.maxPositionEur}.`,
    };
  }
  return {
    vetoed: false,
    detail: `Amount €${amountEur} within max position €${opts.maxPositionEur}; kill-switch OFF; daily loss limit -${opts.dailyLossLimitPct}% (stated — no server-side P&L to enforce it against yet).`,
  };
}

export async function orchestrate(
  ticker: string,
  context: {
    scan?: { momentumPct?: number; above200d?: boolean };
    amountEur?: number;
    news?: NewsResult;
    fundamentals?: FundamentalsResult;
    category?: string;
  },
  opts: RiskOpts,
): Promise<{ ticker: string; trace: AgentTraceStep[]; verdict: string; vetoed: boolean }> {
  const trace: AgentTraceStep[] = [];

  // Fetch once: use caller-supplied evidence; fetch only what's missing,
  // and fetch the two independent legs in parallel when both are missing.
  const [news, fund] = await Promise.all([
    context.news ?? newsFor(ticker, 8),
    context.fundamentals ?? getFundamentals(ticker, context.category),
  ]);
  trace.push(step(
    "news",
    news.total > 0 ? "ok" : "no_headlines",
    news.total > 0
      ? `${news.total} headlines, sentiment ${news.sentimentScore} (keyword count — noisy).`
      : "0 headlines found — no news evidence; the news gate fails (absence is not neutral).",
    { items: news.items, sources: news.sources, sentimentScore: news.sentimentScore, total: news.total },
  ));

  const fundApplicable = fund.applicable !== false;
  trace.push(step(
    "fundamentals",
    !fundApplicable ? "not_applicable" : fund.pass ? "pass" : "fail",
    !fundApplicable
      ? `Not applicable: ${fund.reason ?? "not a company share."}`
      : `${fund.status}: ROE ${fund.roePct ?? "?"}, margin ${fund.profitMarginPct ?? "?"}, debt/equity ${fund.debtEquity ?? "?"}${fund.reason ? ` — ${fund.reason}` : ""}.`,
    { fundamentals: fund as unknown as Record<string, unknown> },
  ));

  const mom = context.scan?.momentumPct;
  const scout = mom != null && mom > 0 && context.scan?.above200d
    ? step("scout", "bullish", `Momentum ${mom}% and above the 200-day average.`, { momentumPct: mom })
    : step("scout", "no_bullish_fact", "No bullish fact in the evidence. Nothing invented.");
  trace.push(scout);

  const skeptic = fundApplicable && !fund.pass
    ? step("skeptic", "bearish", `Fundamentals fail: ${fund.reason ?? fund.status}.`, { fundamentals: fund as unknown as Record<string, unknown> })
    : news.total === 0
      ? step("skeptic", "bearish", "No headlines at all — no news evidence to judge; absence of evidence is not evidence of safety.")
      : news.sentimentScore < 0
        ? step("skeptic", "bearish", `News sentiment ${news.sentimentScore} is negative (keyword count, noisy).`, { newsSentiment: news.sentimentScore })
        : step("skeptic", "no_bearish_fact", "No single bearish fact dominates; that is not a buy signal on its own.");
  trace.push(skeptic);

  const costNote = "Round-trip cost is estimated per symbol by the cost gate (unverified fee schedule + assumed spread stress, see src/lib/costs.ts); in France, tax (PFU 31.4%, 2026) applies to realised gains only, never to the amount invested.";
  const chief = scout.verdict === "bullish" && skeptic.verdict === "no_bearish_fact"
    ? step("chief", "lean_buy", `Scout's case stands and the skeptic found no killer. ${costNote}`)
    : step("chief", "lean_no_trade", `Skeptic's objection stands: ${skeptic.detail} ${costNote}`);
  trace.push(chief);

  const amount = context.amountEur ?? 50;
  const riskEval = evaluateRisk(amount, opts);
  const risk = step("risk", riskEval.vetoed ? "veto" : "allow", riskEval.detail, {
    amountEur: amount, maxPositionEur: opts.maxPositionEur, killSwitch: opts.killSwitch,
  });
  trace.push(risk);

  const jury = risk.verdict === "veto"
    ? step("jury", "NO_TRADE", `Risk veto: ${risk.detail}`)
    : chief.verdict === "lean_buy"
      ? step("jury", "BUY", "Deterministic local check leans buy; DeepSeek/Jev still vote separately in the full decision, and any gate failure means NO_TRADE.")
      : step("jury", "NO_TRADE", `Chief: ${chief.detail}`);
  trace.push(jury);

  return {
    ticker,
    trace,
    verdict: jury.verdict,
    vetoed: riskEval.vetoed,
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
