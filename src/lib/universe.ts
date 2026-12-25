// Searchable instrument catalogue — generated lists, not a hard-coded handful.
// Sources/labels: symbols are Yahoo Finance symbols (the price source used
// by /api/scan, /api/history and /api/universe). eToro market-data search
// enriches portfolio instruments when a token is present; it does not
// replace this catalogue. A symbol listed here is NOT a promise that
// Yahoo/eToro returns a live price for it — unavailable symbols are
// shown as unavailable, never with an invented price.
// Verified-dead tickers removed 2026-12-12 (Yahoo 404, Round 1 sweep):
// ATVI, WBA, SQ, LIBRA-USD, IMR-USD, NANO/XNO-USD (duplicate of XNO-USD).
// ENGIE.PA and WLDO.PA were wrong symbols, corrected 2026-12-25 to ENGI.PA
// and WLN.PA. 42 euro-listed ETFs (.DE/.PA) were added the same day:
// dollar-priced ones cannot clear the cost gate for a euro account. They carry
// no tag on purpose: a tag would give them their own concentration group and
// let a book of ETFs exceed the shared 25% cap (risk-decision-gate.ts).

export type Category = "forex" | "crypto" | "companies" | "etfs" | "indices" | "commodities" | "bonds";
export type InstrumentKind =
  | "yield" // a yield (%), not a bond price: up = bond prices down
  | "volatility-index" // e.g. ^VIX: an indicator, not directly investable
  | "leveraged-inverse-vol-etf"
  | "meme-coin";
export type Instrument = {
  symbol: string; name: string; category: Category; tags: string[]; risk: string | null;
  /** Plain-language search aliases (bitcoin, yen, france, gold…). */
  aliases?: string[];
  kind?: InstrumentKind;
  /** Yields / VIX are macro indicators: never ranked as momentum "winners". */
  momentumExcluded?: boolean;
};
export const CATEGORIES: { id: Category | "all"; label: string }[] = [
  { id: "all", label: "All" }, { id: "forex", label: "Forex" },
  { id: "crypto", label: "Crypto" }, { id: "companies", label: "Companies / shares" },
  { id: "etfs", label: "ETFs" }, { id: "indices", label: "Indices" },
  { id: "commodities", label: "Commodities" }, { id: "bonds", label: "Bonds / rates" },
];
import data from "./universe.json";

const MEME_RISK =
  "High risk: meme coin — extreme volatility, rug/liquidity risk. Most meme coins go to zero.";
const LEVERAGED_RISK =
  "High risk: leveraged / inverse / volatility ETF — daily reset and decay mean it can lose value even when the underlying goes your way. Not a buy-and-hold instrument.";
const YIELD_RISK =
  "Yield, not a bond price: a rising yield means bond prices are falling. Shown as a macro indicator and excluded from momentum ranking.";
const VIX_RISK =
  "Volatility index, not directly investable: shown as a macro indicator and excluded from momentum ranking.";

// Plain-language aliases so "bitcoin", "yen", "france", "gold" find rows
// whose catalogue name is a bare ticker. Keys are Yahoo symbols.
const ALIASES: Record<string, string[]> = {
  "BTC-USD": ["bitcoin", "btc", "btcusd", "btc-usd"], "ETH-USD": ["ethereum", "ether", "eth"],
  "SOL-USD": ["solana"], "XRP-USD": ["ripple"], "DOGE-USD": ["dogecoin"],
  "ADA-USD": ["cardano"], "DOT-USD": ["polkadot"], "LINK-USD": ["chainlink"],
  "AVAX-USD": ["avalanche"], "LTC-USD": ["litecoin"], "BCH-USD": ["bitcoin cash"],
  "XLM-USD": ["stellar"], "ATOM-USD": ["cosmos"], "UNI7083-USD": ["uniswap"],
  "UNI-USD": ["uniswap"], "SHIB-USD": ["shiba", "shiba inu"],
  "PEPE24478-USD": ["pepe"], "WIF-USD": ["dogwifhat"], "XNO-USD": ["nano"],
  "ACT-USD": ["act i", "ai prophecy"], "TOSHI-USD": ["toshi"], "HIGHER-USD": ["higher"],
  AAPL: ["apple", "iphone"], MSFT: ["microsoft", "windows"], NVDA: ["nvidia"],
  AMZN: ["amazon"], META: ["facebook", "instagram", "meta"], GOOGL: ["google", "alphabet"],
  GOOG: ["google", "alphabet"], TSLA: ["tesla"], NFLX: ["netflix"],
  "AI.PA": ["air liquide", "france"], "TTE.PA": ["totalenergies", "total", "france"],
  "^FCHI": ["france", "french", "cac", "cac 40", "cac40", "paris"],
  "^GDAXI": ["germany", "german", "dax", "frankfurt"],
  "^FTSE": ["uk", "britain", "london", "ftse 100", "ftse100"],
  "^GSPC": ["s&p 500", "sp500", "s and p", "us stocks"], SPY: ["s&p 500", "sp500"],
  "^IXIC": ["nasdaq"], "^NDX": ["nasdaq 100", "nasdaq-100"], QQQ: ["nasdaq 100", "nasdaq-100"],
  "^DJI": ["dow jones", "dow"], "^RUT": ["russell 2000", "small cap"],
  "^VIX": ["vix", "volatility", "fear index"],
  "^STOXX50E": ["euro stoxx", "europe", "eurozone"],
  "^N225": ["nikkei", "japan"], "^HSI": ["hang seng", "hong kong"],
  "000001.SS": ["shanghai", "china"], "^BSESN": ["sensex", "india"],
  "^NSEI": ["nifty", "india"], "^AXJO": ["australia", "asx"],
  "GC=F": ["gold"], GLD: ["gold"], IAU: ["gold"], "SI=F": ["silver"], SLV: ["silver"],
  "CL=F": ["oil", "crude", "wti", "petroleum"], "BZ=F": ["oil", "brent", "crude"],
  USO: ["oil", "wti"], "NG=F": ["natural gas", "gas"], "HG=F": ["copper"],
  "PL=F": ["platinum"], "PA=F": ["palladium"], "ZC=F": ["corn"], "ZW=F": ["wheat"],
  "KC=F": ["coffee"], "CC=F": ["cocoa", "chocolate"], "SB=F": ["sugar"],
  "^TNX": ["10 year yield", "treasury yield", "us rates", "bond yield"],
  "^TYX": ["30 year yield", "treasury yield"], "^FVX": ["5 year yield", "treasury yield"],
  "^IRX": ["t-bill yield", "treasury yield"],
  "DX-Y.NYB": ["dollar index", "dxy", "us dollar"],
};

// Currency plain names, applied to both legs of every forex pair so
// "yen" / "euro" / "pound" match all pairs containing that currency.
const CURRENCY_NAMES: Record<string, string[]> = {
  USD: ["dollar", "us dollar"], EUR: ["euro"], GBP: ["pound", "sterling"],
  JPY: ["yen"], CHF: ["franc", "swiss franc"], CAD: ["canadian dollar", "loonie"],
  AUD: ["australian dollar", "aussie"], NZD: ["kiwi", "new zealand dollar"],
  CNY: ["yuan", "renminbi"], SEK: ["krona", "swedish"], NOK: ["krone", "norwegian"],
  DKK: ["krone", "danish"], PLN: ["zloty", "polish"], HUF: ["forint", "hungarian"],
  CZK: ["koruna", "czech"], MXN: ["peso", "mexican"], ZAR: ["rand", "south africa"],
  TRY: ["lira", "turkish"], SGD: ["singapore dollar"], HKD: ["hong kong dollar"],
  INR: ["rupee", "india"], BRL: ["real", "brazil"], KRW: ["won", "korea"],
  THB: ["baht", "thailand"], IDR: ["rupiah", "indonesia"], PHP: ["peso", "philippines"],
  ILS: ["shekel", "israel"], AED: ["dirham", "uae", "emirates"],
};

const YIELD_SYMBOLS = new Set(["^TNX", "^TYX", "^FVX", "^IRX"]);
const LEVERAGED_ETFS = new Set(["TQQQ", "SQQQ", "UPRO", "SPXU", "UVXY", "VXX", "BITI", "FNGS"]);
const EXTRA_MEME = new Set(["ACT-USD", "TOSHI-USD", "HIGHER-USD"]);

function enrich(raw: Instrument): Instrument {
  const i: Instrument = { ...raw, tags: [...raw.tags] };
  const aliases = new Set(ALIASES[i.symbol] ?? []);
  if (i.category === "forex" && /^[A-Z]{6}=X$/.test(i.symbol)) {
    for (const code of [i.symbol.slice(0, 3), i.symbol.slice(3, 6)])
      for (const a of CURRENCY_NAMES[code] ?? []) aliases.add(a);
  }
  if (i.category === "companies" && i.symbol.endsWith(".PA")) aliases.add("france");
  if (i.category === "companies" && i.symbol.endsWith(".DE")) aliases.add("germany");
  if (i.category === "companies" && i.symbol.endsWith(".L")) aliases.add("uk");
  if (i.category === "etfs" && /\.(DE|PA)$/.test(i.symbol))
    for (const a of ["euro etf", "ucits"]) aliases.add(a);
  if (aliases.size) i.aliases = [...aliases];

  if (YIELD_SYMBOLS.has(i.symbol)) {
    i.kind = "yield"; i.momentumExcluded = true; i.risk = i.risk ?? YIELD_RISK;
    if (!i.tags.includes("yield")) i.tags.push("yield");
  } else if (i.symbol === "^VIX") {
    i.kind = "volatility-index"; i.momentumExcluded = true; i.risk = i.risk ?? VIX_RISK;
    if (!i.tags.includes("volatility")) i.tags.push("volatility");
  } else if (LEVERAGED_ETFS.has(i.symbol)) {
    i.kind = "leveraged-inverse-vol-etf"; i.risk = i.risk ?? LEVERAGED_RISK;
    if (!i.tags.includes("leveraged/inverse/volatility")) i.tags.push("leveraged/inverse/volatility");
  } else if (EXTRA_MEME.has(i.symbol) || i.tags.includes("meme")) {
    i.kind = "meme-coin"; i.risk = i.risk ?? MEME_RISK;
    if (!i.tags.includes("meme")) i.tags.push("meme");
  }
  return i;
}

export const UNIVERSE: Instrument[] = (data as Instrument[]).map(enrich);

export const UNIVERSE_COUNTS: Record<string, number> = UNIVERSE.reduce(
  (acc, i) => { acc[i.category] = (acc[i.category] ?? 0) + 1; acc.all = (acc.all ?? 0) + 1; return acc; },
  {} as Record<string, number>,
);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// fast-anything profile (2026-12-13): searchUniverse was 31.8% of the
// representative CPU workload, almost all of it re-normalising every
// symbol/name/alias/tag and rebuilding haystacks on every query. The
// catalogue is static, so normalise once at module load. Behaviour is
// identical (same scoring, same stable order); a Rust napi port was
// also verified (629/629 replayed calls, 1.5x) but stays optional and
// disabled in production because native bindings do not deploy reliably
// on Vercel serverless — see docs/fast-anything.md.
type SearchEntry = {
  i: Instrument; symbol: string; name: string; aliases: string[]; haystack: string;
};
const SEARCH_INDEX: SearchEntry[] = UNIVERSE.map((i) => {
  const symbol = norm(i.symbol), name = norm(i.name);
  const aliases = (i.aliases ?? []).map(norm);
  return {
    i, symbol, name, aliases,
    haystack: [symbol, name, ...aliases, ...i.tags.map(norm)].join(" "),
  };
});

/** Ranked search: exact symbol/alias/name first, then prefix, then substring. */
export function searchUniverse(q = "", category = "all"): Instrument[] {
  const needle = norm(q);
  const pool = SEARCH_INDEX.filter((e) => category === "all" || e.i.category === category);
  if (!needle) return pool.map((e) => e.i);
  const tokens = needle.split(" ");
  const qLower = q.trim().toLowerCase();
  const scored: { i: Instrument; score: number }[] = [];
  for (const { i, symbol, name, aliases, haystack } of pool) {
    // Every token must appear somewhere (so "france cac" narrows, not widens).
    if (!tokens.every((t) => haystack.includes(t))) continue;
    let score = 0;
    if (symbol === needle || i.symbol.toLowerCase() === qLower) score += 100;
    if (aliases.includes(needle)) score += 90;
    if (i.category === "indices" && aliases.includes(needle)) score += 5; // "france" -> CAC 40 first
    if (name === needle) score += 80;
    if (name.startsWith(needle) || symbol.startsWith(needle)) score += 50;
    if (aliases.some((a) => a.startsWith(needle))) score += 40;
    if (name.includes(needle) || symbol.includes(needle)) score += 20;
    scored.push({ i, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.i);
}

export function findInstrument(symbol: string): Instrument | null {
  return UNIVERSE.find((i) => i.symbol.toUpperCase() === symbol.toUpperCase()) ?? null;
}
