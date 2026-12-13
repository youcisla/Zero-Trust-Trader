# Auth journey, 3D dashboard, history and freshness

Date: 2026-12-13. Unslop audit → direction → passes applied to every
changed surface (spacing, colour, icons, copy, type, layout, details,
visuals, motion). Direction: serious trading terminal, evidence-first.

## Research sources

- Reddit voice was not directly retrievable in this run (site searches
  returned no threads); no Reddit consensus is claimed. Triangulated
  fintech/OAuth evidence instead, e.g. completion ≠ trust and login as
  an orientation moment:
  https://zurb.com/blog/why-financial-products-work-but-still-lose-trust
  and connect drop-off / pre-screen practice:
  https://medium.com/@FintegrationFS/plaid-link-best-practices-ux-conversion-tips-that-reduce-drop-off-in-bank-linking-c3b5fddf8930
- YouTube: broker OAuth ordering (mode → connect → active account)
  https://www.youtube.com/watch?v=WZLWDvEUqhk ; value before sign-up
  https://www.youtube.com/watch?v=f2H4RrP79gc ; auth lifecycle/revoke
  https://www.youtube.com/watch?v=ljZk9DWkFbY ; 3D objects as data
  records https://www.youtube.com/watch?v=6ziTCHn86dU
- Facebook/Instagram: social search returned dashboard looks (dark hero
  balance, asset cards, central chart) and onboarding carousels, but no
  broker OAuth consent flow. Examples:
  https://www.instagram.com/p/Db5bqeRERo5/ and progress-card pattern
  https://www.threads.com/@mikedesignofficial/post/DU57RSvie5S
  3D social reels were mostly isometric lead-gen scenes; real numbers
  sat in flat 2D chips over the 3D, which is the pattern kept here.
- Benchmarks: eToro Real/Virtual switcher and per-environment,
  per-permission API credentials; TradingView paper in the same panel;
  Robinhood fund-later; Coinbase revocable sessions; Binance Demo vs
  Testnet disambiguation; Linear outcome-headed portal; Stripe OAuth
  state/typed errors. Full notes were prepared in the research pass.

## Journey implemented

- Before auth: home shows value first (catalogue, history, news,
  evidence), 3-step connect explanation, one primary CTA
  "Connect eToro — Real, read-only", explore-without-signing-in, and
  optional Demo as a secondary choice. No dead balance dashboard.
- Login: two-column portal — what you see before/after, step indicator,
  account choice (Real default, Demo optional), can/cannot consent
  summary, session length, disconnect/revoke, error recovery.
- Callback: signed state carries account + validated internal
  `returnTo`; success lands on the return page or `/portfolio` with
  `connected=1&account=…`, failure lands on `/login?error=…`. Never JSON.
- After auth: portfolio first-run checklist (mode, snapshot check, one
  next step), header shows connected account + session expiry time,
  allocation bars from real eToro allocation only.
- Expiry/disconnect: reconnect preserves the page via `returnTo`;
  disconnect revokes and resets the view choice to the Real default.

Safety is unchanged: Real is read-only, Demo optional, paper trading
places no real orders, no write/trading/withdrawal scope is used.

## 3D dashboard

Universe Orb: one point per catalogued symbol (877), colour = asset
class only, drag to rotate, category selection shows count/share and
links to `/markets?category=…`, legend is the keyboard/screen-reader
equivalent, reduced-motion/save-data/no-WebGL get the same-information
SVG. Portfolio allocation bars: height = real allocation share, colour
is category only, P&L stays signed text in the table. No invented
prices, performance colours, order-book depth (no L2 feed exists), or
decorative data-like particles.

## History: maximum available, honestly sourced

TradingView data cannot legally be extracted for this app: no public
data API/export, widgets are display-only embeds, and scraping /
non-display use is prohibited
(https://tw.tradingview.com/widget-docs/faq/data,
https://www.tradingview.com/policies). The chart is the TradingView
Lightweight Charts library fed by our own data.

`MAX` timeframe now requests Yahoo daily bars from `period1=0`
(`range=max` coarsens to monthly and was replaced). Verified locally
2026-12-13: AAPL first bar 1980-12-12, 11,593 daily bars; SPY
1993-01-29, 8,526; BTC-USD 2014-09-17, 4,471; EURUSD=X 2003-12-01,
5,976 (34 gap bars dropped); ^FCHI 1990-03-01, 9,344 (147 gaps);
GC=F 2000-08-30, 6,597 (83 gaps). Adjusted close was returned for all
six. `/api/history` returns coverage metadata (source, range, interval,
bars, first/last bar, gaps dropped, adjusted-close availability) and
the chart displays it. First bar is the earliest Yahoo has, which may
post-date inception for some symbols.

Limits: intraday-from-inception is not available free (Yahoo intraday
windows are days-to-~2-years depending on interval; eToro candles cap
at 1,000 per call). Licensed routes if deeper/intraday history is
required: Tiingo (30+ years EOD), Alpha Vantage, Massive/Polygon;
crypto klines are pageable to pair inception on Binance; ECB forex
fixings are keyless since 1999; FRED covers rates. Prices/limits in
the research pass were reported, not independently purchased/verified.

## Real-time: tiered freshness, never delayed-as-live

Free true-real-time for all 877 symbols does not exist. Current
implementation is honest polling: status/portfolio 30s, scan/news 30s,
chart 30s on 1D/1W and 60s otherwise, universe 60s, each surface
labelled with fetched-at/freshness and "polling, delayed/cached — not
a live stream" where relevant. SSE was previously removed because
holding Vercel serverless instances burned quota for polled data;
Vercel websockets/SSE also die at function max duration, so a future
stream needs scheduled rotation or an always-on relay.

Upgrade path, in order: browser-direct crypto websockets (free,
e.g. Binance public streams), a server-side keyed feed for a visible
watchlist subset (e.g. Finnhub free websocket 50 symbols), then a paid
licence + relay for all-symbol real-time (e.g. Twelve Data Pro or
Alpaca SIP for US, reported $99/mo class). News stays RSS-based with
source/time/URL, dedupe and crude-sentiment labelling; NewsAPI free is
dev-only/24h-delayed and must not be built on.

## Acceptance checks

Before-auth home/login, connect start, callback success/error,
return-to validation, after-auth portfolio checklist, session expiry
label, disconnect, account switch, 3D drag/category link/fallback,
MAX history coverage per category, pages 200, universe 877, status
`account_default: real`, paper-only.
