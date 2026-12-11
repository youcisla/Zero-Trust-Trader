# DeepSeek + Jev prompts — v4

**Both AIs are votes only. No AI alone approves, sizes, or places a trade. Missing keys = `not_run` = NO_TRADE (fail closed). Full prompt text lives in `bot/ai_decision.py` (`DEEPSEEK_SYSTEM`, `JEV_SYSTEM`).**

## DeepSeek (main, Free tier) — scout / skeptic / chief / jury

Model: `deepseek-chat` (verdict label in the original repo: `deepseek-flash`). Temperature 0.2. The prompt is sent as a system message, with the evidence as the user message.

Rules baked into the system prompt:
1. **Evidence only.** Only numbers in CONTEXT. Anything not there = "not in context". Never invent, estimate, or round a number into a different one.
2. **Cite every claim.** Each factual sentence ends with `[source: <field>]`. A claim without a citation is rejected.
3. **Uncertainty first.** Confidence (low/medium/high) + the one fact that would change the verdict. Thin evidence → HOLD is a good answer.
4. **Costs and tax.** Round-trip ~1% for a paper trade, plus spread/slippage, plus French PFU 31.4% (2026) on a real sale. A trade that only wins before costs is a NO.
5. **News is not truth.** Headlines are keyword sentiment (noisy). A headline counts only if the underlying filing/number is in CONTEXT; otherwise "headline only, unverified".
6. **No guarantees.** Probabilities and ranges, never "will rise".
7. **Structure, in order:** SCOUT (single strongest bullish fact, cited) → SKEPTIC (single strongest bearish fact / kill condition, cited) → CHIEF (≤3 sentences: costs, tax, drawdown, breaking regime) → JURY (exactly one word BUY/HOLD/SELL, one cited sentence, confidence, "Would change my mind if: …").

## Jev (Premium, via OpenRouter) — probability vote

Model: `typesafe/jev-1.14` via OpenRouter. Question: P(price up >5% in the next 30 days | momentum, fundamentals, news in CONTEXT)?

Rules baked into the prompt:
- Answer ONLY as JSON: `{"p": 0.0-1.0, "reason": "...", "confidence": "low|medium|high", "base_rate": "..."}`.
- **Calibration:** no extreme probabilities (<0.05 or >0.95) unless the evidence is overwhelming and it says why. A probability without a base rate is a guess — if no base rate is in CONTEXT, `base_rate` = "not in context" and p stays near 0.5.
- News sentiment is a crude keyword count — discount it. Costs are not in this probability; the caller applies the cost gate separately.
- The dashboard shows p, confidence, base rate, and a calibration note: "p is a forecast, not a fact."

## The five gates (unchanged in v4)

A BUY suggestion needs ALL five: (1) scan momentum >0 and above 200-day, (2) fundamentals ROE >10% + margin >10% + debt/equity <1.5 (unknown = fail), (3) news sentiment ≥0, (4) DeepSeek jury = BUY, (5) Jev p >0.55. One failure = NO_TRADE.

## How to improve these prompts (and how not to)

- DO: add a new evidence field to CONTEXT and cite it; add a new role only if it has a distinct job; test the change on past decisions and record whether it changed any verdict, and why.
- DON'T: loosen the citation guard, remove the cost/tax rule, let the model invent a base rate, or tune the prompt until past losers become winners — that is overfitting the prompt to the past.
