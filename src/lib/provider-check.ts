import { deepseekVerdict, jevVerdict, DEEPSEEK_PROMPT_VERSION, JEV_PROMPT_VERSION } from "./ai";
import { findInstrument } from "./universe";
import { completedDailyBars } from "./backtest";
import { ohlcvFor, priceIsStale } from "./yahoo";

// Only completed daily bars. Allow up to four calendar days for weekends
// and holidays, both within the sample and after the last observation.
export async function diagnosticSample(load = ohlcvFor, clock = () => new Date(), ticker = "SPY") {
  const instrument = findInstrument(ticker);
  if (!instrument || instrument.symbol !== ticker) return null;
  const history = await load(ticker, "1Y").catch(() => null);
  if (!history || history.symbol !== ticker || history.error || history.currency !== "USD" || history.coverage?.interval !== "1d"
    || history.coverage.gaps_dropped !== 0 || !Array.isArray(history.candles)) return null;
  const now = clock();
  if (!Number.isFinite(now.getTime()) || history.candles.some(bar =>
    !Number.isSafeInteger(bar?.time) || bar.time * 1000 > now.getTime())) return null;
  const checked = now.toISOString();
  const bars = completedDailyBars(history.candles, checked)?.slice(-21);
  if (!bars || bars.length !== 21 || bars.some((bar, i) => {
    const gap = i ? bar.time - bars[i - 1].time : 86400;
    return !Number.isSafeInteger(bar.time) || bar.time <= 0 || gap < 23 * 3600 || gap > 97 * 3600
      || ![bar.open, bar.close].every(n => Number.isFinite(n) && n > 0);
  })) return null;
  const last = bars[bars.length - 1];
  const observed = new Date(last.time * 1000).toISOString();
  if (priceIsStale(observed, now, 4)) return null;
  const change = 100 * (last.close / bars[0].close - 1);
  if (!Number.isFinite(change)) return null;
  return {
    ticker, category: instrument.category, diagnostic: "Provider validation only. No investment decision. For DeepSeek, cite the price in scout with [source: scan.close] and the price change in skeptic with [source: scan.price_change_20_bars_pct]. Use only supplied numbers and omit dates.",
    scan: {
      source: "Yahoo Finance", currency: "USD", interval: "1d", bars: bars.length,
      change_intervals: bars.length - 1,
      first: new Date(bars[0].time * 1000).toISOString(), observed, checked,
      age_hours: (now.getTime() / 1000 - last.time) / 3600,
      close: last.close, price_change_20_bars_pct: change,
      high: Math.max(...bars.map(b => b.high)), low: Math.min(...bars.map(b => b.low)),
    },
  };
}

type Sample = NonNullable<Awaited<ReturnType<typeof diagnosticSample>>>;
export type DiagnosticScan = Sample["scan"];

// No caller-controlled context, order path, evidence storage or retries.
export function providerCheck(sample: Sample,
  deepseek = deepseekVerdict, jev = jevVerdict) {
  let cancelled = false;
  const encoder = new TextEncoder();
  return new ReadableStream({
    cancel() { cancelled = true; },
    async start(controller) {
      controller.enqueue(encoder.encode(JSON.stringify({ name: sample.ticker, scan: sample.scan }) + "\n"));
      const probe = async (name: string, version: string, call: typeof deepseekVerdict) => {
        const start = Date.now();
        let state = "Connection failed";
        let model: string | null = null;
        let tokens: number | null = null;
        try {
          // Share the measurements, never another provider's formatting contract.
          const context = name === "DeepSeek" ? sample : {
            ...sample, base_rate: "not in context",
            diagnostic: "Provider validation only. No investment decision. Return compact JSON. Limit reason to one sentence of at most 120 characters. Copy base_rate exactly.",
          };
          const answer = await call(context, { authorizeRetry: () => false, timeoutMs: 18000 });
          const usage = answer.usage as { total_tokens?: number; model_returned?: string; attempts?: number } | undefined;
          const returned = usage?.model_returned;
          if (returned && /^[a-z0-9._/-]{1,90}$/i.test(returned)) model = returned;
          tokens = usage?.total_tokens ?? null;
          const valid = name === "DeepSeek" ? ["BUY", "SELL", "HOLD"].includes(String(answer.verdict)) : answer.verdict === "run";
          state = valid
            ? "Validated" : usage?.attempts === 0 || answer.verdict === "not_run" ? "Skipped"
            : String(answer.reason).includes("pinned model") ? "Unapproved model"
            : answer.reason === "Incomplete provider completion" ? "Rejected: incomplete response"
            : /non-JSON|invalid JSON/i.test(String(answer.reason)) ? "Rejected: malformed JSON"
            : /base_rate/.test(String(answer.reason)) ? "Rejected: unsupported base rate"
            : /citations|cited a field/.test(String(answer.reason)) ? "Rejected: citations"
            : /number not in context/.test(String(answer.reason)) ? "Rejected: unsupported number"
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
