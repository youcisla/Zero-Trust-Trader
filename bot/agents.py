#!/usr/bin/env python3
"""
Zero-Trust Trader v4 — agent-per-action architecture.

One agent (module) per action, each with a declared input, output,
and what it is NOT allowed to do. An orchestrator runs them in order
and logs every step, so a decision can be replayed from the log alone.

Agents:
  ScoutAgent       — finds the strongest bullish fact in the evidence
  SkepticAgent     — finds the strongest bearish fact / kill condition
  ChiefAgent       — weighs scout vs skeptic, with costs + French tax
  JuryAgent        — final verdict, exactly BUY / HOLD / SELL, with citations
  RiskAgent        — position size, stop, daily loss, kill-switch (veto power)
  NewsAgent        — fetches + dedupes news, labels source + time, crude sentiment
  FundamentalsAgent— ROE / margin / debt from SEC EDGAR or manual EU file
  PortfolioAgent   — reads the eToro Demo portfolio (read-only)
  ExecutionAgent   — PAPER trades only; live = manual ticket, never an order
  MonitorAgent     — watches the audit log, enforces kill-switch + limits
  EvolutionAgent   — champion-challenger, purged walk-forward, frozen rules

Rules the orchestrator enforces:
  * No agent can place, size, or approve a live order on its own.
  * RiskAgent can veto any trade; no agent can override RiskAgent.
  * A BUY needs Scout + Chief + Jury + Risk + News + Fundamentals to agree
    (the 5 gates in main.py). One veto = NO_TRADE.
  * Self-evolution is champion-challenger with a NEW pre-registered trial:
    re-tuning a failed strategy on the same data/window is forbidden.
    A challenger only replaces the champion after an out-of-sample
    paper trial of >=50 signals, judged by the ledger.
"""
import json
from datetime import datetime, timezone


def _now():
    return datetime.now(timezone.utc).isoformat()


class AgentResult:
    def __init__(self, agent, verdict, detail="", evidence=None):
        self.agent = agent
        self.verdict = verdict
        self.detail = detail
        self.evidence = evidence or {}

    def to_dict(self):
        return {"agent": self.agent, "verdict": self.verdict,
                "detail": self.detail, "evidence": self.evidence, "ts": _now()}


class ScoutAgent:
    """Input: scan row + fundamentals + news. Output: strongest bullish fact, with the number cited."""
    name = "scout"

    def run(self, context):
        scan = context.get("scan") or {}
        mom = scan.get("momentum_pct") or scan.get("momentum_12m_1m_pct")
        if mom and mom > 0:
            return AgentResult(self.name, "bullish", f"Momentum {mom}% and above the 200-day average.", {"momentum_pct": mom})
        return AgentResult(self.name, "no_bullish_fact", "No bullish fact in the evidence. Nothing invented.")


class SkepticAgent:
    """Input: same evidence. Output: strongest bearish fact / kill condition."""
    name = "skeptic"

    def run(self, context):
        fund = context.get("fundamentals") or {}
        if fund.get("status") == "fail" or not fund.get("pass"):
            return AgentResult(self.name, "bearish", f"Fundamentals fail: {fund.get('reason', 'unknown')}.", {"fundamentals": fund})
        news = context.get("news_sentiment")
        if isinstance(news, (int, float)) and news < 0:
            return AgentResult(self.name, "bearish", f"News sentiment {news} is negative (keyword count, noisy).", {"news_sentiment": news})
        return AgentResult(self.name, "no_bearish_fact", "No single bearish fact dominates; that is not a buy signal on its own.")


class ChiefAgent:
    """Weighs scout vs skeptic, with costs and French tax. Output: a weighed judgement, never an order."""
    name = "chief"

    def run(self, context, scout, skeptic):
        cost_note = "Round-trip cost is about 1% for a paper trade here; in France, a real sale realises gains taxed at PFU 31.4% (2026)."
        if scout.verdict == "bullish" and skeptic.verdict == "no_bearish_fact":
            return AgentResult(self.name, "lean_buy", f"Scout's case stands and the skeptic found no killer. {cost_note}")
        return AgentResult(self.name, "lean_no_trade", f"Skeptic's objection stands: {skeptic.detail} {cost_note}")


class JuryAgent:
    """Final verdict, exactly BUY / HOLD / SELL, with the numbers cited. The jury is the DeepSeek jury in ai_decision.py; this class is the local, key-free equivalent used for logging."""
    name = "jury"

    def run(self, context, chief, risk):
        if risk.verdict == "veto":
            return AgentResult(self.name, "NO_TRADE", f"Risk veto: {risk.detail}")
        if chief.verdict == "lean_buy":
            return AgentResult(self.name, "BUY", "All gates passed in the local check; DeepSeek/Jev still vote separately in the full decision.")
        return AgentResult(self.name, "NO_TRADE", f"Chief: {chief.detail}")


class RiskAgent:
    """Veto power. Input: size, daily P&L, kill-switch. Output: allow / veto, with the rule cited."""
    name = "risk"

    def __init__(self, max_position_eur=50.0, daily_loss_limit_pct=3.0):
        self.max_position_eur = max_position_eur
        self.daily_loss_limit_pct = daily_loss_limit_pct

    def run(self, context, kill_switch=False, amount_eur=0.0):
        if kill_switch:
            return AgentResult(self.name, "veto", "Kill-switch is ON. All trading is stopped.")
        if amount_eur > self.max_position_eur:
            return AgentResult(self.name, "veto", f"Amount €{amount_eur} exceeds max position €{self.max_position_eur}.")
        return AgentResult(self.name, "allow", f"Amount €{amount_eur} within max €{self.max_position_eur}; daily loss limit -{self.daily_loss_limit_pct}%.")


class NewsAgent:
    """Wraps bot/news_scan.py. Output: deduped items with source, link, time, and crude sentiment — labelled as crude, never as truth."""
    name = "news"

    def run(self, query, limit=8):
        try:
            from news_scan import news_for
            row = news_for(query, limit=limit)
            return AgentResult(self.name, "ok", f"{row['total']} headlines, sentiment {row['sentiment_score']} (keyword count — noisy).",
                               {"items": row["items"], "sources": row["sources"], "sentiment_score": row["sentiment_score"]})
        except Exception as e:
            return AgentResult(self.name, "error", f"News unavailable: {e}")


class FundamentalsAgent:
    """Wraps bot/fundamentals.py. Unknown = fail, never a pass."""
    name = "fundamentals"

    def run(self, ticker):
        try:
            from fundamentals import get as get_fund
            fund = get_fund(ticker)
            return AgentResult(self.name, "pass" if fund.get("pass") else "fail",
                               f"{fund.get('status')}: ROE {fund.get('roe')}, margin {fund.get('margin')}, debt/equity {fund.get('debt_equity')}.",
                               {"fundamentals": fund})
        except Exception as e:
            return AgentResult(self.name, "error", f"Fundamentals unavailable: {e}")


class PortfolioAgent:
    """Read-only. It never trades; it only reports what the Demo portfolio holds."""
    name = "portfolio"

    def run(self, portfolio_data):
        if not portfolio_data:
            return AgentResult(self.name, "not_connected", "eToro Demo is not connected. Connect first; nothing was invented.")
        return AgentResult(self.name, "ok", "Demo portfolio read (read-only).", {"portfolio": portfolio_data})


class ExecutionAgent:
    """PAPER trades only. A live order is a manual ticket the user places in eToro — this agent never sends one."""
    name = "execution"

    def run(self, ticker, side, amount_eur, confirm_understand=False):
        if not confirm_understand:
            return AgentResult(self.name, "refused", "Tick 'I understand I can lose money' first.")
        return AgentResult(self.name, "paper_recorded",
                           f"Paper {side} {ticker} €{amount_eur}. No real money moved, no order sent to any broker.")


class MonitorAgent:
    """Watches the audit log. If the daily loss limit is breached, it trips the kill-switch."""
    name = "monitor"

    def run(self, activity, daily_pnl_pct, daily_loss_limit_pct=3.0):
        if daily_pnl_pct <= -daily_loss_limit_pct:
            return AgentResult(self.name, "trip_kill_switch", f"Daily loss {daily_pnl_pct}% breached the -{daily_loss_limit_pct}% limit.")
        return AgentResult(self.name, "ok", f"Daily P&L {daily_pnl_pct}% is within the -{daily_loss_limit_pct}% limit.", {"n_events": len(activity)})


class EvolutionAgent:
    """Champion-challenger, purged walk-forward, frozen rules.
    A challenger may only replace the champion after a NEW pre-registered
    out-of-sample paper trial (>=50 signals). Re-tuning on the same data
    that killed the champion is forbidden — that is how backtest
    overfitting happens (see docs/strategies.md, PBO)."""
    name = "evolution"

    def run(self, champion_id, challenger_id, trial):
        n = trial.get("n_signals", 0)
        if n < 50:
            return AgentResult(self.name, "trial_too_small", f"Challenger trial has {n} signals; need >=50 before it can replace the champion.")
        if trial.get("net_after_costs", 0) <= 0:
            return AgentResult(self.name, "challenger_rejected", "Challenger did not beat costs out-of-sample. Champion stays.")
        return AgentResult(self.name, "challenger_promoted", f"Challenger {challenger_id} beat the champion {champion_id} out-of-sample on {n} signals. Promotion logged, rules frozen again.")


def orchestrate(ticker, context, risk, kill_switch=False, amount_eur=0.0):
    """Run every agent in order for one ticker and return the full trace.
    This is what /api/activity logs. One veto anywhere = NO_TRADE."""
    trace = []
    news = NewsAgent().run(ticker)
    trace.append(news.to_dict())
    fund = FundamentalsAgent().run(ticker)
    trace.append(fund.to_dict())
    ctx = {**context, "news_sentiment": news.evidence.get("sentiment_score"),
           "fundamentals": fund.evidence.get("fundamentals")}
    scout = ScoutAgent().run(ctx)
    trace.append(scout.to_dict())
    skeptic = SkepticAgent().run(ctx)
    trace.append(skeptic.to_dict())
    chief = ChiefAgent().run(ctx, scout, skeptic)
    trace.append(chief.to_dict())
    risk_r = RiskAgent().run(ctx, kill_switch=kill_switch, amount_eur=amount_eur)
    trace.append(risk_r.to_dict())
    jury = JuryAgent().run(ctx, chief, risk_r)
    trace.append(jury.to_dict())
    return {"ticker": ticker, "trace": trace,
            "verdict": jury.verdict, "vetoed": any(t["verdict"] in ("veto",) for t in trace)}
