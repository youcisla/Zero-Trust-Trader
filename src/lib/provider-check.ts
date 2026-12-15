import { deepseekVerdict, jevVerdict, DEEPSEEK_PROMPT_VERSION, JEV_PROMPT_VERSION } from "./ai";

// No caller-controlled context, order path, evidence storage or retries.
const sample = {
  ticker: "TEST", category: "etfs", diagnostic: "Synthetic fixture. No investment decision.",
  scan: { close: 100, ema50: 101, ema200: 98, momentum_pct: -1 },
  news_total: 0, news_headlines_untrusted: [], base_rate: "not in context",
  cost_estimate: { round_trip_bps_at_measurement: 20 },
};

export function providerCheck(deepseek = deepseekVerdict, jev = jevVerdict) {
  let cancelled = false;
  const encoder = new TextEncoder();
  return new ReadableStream({
    cancel() { cancelled = true; },
    async start(controller) {
      const probe = async (name: string, version: string, call: typeof deepseekVerdict) => {
        const start = Date.now();
        let state = "Connection failed";
        let model: string | null = null;
        let tokens: number | null = null;
        try {
          const answer = await call(sample, { authorizeRetry: () => false, timeoutMs: 18000 });
          const usage = answer.usage as { total_tokens?: number; model_returned?: string; attempts?: number } | undefined;
          const returned = usage?.model_returned;
          if (returned && /^[a-z0-9._/-]{1,90}$/i.test(returned)) model = returned;
          tokens = usage?.total_tokens ?? null;
          const valid = name === "DeepSeek" ? ["BUY", "SELL", "HOLD"].includes(String(answer.verdict)) : answer.verdict === "run";
          state = valid
            ? "Validated" : usage?.attempts === 0 || answer.verdict === "not_run" ? "Skipped"
            : String(answer.reason).includes("pinned model") ? "Unapproved model"
            : usage?.model_returned ? "Response rejected" : String(answer.reason).match(/HTTP \d{3}/)?.[0] ?? "No valid response";
        } catch { /* never expose raw provider errors */ }
        if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify({ name, version, state, model, tokens, ms: Date.now() - start }) + "\n"));
      };
      await Promise.all([probe("DeepSeek", DEEPSEEK_PROMPT_VERSION, deepseek),
        probe("Jev", JEV_PROMPT_VERSION, jev)]);
      if (!cancelled) controller.close();
    },
  });
}
