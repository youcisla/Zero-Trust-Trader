// Client-side presentation helpers: friendly errors + per-symbol currency.
// Nothing here invents data — unknown currency falls back to a plain number
// label only where the symbol convention is genuinely the US default.

/** Turn a raw thrown error into a plain-language message. Human-readable
 *  server messages pass through; codes / HTTP statuses / network failures
 *  are translated. Never shows "Error: ..." or snake_case codes. */
export function friendlyError(error: unknown, fallback = "Something went wrong. Please try again."): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const msg = raw.replace(/^Error:\s*/i, "").trim();
  if (!msg) return fallback;
  const lower = msg.toLowerCase();
  if (/failed to fetch|network|load failed/.test(lower))
    return "Could not reach the server. Check your connection and try again.";
  if (/\b401\b|not_connected|sign in/.test(lower))
    return "Your eToro sign-in has expired or is missing. Please sign in again.";
  if (/\b429\b|rate.?limit|too many/.test(lower))
    return "Too many requests right now. Wait a moment and try again.";
  if (/\b5\d\d\b|not_configured|unknown_action|bad_/.test(lower)) return fallback;
  // Snake_case codes and other machine strings are not shown to users.
  if (/^[a-z0-9_]+$/.test(msg)) return fallback;
  return msg.length > 200 ? fallback : msg;
}

const CODE_SYMBOL: Record<string, string> = {
  USD: "$", EUR: "€", GBP: "£", JPY: "¥", CHF: "CHF ", CAD: "C$", AUD: "A$",
  NZD: "NZ$", HKD: "HK$", CNY: "¥", KRW: "₩", INR: "₹", BRL: "R$", MXN: "Mex$",
  SEK: "kr ", NOK: "kr ", DKK: "kr ", PLN: "zł ", CZK: "Kč ", HUF: "Ft ",
  SGD: "S$", ZAR: "R ", TRY: "₺", ILS: "₪", AED: "د.إ ",
};

// Yahoo exchange suffix -> listing currency symbol.
const SUFFIX_SYMBOL: Record<string, string> = {
  PA: "€", DE: "€", F: "€", AS: "€", BR: "€", MI: "€", MC: "€", LS: "€",
  VI: "€", HE: "€", IR: "€", AT: "€", L: "£", SW: "CHF ", TO: "C$", V: "C$",
  AX: "A$", NZ: "NZ$", HK: "HK$", T: "¥", SS: "¥", SZ: "¥", KS: "₩",
  NS: "₹", BO: "₹", SA: "R$", MX: "Mex$", ST: "kr ", CO: "kr ", OL: "kr ",
  WA: "zł ", PR: "Kč ", SI: "S$", JO: "R ", IS: "₺", TA: "₪",
};

const INDEX_SYMBOL: Record<string, string> = {
  "^FCHI": "€", "^GDAXI": "€", "^STOXX50E": "€", "^IBEX": "€", "^FTSE": "£",
  "^N225": "¥", "^HSI": "HK$", "^AXJO": "A$", "^GSPTSE": "C$",
};

/** Currency prefix for a Yahoo-style symbol: AI.PA -> €, EURUSD=X -> $ (the
 *  quote currency), BTC-USD -> $, plain US tickers / futures -> $. */
export function currencyPrefix(ticker: string): string {
  const t = ticker.trim().toUpperCase();
  if (INDEX_SYMBOL[t]) return INDEX_SYMBOL[t];
  if (t.endsWith("=X")) {
    const pair = t.slice(0, -2).replace(/[^A-Z]/g, "");
    if (pair.length >= 6) return CODE_SYMBOL[pair.slice(-3)] ?? "";
    return "";
  }
  const crypto = t.match(/-([A-Z]{3,4})$/);
  if (crypto) return CODE_SYMBOL[crypto[1]] ?? (crypto[1] === "BTC" ? "₿" : "");
  const suffix = t.match(/\.([A-Z]{1,2})$/);
  if (suffix) return SUFFIX_SYMBOL[suffix[1]] ?? "";
  return "$";
}

export function formatPrice(ticker: string, value: number, digits = 2): string {
  return `${currencyPrefix(ticker)}${value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}
