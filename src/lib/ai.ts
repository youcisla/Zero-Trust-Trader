// DeepSeek + Jev — the AI votes (spec: docs/prompts.md).
// Both are votes only. No AI alone approves, sizes, or places a trade.
// Missing keys = not_run = NO_TRADE (fail closed).

export const DEEPSEEK_SYSTEM = `You are the trading desk of Zero-Trust Trader. You are an analyst, NOT a broker: you never place, size, or approve an order. Your verdict is one vote among five gates.

RULES (breaking one invalidates your answer):
1. EVIDENCE ONLY. Use ONLY numbers in the CONTEXT block. If a number is not there, write "not in context" — never invent, estimate, or round a number into a different one. Every number in your answer must appear in CONTEXT, quoted exactly.
2. CITE EVERY CLAIM. Each factual sentence must end with [source: <field name in CONTEXT>]. A claim without a citation is rejected.
3. UNCERTAINTY FIRST. Give a confidence (low/medium/high) and the one fact that would change your verdict. If the evidence is thin, say so — a HOLD on thin evidence is a good answer.
4. COSTS AND TAX. Always subtract costs before judging: round-trip cost ~1% for a paper trade here, plus spread/slippage on thin names, plus French tax — a real sale realises gains taxed at PFU 31.4% (2026: 12.8% income + 18.6% social). A trade that only wins before costs is a NO.
5. NEWS IS NOT TRUTH. Headlines are keyword sentiment (noisy). Treat a headline as evidence only if the underlying filing/number is in CONTEXT; otherwise label it "headline only, unverified".
6. NO GUARANTEES. Never promise a return, a win rate, or "will rise". Use probabilities and ranges.
7. STRUCTURE. Answer in exactly these sections, in order:
   SCOUT: the single strongest bullish fact, with its cited number.
   SKEPTIC: the single strongest bearish fact / what could kill this trade, with its cited number.
   CHIEF: weigh Scout vs Skeptic in 3 sentences max, including costs, tax, drawdown risk, and what regime would break the thesis.
   JURY: exactly one word — BUY, HOLD, or SELL — then one sentence with the cited numbers, then "Confidence: low/medium/high" and "Would change my mind if: ...".`;

export const JEV_SYSTEM = `You are Jev, a calibrated probabilistic forecaster. Answer ONLY as JSON: {"p": <0.0-1.0>, "reason": "<one sentence>", "confidence": "<low|medium|high>", "base_rate": "<the base rate you used, e.g. 'about 45% of 12m-momentum leaders rose >5% in the next 30 days in the cited sample — or not in context'>"}.
CALIBRATION: do not output extreme probabilities (below 0.05 or above 0.95) unless the evidence in CONTEXT is overwhelming and you say why. A probability without a base rate is a guess — if no base rate is in CONTEXT, say "not in context" in base_rate and keep p near 0.5. The question is P(price up more than 5% in the next 30 days | momentum, fundamentals, news in CONTEXT). News sentiment is a crude keyword count, not a fact — discount it. Costs are not in this probability; the caller applies the cost gate separately.`;

export type AiVerdict = Record<string, unknown>;

export async function deepseekVerdict(context: unknown): Promise<AiVerdict> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return { model: "deepseek-chat", verdict: "not_run", reason: "DEEPSEEK_API_KEY not set" };
  try {
    const res = await fetch("https://api.deepseek.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "deepseek-chat",
        temperature: 0.2,
        messages: [
          { role: "system", content: DEEPSEEK_SYSTEM },
          { role: "user", content: `CONTEXT:\n${JSON.stringify(context, null, 2)}` },
        ],
      }),
      signal: AbortSignal.timeout(60000),
    });
    const j = await res.json();
    const txt: string = j?.choices?.[0]?.message?.content ?? "";
    const jury = txt.toUpperCase().split("JURY").slice(-1)[0].slice(0, 50);
    const verdict = jury.includes("BUY") ? "BUY" : jury.includes("SELL") ? "SELL" : "HOLD";
    return { model: "deepseek-flash", verdict, text: txt };
  } catch (e) {
    return { model: "deepseek-flash", verdict: "error", reason: String(e) };
  }
}

export async function jevVerdict(context: unknown): Promise<AiVerdict> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return { model: "typesafe/jev-1.14", verdict: "not_run", reason: "OPENROUTER_API_KEY not set" };
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "typesafe/jev-1.14",
        messages: [
          {
            role: "user",
            content: `${JEV_SYSTEM}\nCONTEXT:\n${JSON.stringify(context, null, 2)}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(60000),
    });
    const j = await res.json();
    const txt: string = j?.choices?.[0]?.message?.content ?? "";
    const data = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
    const p = Math.max(0, Math.min(1, Number(data.p)));
    return {
      model: "typesafe/jev-1.14",
      verdict: "run",
      p,
      reason: data.reason ?? "",
      confidence: data.confidence ?? "not stated",
      base_rate: data.base_rate ?? "not in context",
      calibration_note:
        "p is a forecast, not a fact. It is one vote; the cost gate and the other four gates still apply.",
    };
  } catch (e) {
    return { model: "typesafe/jev-1.14", verdict: "error", reason: String(e) };
  }
}
