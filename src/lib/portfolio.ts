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

export type PortfolioSummary = {
  currencyNote: string;
  cash: number | null; // clientPortfolio.credit (available balance)
  invested: number | null; // sum of position amounts
  unrealizedPnl: number | null;
  equityEstimate: number | null; // cash + invested + unrealized (estimate)
  positions: PositionRow[];
  pendingOrders: number;
  pendingOrderRows: { id: string; instrumentId: number | null; direction: string | null; amount: number | null; rate: number | null }[];
  closedTrades: { id: string; instrumentId: number | null; symbol: string | null; pnl: number | null; closeDate: string | null }[];
  realizedPnl: number | null;
  allocation: { label: string; value: number; pct: number }[];
  missing: string[];
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const num = (...vals: unknown[]): number | null => {
  for (const v of vals) if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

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

  const rawPositions: { p: Obj; mirror: boolean }[] = [
    ...arr(cp.positions).map((p) => ({ p: obj(p), mirror: false })),
    ...arr(cp.mirrors).flatMap((m) =>
      arr(obj(m).positions).map((p) => ({ p: obj(p), mirror: true })),
    ),
  ];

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

  const investedVals = positions.map((p) => p.invested).filter((v): v is number => v !== null);
  const invested = positions.length === 0 ? 0 : investedVals.length ? investedVals.reduce((a, b) => a + b, 0) : null;
  const pnlVals = positions.map((p) => p.pnl).filter((v): v is number => v !== null);
  const unrealizedPnl = positions.length === 0 ? 0 : pnlVals.length ? pnlVals.reduce((a, b) => a + b, 0) : null;
  if (positions.length && unrealizedPnl === null) missing.push("unrealized P&L per position");

  const equityEstimate =
    cash !== null && invested !== null && unrealizedPnl !== null
      ? cash + invested + unrealizedPnl
      : null;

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

  return {
    currencyNote: "Amounts as returned by eToro (account currency, usually USD).",
    cash,
    invested,
    unrealizedPnl,
    equityEstimate,
    positions,
    pendingOrders: arr(cp.orders).length + arr(cp.ordersForOpen).length,
    pendingOrderRows: [...arr(cp.orders), ...arr(cp.ordersForOpen)].map((o, i) => {
      const oo = obj(o);
      const isBuy = typeof oo.isBuy === "boolean" ? oo.isBuy : null;
      return { id: String(oo.orderID ?? oo.orderId ?? i), instrumentId: num(oo.instrumentID, oo.instrumentId),
        direction: isBuy === null ? null : isBuy ? "long" : "short",
        amount: num(oo.amount, oo.amountInDollars), rate: num(oo.rate, oo.openRate, oo.triggerRate) };
    }),
    closedTrades: [...arr(cp.history), ...arr(cp.closedPositions), ...arr(cp.trades)].map((t, i) => {
      const tt = obj(t); const pnlObj = obj(tt.unrealizedPnL ?? tt.realizedPnL);
      const iid = num(tt.instrumentID, tt.instrumentId);
      return { id: String(tt.positionID ?? tt.tradeID ?? tt.id ?? i), instrumentId: iid,
        symbol: (iid !== null ? instruments.get(iid)?.symbol : null) ?? (typeof tt.symbol === "string" ? tt.symbol : null),
        pnl: num(pnlObj.pnL, pnlObj.pnl, tt.netProfit, tt.pnl, tt.profit, tt.realizedPnl),
        closeDate: typeof tt.closeDateTime === "string" ? tt.closeDateTime : typeof tt.closeDate === "string" ? tt.closeDate : null };
    }),
    realizedPnl: (() => {
      const vals = [...arr(cp.history), ...arr(cp.closedPositions)].map((t) => {
        const tt = obj(t); const o = obj(tt.realizedPnL ?? tt.unrealizedPnL);
        return num(o.pnL, o.pnl, tt.netProfit, tt.pnl, tt.profit, tt.realizedPnl);
      }).filter((v): v is number => v !== null);
      return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
    })(),
    allocation,
    missing,
  };
}
