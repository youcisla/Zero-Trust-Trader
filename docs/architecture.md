# Architecture — agent-per-action (v4)

One agent (module) per action, each with a declared input, output, and what it may NOT do. Code: `bot/agents.py`. The orchestrator runs them in order and logs every step to `/api/activity`, so a decision can be replayed from the log alone.

## The agents

| Agent | Input | Output | May NOT |
|---|---|---|---|
| Scout | scan + fundamentals + news | Strongest bullish fact, cited | Trade, size, approve |
| Skeptic | same evidence | Strongest bearish fact / kill condition | Trade, size, approve |
| Chief | Scout + Skeptic | Weighed judgement, with costs + French tax | Place or size an order |
| Jury | Chief + Risk | BUY / HOLD / SELL, with citations | Place or size an order |
| Risk | size, daily P&L, kill-switch | allow / veto (veto power) | Be overridden by any agent |
| News | ticker query | Deduped items: source, link, time, crude sentiment | Treat a headline as a fact |
| Fundamentals | ticker | ROE / margin / debt from SEC EDGAR or manual EU file | Pass on unknown data |
| Portfolio | eToro token | Demo portfolio, read-only | Trade or withdraw |
| Execution | ticker, side, amount, confirm | Paper trade recorded | Send a live order |
| Monitor | audit log, daily P&L | Trip the kill-switch on a limit breach | Trade |
| Evolution | champion, challenger, trial | Promote / reject the challenger | Re-tune on the same data |

## Orchestration

Order: News → Fundamentals → Scout → Skeptic → Chief → Risk → Jury.
One veto anywhere = NO_TRADE. The full trace is returned by `orchestrate()` in `bot/agents.py` and logged.

The dashboard's five gates (scan, fundamentals, news, DeepSeek, Jev) sit on top of this: the agents produce the evidence, DeepSeek plays Scout/Skeptic/Chief/Jury as roles, Jev gives the probability vote, and Risk has the final veto.

## Self-evolution — champion-challenger, frozen rules

- **Champion:** the current default strategy (highest-ranked, see `docs/strategies.md`).
- **Challenger:** a new strategy or a changed rule, proposed with a written hypothesis: what it changes, why, and what would prove it wrong.
- **Trial:** a NEW pre-registered out-of-sample paper trial, ≥50 signals, frozen rules, costs included. The trial is registered BEFORE it runs (ticker universe, dates, rules, kill criteria).
- **Promotion:** only if the challenger beats the champion out-of-sample after costs. Promotion is logged, and the new rules are frozen again.
- **Forbidden:** re-tuning a failed strategy on the same data/window that killed it; changing the rules mid-trial; reporting a backtest as if it were out-of-sample. That is how backtest overfitting happens (PBO — see `docs/strategies.md`).

This is the whole meaning of "self-evolving" here: the *rules* evolve through trials, not by an LLM rewriting parameters after seeing results. An LLM that rewrites its own rules on the same data is not evolving — it is memorising the past.

## Multi-agent orchestration — what the research says

(Findings from the research pass, 2026-12-11 — see `docs/research.md` for sources.)
The trading bots that work on their own in the wild share a pattern: a small set of specialised agents, a single orchestrator, a shared evidence store, an independent risk veto, and a complete audit log. The ones that fail share the opposite: one big agent doing everything, no veto, no log, and live money from day one. This architecture copies the first pattern and refuses the second. See `docs/research.md` for the sources and the do's/don'ts.
