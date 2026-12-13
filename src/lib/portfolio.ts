// Normalise eToro's portfolio response into a display summary.
// Shape (eToro public API): { clientPortfolio: { credit, positions[],
// mirrors[{positions[]}], orders[], ordersForOpen[] } }, per-position
// unrealizedPnL.pnL, capital-suffix ids (positionID, instrumentID).
// Defensive by design: any field eToro does not return stays null and
// the UI shows "—". Nothing here invents a balance.

export type PositionRow = {
  id: string;
  instrumentId: number | null;
  symbol: string | null;
  name: string | null;
  direction: "long" | "short" | null;
  units: number | null;
  openPrice: number | null;
  currentPrice: number | null;
  invested: number | null;
  pnl: number | null;
  pnlPct: number | null;
  openDate: string | null;
  mirror: boolean;
};

export type PendingOrderRow = {
  id: string; instrumentId: number | null; symbol: string | null; name: string | null;
  direction: string | null; amount: number | null; rate: number | null;
};
export type ClosedTradeRow = {
  id: string; instrumentId: number | null; symbol: string | null; name: string | null;
  pnl: number | null; closeDate: string | null;
};

export type PortfolioSummary = {
  currencyNote: string;
  cash: number | null; // clientPortfolio.credit (available balance)
  invested: number | null; // sum of position amounts
  unrealizedPnl: number | null;
  equityEstimate: number | null; // cash + invested + unrealized (estimate)
  positions: PositionRow[];
  pendingOrders: number;
  pendingOrderRows: PendingOrderRow[];
  closedTrades: ClosedTradeRow[];
  /** Sum of closedTrades[].pnl; null when no closed rows / no P&L values. */
  realizedPnl: number | null;
  allocation: { label: string; value: number; pct: number }[];
  /** What allocation percentages divide by — stated, not implied. */
  allocationDenominator: string;
  /** Pending-order amounts are reserved, not invested: shown apart. */
  pendingAmount: number | null;
  /** Currency as returned by eToro; null = unknown, never assumed USD. */
  currency: string | null;
  missing: string[];
  /** Totals that are sums over only SOME rows (others were null). */
  incomplete: string[];
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const num = (...vals: unknown[]): number | null => {
  for (const v of vals) if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Every instrument id worth enriching with symbol/name: open + mirror
 *  positions, pending orders AND closed trades. Enriching only open
 *  positions leaves pending/closed rows anonymous. Caller (etoro.ts)
 *  should pass these ids to the instruments/rates lookup. */
export function portfolioInstrumentIds(raw: unknown): number[] {
  const root = obj(raw);
  const cp = obj(root.clientPortfolio ?? root);
  const buckets: unknown[][] = [
    arr(cp.positions),
    ...arr(cp.mirrors).map((m) => arr(obj(m).positions)),
    arr(cp.orders), arr(cp.ordersForOpen),
    arr(cp.history), arr(cp.closedPositions), arr(cp.trades),
  ];
  const ids = new Set<number>();
  for (const bucket of buckets)
    for (const item of bucket) {
      const o = obj(item);
      const id = num(o.instrumentID, o.instrumentId);
      if (id !== null) ids.add(id);
    }
  return [...ids];
}

export function summarizePortfolio(
  raw: unknown,
  instruments: Map<number, { symbol: string | null; name: string | null }> = new Map(),
  rates: Map<number, number> = new Map(),
): PortfolioSummary {
  const root = obj(raw);
  const cp = obj(root.clientPortfolio ?? root);
  const missing: string[] = [];

  const cash = num(cp.credit, cp.availableCash, cp.cash, cp.balance);
  if (cash === null) missing.push("available cash (credit)");

  // Mirror double-count guard (FIN-03): the same position id appearing
  // both top-level and inside a mirror is counted once.
  const seenPositionIds = new Set<string>();
  const rawPositions: { p: Obj; mirror: boolean }[] = [];
  for (const entry of [
    ...arr(cp.positions).map((p) => ({ p: obj(p), mirror: false })),
    ...arr(cp.mirrors).flatMap((m) =>
      arr(obj(m).positions).map((p) => ({ p: obj(p), mirror: true })),
    ),
  ]) {
    const pid = entry.p.positionID ?? entry.p.positionId;
    if (pid !== undefined && pid !== null) {
      const key = String(pid);
      if (seenPositionIds.has(key)) continue;
      seenPositionIds.add(key);
    }
    rawPositions.push(entry);
  }

  const positions: PositionRow[] = rawPositions.map(({ p, mirror }, i) => {
    const instrumentId = num(p.instrumentID, p.instrumentId);
    const meta = instrumentId !== null ? instruments.get(instrumentId) : undefined;
    const invested = num(p.amount, p.initialAmountInDollars, p.investmentAmount, p.exposure);
    const pnlObj = obj(p.unrealizedPnL ?? p.unrealisedPnL);
    const pnl = num(pnlObj.pnL, pnlObj.pnl, p.netProfit, p.pnl, p.profit);
    const isBuy = typeof p.isBuy === "boolean" ? p.isBuy : typeof p.IsBuy === "boolean" ? p.IsBuy : null;
    return {
      id: String(p.positionID ?? p.positionId ?? i),
      instrumentId,
      symbol: meta?.symbol ?? (typeof p.symbol === "string" ? p.symbol : null),
      name: meta?.name ?? (typeof p.instrumentName === "string" ? p.instrumentName : null),
      direction: isBuy === null ? null : isBuy ? "long" : "short",
      units: num(p.units, p.Units),
      openPrice: num(p.openRate, p.openPrice, p.entryPrice),
      currentPrice:
        (instrumentId !== null ? rates.get(instrumentId) ?? null : null) ??
        num(p.currentRate, p.currentPrice, p.closeRate),
      invested,
      pnl,
      pnlPct: pnl !== null && invested ? (pnl / Math.abs(invested)) * 100 : null,
      openDate: typeof p.openDateTime === "string" ? p.openDateTime : null,
      mirror,
    };
  });

  const incomplete: string[] = [];
  const investedVals = positions.map((p) => p.invested).filter((v): v is number => v !== null);
  const invested = positions.length === 0 ? 0 : investedVals.length ? investedVals.reduce((a, b) => a + b, 0) : null;
  if (investedVals.length < positions.length)
    incomplete.push(`invested total incomplete (${positions.length - investedVals.length} of ${positions.length} positions missing amount)`);
  const pnlVals = positions.map((p) => p.pnl).filter((v): v is number => v !== null);
  const unrealizedPnl = positions.length === 0 ? 0 : pnlVals.length ? pnlVals.reduce((a, b) => a + b, 0) : null;
  if (positions.length && unrealizedPnl === null) missing.push("unrealized P&L per position");
  else if (pnlVals.length < positions.length)
    incomplete.push(`unrealized P&L incomplete (${positions.length - pnlVals.length} of ${positions.length} positions missing P&L)`);

  const equityEstimate =
    cash !== null && invested !== null && unrealizedPnl !== null
      ? cash + invested + unrealizedPnl
      : null;
  if (equityEstimate !== null && incomplete.length)
    incomplete.push("equity estimate incomplete (built from partial totals above)");

  const byLabel = new Map<string, number>();
  for (const p of positions) {
    if (p.invested === null) continue;
    const label = p.symbol ?? p.name ?? (p.instrumentId ? `#${p.instrumentId}` : "Unknown");
    byLabel.set(label, (byLabel.get(label) ?? 0) + Math.abs(p.invested));
  }
  if (cash !== null && cash > 0) byLabel.set("Cash", cash);
  const allocTotal = [...byLabel.values()].reduce((a, b) => a + b, 0);
  const allocation = [...byLabel.entries()]
    .map(([label, value]) => ({ label, value, pct: allocTotal ? (value / allocTotal) * 100 : 0 }))
    .sort((a, b) => b.value - a.value);
  if (investedVals.length < positions.length)
    incomplete.push("allocation incomplete (positions missing amount are excluded)");

  const pendingOrderRows: PendingOrderRow[] =
    [...arr(cp.orders), ...arr(cp.ordersForOpen)].map((o, i) => {
      const oo = obj(o);
      const iid = num(oo.instrumentID, oo.instrumentId);
      const meta = iid !== null ? instruments.get(iid) : undefined;
      const isBuy = typeof oo.isBuy === "boolean" ? oo.isBuy : null;
      return { id: String(oo.orderID ?? oo.orderId ?? i), instrumentId: iid,
        symbol: meta?.symbol ?? (typeof oo.symbol === "string" ? oo.symbol : null),
        name: meta?.name ?? (typeof oo.instrumentName === "string" ? oo.instrumentName : null),
        direction: isBuy === null ? null : isBuy ? "long" : "short",
        amount: num(oo.amount, oo.amountInDollars), rate: num(oo.rate, oo.openRate, oo.triggerRate) };
    });

  // Closed rows from whichever bucket eToro actually returns; the same
  // trade appearing in two buckets (same id) is counted once.
  const seenClosed = new Set<string>();
  const closedTrades: ClosedTradeRow[] = [];
  for (const t of [...arr(cp.history), ...arr(cp.closedPositions), ...arr(cp.trades)]) {
    const tt = obj(t); const pnlObj = obj(tt.realizedPnL ?? tt.unrealizedPnL);
    const iid = num(tt.instrumentID, tt.instrumentId);
    const rawId = tt.positionID ?? tt.tradeID ?? tt.id;
    const id = String(rawId ?? closedTrades.length);
    if (rawId !== undefined && rawId !== null) {
      const key = `${id}:${iid ?? ""}`;
      if (seenClosed.has(key)) continue;
      seenClosed.add(key);
    }
    const meta = iid !== null ? instruments.get(iid) : undefined;
    closedTrades.push({ id, instrumentId: iid,
      symbol: meta?.symbol ?? (typeof tt.symbol === "string" ? tt.symbol : null),
      name: meta?.name ?? (typeof tt.instrumentName === "string" ? tt.instrumentName : null),
      pnl: num(pnlObj.pnL, pnlObj.pnl, tt.netProfit, tt.pnl, tt.profit, tt.realizedPnl),
      closeDate: typeof tt.closeDateTime === "string" ? tt.closeDateTime : typeof tt.closeDate === "string" ? tt.closeDate : null });
  }
  // Realized P&L is derived from exactly the closed rows shown — never
  // a different bucket set, never invented when rows/P&L are absent.
  const realizedVals = closedTrades.map((t) => t.pnl).filter((v): v is number => v !== null);
  const realizedPnl = realizedVals.length ? realizedVals.reduce((a, b) => a + b, 0) : null;
  if (closedTrades.length && realizedPnl === null) missing.push("realized P&L per closed trade");
  else if (realizedVals.length < closedTrades.length)
    incomplete.push(`realized P&L incomplete (${closedTrades.length - realizedVals.length} of ${closedTrades.length} closed trades missing P&L)`);
  missing.push(...incomplete);

  const pendingAmounts = pendingOrderRows.map((o) => o.amount).filter((v): v is number => v !== null);
  const pendingAmount = pendingOrderRows.length === 0 ? 0 : pendingAmounts.length ? pendingAmounts.reduce((a, b) => a + Math.abs(b), 0) : null;
  const currency =
    typeof cp.currency === "string" && cp.currency ? cp.currency
    : typeof root.currency === "string" && root.currency ? root.currency
    : null;
  return {
    currencyNote: currency
      ? `Amounts in ${currency} as returned by eToro.`
      : "Amounts as returned by eToro; account currency was not returned, so no currency is assumed.",
    currency,
    allocationDenominator:
      "Allocation % divides by cash + invested position amounts (pending orders excluded, unrealised P&L excluded) — it is not a share of account equity.",
    pendingAmount,
    cash,
    invested,
    unrealizedPnl,
    equityEstimate,
    positions,
    pendingOrders: pendingOrderRows.length,
    pendingOrderRows,
    closedTrades,
    realizedPnl,
    allocation,
    missing,
    incomplete,
  };
}
