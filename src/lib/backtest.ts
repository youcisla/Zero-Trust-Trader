export const rules = {
  trend_200d: "Close above 200-session average",
  cross: "50 / 200 moving average crossover",
  channel: "20 / 10 closing-price channel",
};
export type Rule = keyof typeof rules;
type Bar = { time: number; open: number; close: number };
// Provider timestamps mark the open, with no exchange close flag.
// Wait a full day to cover 24-hour markets and overnight sessions.
export function completedDailyBars<T extends Bar & { high: number; low: number }>(
  bars: readonly T[], asOf: string,
) {
  const cutoff = Date.parse(asOf) / 1000 - 86400;
  if (!Number.isFinite(cutoff)) return null;
  const complete = bars.filter((b) => b.time <= cutoff);
  if (complete.some((b) => !Number.isFinite(b.high) || !Number.isFinite(b.low) ||
      b.low <= 0 || b.low > Math.min(b.open, b.close) || b.high < Math.max(b.open, b.close))) return null;
  return complete;
}
type Trade = { start: number; end: number; entry: number; exit: number; net: number };
export const isoDay = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);

function signal(bars: readonly Bar[], i: number, rule: Rule, long: boolean) {
  const prior = bars[i - 1].close;
  if (rule === "channel") {
    const window = bars.slice(i - (long ? 11 : 21), i - 1).map((b) => b.close);
    return long ? prior >= Math.min(...window) : prior > Math.max(...window);
  }
  let slow = 0, fast = 0;
  for (let j = 1; j <= 200; j++) {
    slow += bars[i - j].close;
    if (j <= 50) fast += bars[i - j].close;
  }
  return (rule === "cross" ? fast / 50 : prior) > slow / 200;
}

// Each target uses only closes before that open. Warm-up can precede
// the selected range. The last open is reserved for liquidation.
export function backtest(bars: readonly Bar[], rule: Rule, bps: number, from = "", to = "") {
  if (!Object.hasOwn(rules, rule) || !Number.isInteger(bps) || bps < 0 || bps > 500) return null;
  const warmup = rule === "channel" ? 21 : 200;
  let start = warmup, end = bars.length - 1;
  let previous = "";
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (!b || !Number.isSafeInteger(b.time) || Math.abs(b.time) > 8.64e12 ||
        ![b.open, b.close].every((v) => Number.isFinite(v) && v > 0)) return null;
    const day = isoDay(b.time);
    if (day <= previous) return null;
    previous = day;
    if (from && day < from) start = Math.max(start, i + 1);
    if (to && day > to) end = Math.min(end, i - 1);
  }
  if (end <= start) return null;
  const factor = 1 - bps / 10000;
  const stressFactor = 1 - (bps + 20) / 10000;
  let equity = 1, stress = 1, benchmark = 1, peak = 1, peakHold = 1;
  let drawdown = 0, holdDrawdown = 0, invested = 0;
  let entry = -1, capital = 1;
  const trades: Trade[] = [];
  const curve = [];
  for (let i = start; i <= end; i++) {
    if (i > start) {
      const ratio = bars[i].open / bars[i - 1].open;
      benchmark *= ratio;
      if (entry !== -1) {
        invested++;
        equity *= ratio;
        stress *= ratio;
      }
    }
    peak = Math.max(peak, equity);
    peakHold = Math.max(peakHold, benchmark);
    if (i === start || i === end) benchmark *= factor;
    const target = i < end && signal(bars, i, rule, entry !== -1);
    if (target !== (entry !== -1)) {
      if (target) {
        entry = i;
        capital = equity;
      }
      equity *= factor;
      stress *= stressFactor;
      if (!target) {
        trades.push({ start: bars[entry].time, end: bars[i].time, entry: bars[entry].open,
          exit: bars[i].open, net: equity / capital - 1 });
        entry = -1;
      }
    }
    if (![equity, stress, benchmark].every((v) => Number.isFinite(v) && v > 0)) return null;
    const dip = equity / peak - 1;
    const holdDip = benchmark / peakHold - 1;
    drawdown = Math.min(drawdown, dip);
    holdDrawdown = Math.min(holdDrawdown, holdDip);
    curve.push({ time: bars[i].time, equity, benchmark, dip, holdDip });
  }
  return { curve, trades, net: equity - 1, hold: benchmark - 1, stressed: stress - 1,
    drawdown, holdDrawdown, exposure: invested / (end - start),
    expectancy: trades.length ? trades.reduce((s, t) => s + t.net, 0) / trades.length : null };
}
