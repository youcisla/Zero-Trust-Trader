/** Signed price changes in percent across all supplied observations. */
export function windowRisk(bars: readonly { time: number; close: number }[]) {
  if (bars.length < 2) return null;
  let peak = 0;
  let maxDrawdown = 0;
  let underwater = 0;
  let worstChange = Infinity;
  for (let i = 0; i < bars.length; i++) {
    const { time, close } = bars[i];
    if (!Number.isFinite(time) || !Number.isFinite(close) || close <= 0) return null;
    if (i > 0) {
      const previous = bars[i - 1];
      if (time <= previous.time) return null;
      const change = ((close - previous.close) / previous.close) * 100;
      if (!Number.isFinite(change)) return null;
      worstChange = Math.min(worstChange, change);
    }
    peak = Math.max(peak, close);
    underwater = ((close - peak) / peak) * 100;
    maxDrawdown = Math.min(maxDrawdown, underwater);
  }
  return { maxDrawdown, underwater, worstChange };
}
