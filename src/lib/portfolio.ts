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
  /** Rows dropped because the same stable id appeared in another
   *  bucket (FIN-03): counted once, and the drop is surfaced here. */
  duplicatesRemoved: number;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const num = (...vals: unknown[]): number | null => {
  for (const v of vals) if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** eToro instrument ids are positive integers; anything else is not
 *  an identity we may dedupe or enrich on. */
const instrumentIdOf = (o: Obj): number | null => {
  const id = num(o.instrumentID, o.instrumentId);
  return id !== null && Number.isInteger(id) && id > 0 ? id : null;
};
/** Currency only as a 3-letter code, normalised. Garbage ("US", a
 *  number) becomes null: downstream Intl currency formatting throws
 *  on invalid codes, and no currency is ever assumed (FIN-08). */
const currencyOf = (...vals: unknown[]): string | null => {
  for (const v of vals) {
    if (typeof v !== "string") continue;
    const c = v.trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(c)) return c;
  }
  return null;
};
const cleanStr = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
/** Prices/units must be positive to be shown; corrupt values stay null. */
const posNum = (...vals: unknown[]): number | null => {
  const n = num(...vals);
  return n !== null && n > 0 ? n : null;
};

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
      const id = instrumentIdOf(o);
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
  const currency = currencyOf(cp.currency, root.currency);
  let duplicatesRemoved = 0;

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
    const pid = entry.p.positionID ?? entry.p.positionId ?? entry.p.id;
    if (pid !== undefined && pid !== null && String(pid) !== "") {
      const key = String(pid);
      if (seenPositionIds.has(key)) { duplicatesRemoved++; continue; }
      seenPositionIds.add(key);
    }
    rawPositions.push(entry);
  }

  let dollarOnlyAmounts = 0;
  let negativeAmounts = 0;
  const positions: PositionRow[] = rawPositions.map(({ p, mirror }, i) => {
    const instrumentId = instrumentIdOf(p);
    const meta = instrumentId !== null ? instruments.get(instrumentId) : undefined;
    // FIN-08: a dollars-denominated field is only an invested amount
    // when the account currency is actually USD. Otherwise it stays
    // null rather than being relabelled in another currency.
    let invested = num(p.amount, p.investmentAmount, p.exposure);
    if (invested === null && num(p.initialAmountInDollars) !== null) {
      if (currency === "USD") invested = num(p.initialAmountInDollars);
      else dollarOnlyAmounts++;
    }
    if (invested !== null && invested < 0) { invested = null; negativeAmounts++; }
    const pnlObj = obj(p.unrealizedPnL ?? p.unrealisedPnL);
    const pnl = num(pnlObj.pnL, pnlObj.pnl, p.netProfit, p.pnl, p.profit);
    const isBuy = typeof p.isBuy === "boolean" ? p.isBuy : typeof p.IsBuy === "boolean" ? p.IsBuy : null;
    return {
      id: String(p.positionID ?? p.positionId ?? i),
      instrumentId,
      symbol: cleanStr(meta?.symbol) ?? cleanStr(p.symbol),
      name: cleanStr(meta?.name) ?? cleanStr(p.instrumentName),
      direction: isBuy === null ? null : isBuy ? "long" : "short",
      units: posNum(p.units, p.Units),
      openPrice: posNum(p.openRate, p.openPrice, p.entryPrice),
      currentPrice:
        posNum(instrumentId !== null ? rates.get(instrumentId) : null) ??
        posNum(p.currentRate, p.currentPrice, p.closeRate),
      invested,
      pnl,
      pnlPct: pnl !== null && invested ? (pnl / invested) * 100 : null,
      openDate: typeof p.openDateTime === "string" ? p.openDateTime : null,
      mirror,
    };
  });

  const incomplete: string[] = [];
  const investedVals = positions.map((p) => p.invested).filter((v): v is number => v !== null);
  const investedSum = investedVals.reduce((a, b) => a + b, 0);
  const invested = positions.length === 0 ? 0
    : investedVals.length && Number.isFinite(investedSum) ? investedSum : null;
  if (investedVals.length && !Number.isFinite(investedSum))
    incomplete.push("invested total overflowed (amounts too large to sum) — withheld");
  if (investedVals.length < positions.length)
    incomplete.push(`invested total incomplete (${positions.length - investedVals.length} of ${positions.length} positions missing amount)`);
  const pnlVals = positions.map((p) => p.pnl).filter((v): v is number => v !== null);
  const pnlSum = pnlVals.reduce((a, b) => a + b, 0);
  const unrealizedPnl = positions.length === 0 ? 0
    : pnlVals.length && Number.isFinite(pnlSum) ? pnlSum : null;
  if (pnlVals.length && !Number.isFinite(pnlSum))
    incomplete.push("unrealized P&L total overflowed — withheld");
  if (positions.length && unrealizedPnl === null) missing.push("unrealized P&L per position");
  else if (pnlVals.length < positions.length)
    incomplete.push(`unrealized P&L incomplete (${positions.length - pnlVals.length} of ${positions.length} positions missing P&L)`);

  // FIN-02 semantics guards. Equity is cash + invested + unrealised
  // P&L ONLY as a labelled estimate: whether `credit` already excludes
  // pending-order reservations or margin is unverified, so a pending
  // amount flags the estimate instead of being added (adding it could
  // double-count reserved funds). Negative cash (margin debit?) has
  // unverified semantics too — equity stays null rather than a
  // confidently wrong number. Realized P&L is never added here: it is
  // already inside cash once a trade closes.
  const equitySum =
    cash !== null && invested !== null && unrealizedPnl !== null
      ? cash + invested + unrealizedPnl
      : null;
  const equityEstimate =
    equitySum !== null && cash !== null && cash >= 0 && Number.isFinite(equitySum)
      ? equitySum
      : null;
  if (cash !== null && cash < 0)
    incomplete.push("available cash is negative (margin/reserved semantics unverified) — equity estimate withheld");
  if (equityEstimate !== null && incomplete.length)
    incomplete.push("equity estimate incomplete (built from partial totals above)");
  if (dollarOnlyAmounts)
    incomplete.push(`${dollarOnlyAmounts} position amount(s) returned only in dollars while account currency is ${currency ?? "unknown"} — excluded rather than relabelled`);
  if (negativeAmounts)
    incomplete.push(`${negativeAmounts} position amount(s) negative (semantics unverified) — excluded from totals`);

  // Allocation keyed by identity, not label alone: a position whose
  // symbol is literally "Cash" must not merge with / overwrite the
  // cash bucket, and two instruments sharing a symbol stay separate
  // rows (disambiguated below so UI keys by label stay unique).
  const byKey = new Map<string, { label: string; instrumentId: number | null; value: number }>();
  for (const p of positions) {
    if (p.invested === null) continue;
    const label = p.symbol ?? p.name ?? (p.instrumentId !== null ? `#${p.instrumentId}` : "Unknown");
    const key = `pos:${p.instrumentId ?? label}`;
    const cur = byKey.get(key);
    if (cur) cur.value += p.invested;
    else byKey.set(key, { label, instrumentId: p.instrumentId, value: p.invested });
  }
  if (cash !== null && cash > 0) byKey.set("cash", { label: "Cash", instrumentId: null, value: cash });
  const allocSum = [...byKey.values()].reduce((a, b) => a + b.value, 0);
  const allocTotal = Number.isFinite(allocSum) ? allocSum : 0;
  if (!Number.isFinite(allocSum))
    incomplete.push("allocation total overflowed — percentages withheld (0%)");
  const labelCounts = new Map<string, number>();
  for (const r of byKey.values()) labelCounts.set(r.label, (labelCounts.get(r.label) ?? 0) + 1);
  const allocation = [...byKey.values()]
    .map((r) => ({
      label:
        (labelCounts.get(r.label) ?? 0) > 1 && r.instrumentId !== null
          ? `${r.label} (#${r.instrumentId})`
          : r.label,
      value: r.value,
      pct: allocTotal ? (r.value / allocTotal) * 100 : 0,
    }))
    .sort((a, b) => b.value - a.value);
  if (investedVals.length < positions.length)
    incomplete.push("allocation incomplete (positions missing amount are excluded)");
  if (cash === null && positions.length)
    incomplete.push("allocation excludes unknown cash (cash was not returned)");
  if (cash !== null && cash < 0)
    incomplete.push("allocation excludes negative cash");

  // Pending orders (FIN-03): the same order id in both `orders` and
  // `ordersForOpen` is one reserved amount, not two. Rows without a
  // stable id are all kept — identity is never invented to dedupe.
  const seenOrderIds = new Set<string>();
  let negativePendingAmounts = 0;
  const pendingOrderRows: PendingOrderRow[] = [];
  for (const o of [...arr(cp.orders), ...arr(cp.ordersForOpen)]) {
    const oo = obj(o);
    const rawId = oo.orderID ?? oo.orderId ?? oo.id;
    if (rawId !== undefined && rawId !== null && String(rawId) !== "") {
      const key = String(rawId);
      if (seenOrderIds.has(key)) { duplicatesRemoved++; continue; }
      seenOrderIds.add(key);
    }
    const iid = instrumentIdOf(oo);
    const meta = iid !== null ? instruments.get(iid) : undefined;
    const isBuy = typeof oo.isBuy === "boolean" ? oo.isBuy : null;
    let amount = num(oo.amount);
    if (amount === null && num(oo.amountInDollars) !== null && currency === "USD")
      amount = num(oo.amountInDollars);
    if (amount !== null && amount < 0) { amount = null; negativePendingAmounts++; }
    pendingOrderRows.push({
      id: String(rawId ?? pendingOrderRows.length), instrumentId: iid,
      symbol: cleanStr(meta?.symbol) ?? cleanStr(oo.symbol),
      name: cleanStr(meta?.name) ?? cleanStr(oo.instrumentName),
      direction: isBuy === null ? null : isBuy ? "long" : "short",
      amount, rate: posNum(oo.rate, oo.openRate, oo.triggerRate),
    });
  }
  if (negativePendingAmounts)
    incomplete.push(`${negativePendingAmounts} pending order amount(s) negative (semantics unverified) — excluded from reserved total`);

  // Closed rows from whichever bucket eToro actually returns; the same
  // trade appearing in two buckets (same id) is counted once, even
  // when one copy omits the instrument id. Same id with a *different*
  // instrument id is kept: that is not provably the same trade.
  const seenClosed = new Map<string, number | null>();
  const closedTrades: ClosedTradeRow[] = [];
  for (const t of [...arr(cp.history), ...arr(cp.closedPositions), ...arr(cp.trades)]) {
    const tt = obj(t); const pnlObj = obj(tt.realizedPnL ?? tt.unrealizedPnL);
    const iid = instrumentIdOf(tt);
    const rawId = tt.positionID ?? tt.tradeID ?? tt.id;
    const id = String(rawId ?? closedTrades.length);
    if (rawId !== undefined && rawId !== null && String(rawId) !== "") {
      const seenIid = seenClosed.get(id);
      if (seenClosed.has(id) && (seenIid == null || iid === null || seenIid === iid)) {
        duplicatesRemoved++;
        continue;
      }
      if (!seenClosed.has(id)) seenClosed.set(id, iid);
    }
    const meta = iid !== null ? instruments.get(iid) : undefined;
    closedTrades.push({ id, instrumentId: iid,
      symbol: cleanStr(meta?.symbol) ?? cleanStr(tt.symbol),
      name: cleanStr(meta?.name) ?? cleanStr(tt.instrumentName),
      pnl: num(pnlObj.pnL, pnlObj.pnl, tt.netProfit, tt.pnl, tt.profit, tt.realizedPnl),
      closeDate: typeof tt.closeDateTime === "string" ? tt.closeDateTime : typeof tt.closeDate === "string" ? tt.closeDate : null });
  }
  // Realized P&L is derived from exactly the closed rows shown — never
  // a different bucket set, never invented when rows/P&L are absent.
  const realizedVals = closedTrades.map((t) => t.pnl).filter((v): v is number => v !== null);
  const realizedSum = realizedVals.reduce((a, b) => a + b, 0);
  const realizedPnl = realizedVals.length && Number.isFinite(realizedSum) ? realizedSum : null;
  if (closedTrades.length && realizedPnl === null) missing.push("realized P&L per closed trade");
  else if (realizedVals.length < closedTrades.length)
    incomplete.push(`realized P&L incomplete (${closedTrades.length - realizedVals.length} of ${closedTrades.length} closed trades missing P&L)`);

  const pendingAmounts = pendingOrderRows.map((o) => o.amount).filter((v): v is number => v !== null);
  const pendingSum = pendingAmounts.reduce((a, b) => a + b, 0);
  const pendingAmount = pendingOrderRows.length === 0 ? 0
    : pendingAmounts.length && Number.isFinite(pendingSum) ? pendingSum : null;
  if (pendingAmounts.length < pendingOrderRows.length)
    incomplete.push(`pending reserved total incomplete (${pendingOrderRows.length - pendingAmounts.length} of ${pendingOrderRows.length} pending orders missing amount)`);
  if (pendingAmount !== null && pendingAmount > 0 && equityEstimate !== null)
    incomplete.push("equity estimate does not add the pending-order reserved amount (whether available cash already excludes it is unverified — adding it could double-count)");
  if (duplicatesRemoved)
    incomplete.push(`${duplicatesRemoved} duplicate row(s) across eToro buckets counted once`);
  // incomplete notes are also surfaced via `missing` for existing UI.
  missing.push(...incomplete);
  return {
    currencyNote: currency
      ? `Amounts in ${currency} as returned by eToro.`
      : "Amounts as returned by eToro; account currency was not returned, so no currency is assumed.",
    currency,
    allocationDenominator:
      cash === null
        ? "Allocation % divides by invested position amounts only (cash was not returned; pending orders and unrealised P&L excluded) — it is not a share of account equity."
        : "Allocation % divides by cash + invested position amounts (pending orders excluded, unrealised P&L excluded) — it is not a share of account equity.",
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
    duplicatesRemoved,
  };
}
