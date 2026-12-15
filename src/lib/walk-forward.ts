type Bar = { time: number; open: number; close: number };
const lookback = 200;
const horizon = 126;

// Each block starts and ends in cash. Adjacent blocks share an execution
// price at the boundary, never a return. No fitting or parameter search.
function replay(bars: readonly Bar[], start: number, bps: number, hold: boolean) {
  const fee = bps / 10_000;
  let equity = 1, high = 1, drawdown = 0, entries = 0, invested = 0;
  let long = false;
  function mark() {
    high = Math.max(high, equity);
    drawdown = Math.min(drawdown, equity / high - 1);
  }
  for (let i = start; i < start + horizon; i++) {
    let sum = 0;
    if (!hold) {
      for (let j = i - lookback; j < i; j++) sum += bars[j].close;
    }
    const target = hold || bars[i - 1].close > sum / lookback;
    if (target !== long) {
      if (target) entries++;
      equity *= 1 - fee;
      long = target;
      mark();
    }
    if (long) {
      invested++;
      equity *= bars[i + 1].open / bars[i].open;
      mark();
    }
  }
  if (long) equity *= 1 - fee;
  mark();
  return { net: equity - 1, drawdown, entries, invested };
}

export function walkForward(bars: readonly Bar[]) {
  const count = Math.min(10, Math.floor((bars.length - lookback - 1) / horizon));
  if (count < 2) return null;
  const first = bars.length - 1 - count * horizon;
  for (let i = first - lookback; i < bars.length; i++) {
    const bar = bars[i];
    if (!bar || !Number.isSafeInteger(bar.time) || bar.time <= 0 || bar.time > 8.64e12 ||
        ![bar.open, bar.close].every((v) => Number.isFinite(v) && v > 0) ||
        (i > first - lookback && bar.time <= bars[i - 1].time)) return null;
  }
  const folds = [];
  for (let start = first; start < bars.length - 1; start += horizon) {
    const trend = replay(bars, start, 10, false);
    const hold = replay(bars, start, 10, true);
    const stressed = replay(bars, start, 30, false);
    const excess = trend.net - hold.net;
    if (![trend.net, hold.net, stressed.net, excess].every(Number.isFinite)) return null;
    folds.push({ from: bars[start].time, to: bars[start + horizon].time, trend, hold, stressed, excess });
  }
  const sorted = folds.map((f) => f.excess).sort((a, b) => a - b);
  return {
    folds,
    min: sorted[0],
    max: sorted[count - 1],
    median: (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2,
    worstDrawdown: Math.min(...folds.map((f) => f.trend.drawdown)),
    exposure: folds.reduce((n, f) => n + f.trend.invested, 0) / (count * horizon),
  };
}
