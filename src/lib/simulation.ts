export type Bar = { time: number; open: number; close: number };
type Order = { side: "Buy" | "Sell"; quantity: number };
export const openingCash = 1_000_000; // cents
export const fee = 100;
export const slippage = 0.0005;

export function usableHistory(bars: Bar[]) {
  return bars.length >= 2 && bars.every(({ time, open, close }, i) =>
    Number.isSafeInteger(time) && time > 0 && time < 1e11 && (!i || time > bars[i - 1].time)
    && [open, close].every(p => Number.isFinite(p) && p > 0 && p <= 1e8));
}

export function startSimulation() {
  return {
    index: 0, cash: openingCash, units: 0, fees: 0, slippageCost: 0,
    pending: null as Order | null,
    events: [] as { time: number; message: string }[],
  };
}
type Book = ReturnType<typeof startSimulation>;

export function queueOrder(book: Book, bars: Bar[], order: Order): Book {
  if (book.pending || book.index >= bars.length - 1 ||
    !Number.isSafeInteger(order.quantity) || order.quantity < 1 || order.quantity > 10000 ||
    (order.side === "Sell" && order.quantity > book.units)) return book;
  const event = { time: bars[book.index].time, message: `Queued ${order.side} × ${order.quantity} for next open` };
  return { ...book, pending: order, events: [event, ...book.events] };
}

export function advance(book: Book, bars: Bar[]): Book {
  const bar = bars[book.index + 1];
  if (!bar) return book;
  const next = { ...book, index: book.index + 1, pending: null };
  if (!book.pending) return next;
  const { side, quantity } = book.pending;
  const sign = side === "Buy" ? 1 : -1;
  const gross = bar.open * quantity * 100;
  const fill = bar.open * (1 + sign * slippage);
  const rawDebit = sign * fill * quantity * 100;
  const nearest = Math.round(rawDebit);
  // An exact cent can land one floating-point step above its integer.
  const debit = Math.abs(rawDebit - nearest) <= Number.EPSILON * Math.abs(rawDebit)
    ? nearest : Math.ceil(rawDebit);
  const cash = book.cash - debit - fee;
  const rejected = cash < 0 || !Number.isSafeInteger(cash) || (side === "Sell" && debit + fee >= 0);
  const message = rejected
    ? `${side} × ${quantity} rejected · ${side === "Buy" ? "insufficient cash" : "fee exceeds proceeds"}`
    : `${side} × ${quantity} at ${fill.toLocaleString("en-US", { maximumSignificantDigits: 9 })} · fee 1.00`;
  const events = [{ time: bar.time, message }, ...book.events];
  if (rejected) return { ...next, events };
  return { ...next, events, cash, units: book.units + sign * quantity, fees: book.fees + fee,
    slippageCost: book.slippageCost + debit - sign * gross };
}
