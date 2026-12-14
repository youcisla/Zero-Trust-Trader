export const DEFAULT_SYMBOL = "BTC-USD";
export const DEFAULT_SYMBOL_LABEL = "BTCUSD";
export const DEFAULT_TIMEFRAME = "MAX" as const;
const ALIASES: Record<string,string> = { BTCUSD:"BTC-USD", ETHUSD:"ETH-USD", SOLUSD:"SOL-USD", EURUSD:"EURUSD=X" };
export function normalizeSymbolInput(v:string){ const s=v.trim().toUpperCase(); return ALIASES[s] ?? s; }
export function displaySymbol(v:string){ return v==="BTC-USD" ? DEFAULT_SYMBOL_LABEL : v; }
export type RenderCandle={time:number;open:number;high:number;low:number;close:number;volume:number|null;adjustedClose?:number|null};
/** Aggregate only for canvas rendering; API/coverage/table keep every bar. */
export function downsampleForRender<T extends RenderCandle>(candles:T[], maxPoints=2500):T[] {
  if(candles.length<=maxPoints) return candles;
  const bucket=Math.ceil(candles.length/maxPoints); const out:T[]=[];
  for(let i=0;i<candles.length;i+=bucket){ const g=candles.slice(i,i+bucket); const vols=g.map(c=>c.volume).filter((v):v is number=>v!==null);
    out.push({...g[g.length-1], time:g[0].time, open:g[0].open, high:Math.max(...g.map(c=>c.high)), low:Math.min(...g.map(c=>c.low)), close:g[g.length-1].close, volume:vols.length?vols.reduce((a,b)=>a+b,0):null}); }
  return out;
}
