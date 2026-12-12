// DeepSeek + Jev — the AI votes (spec: docs/prompts.md).
// Both are votes only. No AI alone approves, sizes, or places a trade.
// Missing keys / HTTP errors / unparseable verdicts = not a BUY
// (fail closed). Strict jury parsing: the verdict word must be the
// first token after the last "JURY:" — "JURY: HOLD — not a BUY" is
// HOLD, "JURY: not a BUY" is unparseable (error), never BUY.

// Model + prompt versions recorded on every ledger row so the
// gates-only vs gates+LLM ablation stays separable across changes.
// Bump the prompt version whenever the prompt text below changes.
export const DEEPSEEK_MODEL = "deepseek-chat";
export const DEEPSEEK_PROMPT_VERSION = "deepseek-prompt-v2-2026-12";
export const JEV_MODEL = "typesafe/jev-1.14";
export const JEV_PROMPT_VERSION = "jev-prompt-v2-2026-12";
/** Jev's event, fixed to the prompt definition (ledger Brier scoring). */
export const JEV_EVENT_DEFINITION = "price up more than 5% in the next 30 calendar days";

export const DEEPSEEK_SYSTEM = `You are the trading desk of Zero-Trust Trader. You are an analyst, NOT a broker: you never place, size, or approve an order. Your verdict is one vote among the gates.

RULES (breaking one invalidates your answer):
1. EVIDENCE ONLY. Use ONLY numbers in the CONTEXT block. If a number is not there, write "not in context" — never invent, estimate, or round a number into a different one. Every number in your answer must appear in CONTEXT, quoted exactly.
2. CITE EVERY CLAIM. Each factual sentence must end with [source: <field name in CONTEXT>]. A claim without a citation is rejected.
3. UNCERTAINTY FIRST. Give a confidence (low/medium/high) and the one fact that would change your verdict. If the evidence is thin, say so — a HOLD on thin evidence is a good answer.
4. COSTS AND TAX. Always subtract costs before judging: the estimated round-trip cost in CONTEXT (cost_estimate, an unverified estimate including assumed spread stress), plus French tax on gains only — a real sale realises gains taxed at PFU 31.4% (2026: 12.8% income + 18.6% social); tax is never a percentage of the amount invested. A trade that only wins before costs is a NO.
5. NEWS IS NOT TRUTH. Headlines are keyword sentiment (noisy). Treat a headline as evidence only if the underlying filing/number is in CONTEXT; otherwise label it "headline only, unverified".
6. NO GUARANTEES. Never promise a return, a win rate, or "will rise". Use probabilities and ranges.
7. STRUCTURE. Answer in exactly these sections, in order:
   SCOUT: the single strongest bullish fact, with its cited number.
   SKEPTIC: the single strongest bearish fact / what could kill this trade, with its cited number.
   CHIEF: weigh Scout vs Skeptic in 3 sentences max, including costs, tax, drawdown risk, and what regime would break the thesis.
   JURY: exactly one word — BUY, HOLD, or SELL — then one sentence with the cited numbers, then "Confidence: low/medium/high" and "Would change my mind if: ...".`;

export const JEV_SYSTEM = `You are Jev, a calibrated probabilistic forecaster. Answer ONLY as JSON: {"p": <0.0-1.0>, "reason": "<one sentence>", "confidence": "<low|medium|high>", "base_rate": "<the base rate stated in CONTEXT, quoted exactly, or the words: not in context>"}.
CALIBRATION: do not output extreme probabilities (below 0.05 or above 0.95) unless the evidence in CONTEXT is overwhelming and you say why. A probability without a base rate is a guess — if no base rate is in CONTEXT, say "not in context" in base_rate and keep p near 0.5. Never invent a base rate or a sample statistic. The question is P(price up more than 5% in the next 30 days | momentum, fundamentals, news in CONTEXT). News sentiment is a crude keyword count, not a fact — discount it. Costs are not in this probability; the caller applies the cost gate separately.`;

export type AiVerdict = Record<string, unknown>;

/** Strict jury parse. Returns BUY/HOLD/SELL only when that word is the
 *  first token after the last "JURY" marker; otherwise null. */
export function parseJuryVerdict(text: string): "BUY" | "HOLD" | "SELL" | null {
  if (!text) return null;
  const upper = text.toUpperCase();
  const idx = upper.lastIndexOf("JURY");
  if (idx < 0) return null;
  const rest = upper.slice(idx + 4);
  const m = rest.match(/^\s*(?:[:\-—–]\s*)?\**\s*(BUY|HOLD|SELL)\b/);
  return m ? (m[1] as "BUY" | "HOLD" | "SELL") : null;
}

/** Jev p is valid only as a finite number in [0, 1]. */
export function validProbability(p: unknown): p is number {
  return typeof p === "number" && Number.isFinite(p) && p >= 0 && p <= 1;
}

const AI_TIMEOUT_MS = 20_000;

export async function deepseekVerdict(context: unknown): Promise<AiVerdict> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return { model: DEEPSEEK_MODEL, verdict: "not_run", reason: "DEEPSEEK_API_KEY not set" };
  try {
    const res = await fetch("https://api.deepseek.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        temperature: 0.2,
        max_tokens: 700,
        messages: [
          { role: "system", content: DEEPSEEK_SYSTEM },
          { role: "user", content: `CONTEXT:\n${JSON.stringify(context, null, 2)}` },
        ],
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { model: DEEPSEEK_MODEL, verdict: "error", reason: `DeepSeek HTTP ${res.status} — vote not counted` };
    }
    const j = (await res.json().catch(() => null)) as
      | { choices?: { message?: { content?: string } }[] }
      | null;
    const txt: string = j?.choices?.[0]?.message?.content ?? "";
    const verdict = parseJuryVerdict(txt);
    if (!verdict) {
      return {
        model: DEEPSEEK_MODEL,
        verdict: "error",
        reason: "DeepSeek jury verdict missing or unparseable — vote not counted (never assumed BUY/HOLD)",
        text: txt,
      };
    }
    return { model: DEEPSEEK_MODEL, verdict, text: txt };
  } catch (e) {
    return { model: DEEPSEEK_MODEL, verdict: "error", reason: String(e) };
  }
}

export async function jevVerdict(context: unknown): Promise<AiVerdict> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return { model: JEV_MODEL, verdict: "not_run", reason: "OPENROUTER_API_KEY not set" };
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: JEV_MODEL,
        max_tokens: 300,
        messages: [
          {
            role: "user",
            content: `${JEV_SYSTEM}\nCONTEXT:\n${JSON.stringify(context, null, 2)}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { model: JEV_MODEL, verdict: "error", reason: `Jev/OpenRouter HTTP ${res.status} — vote not counted` };
    }
    const j = (await res.json().catch(() => null)) as
      | { choices?: { message?: { content?: string } }[] }
      | null;
    const txt: string = j?.choices?.[0]?.message?.content ?? "";
    const data = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1)) as Record<string, unknown>;
    if (!validProbability(data.p)) {
      return {
        model: JEV_MODEL,
        verdict: "error",
        reason: "Jev returned no valid probability p in [0,1] — vote not counted",
      };
    }
    return {
      model: JEV_MODEL,
      verdict: "run",
      p: data.p,
      reason: typeof data.reason === "string" ? data.reason : "",
      confidence: typeof data.confidence === "string" ? data.confidence : "not stated",
      base_rate: typeof data.base_rate === "string" ? data.base_rate : "not in context",
      calibration_note:
        "p is a forecast, not a fact. It is one vote; the cost gate and the other gates still apply.",
    };
  } catch (e) {
    return { model: JEV_MODEL, verdict: "error", reason: String(e) };
  }
}
