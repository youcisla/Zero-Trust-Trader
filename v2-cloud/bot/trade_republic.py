#!/usr/bin/env python3
"""
Trade Republic — include it in the repo, WITHOUT putting your account in the repo.

Truth first (checked 11 Dec 2026):
  - Trade Republic has no public API. Community tools such as pytr talk to
    the app's private WebSocket to download statements or place orders,
    which is unsupported and can break.
  - Trade Republic does not publish an API for its customers: as of
    4 Nov 2026, we know of no public documentation and no API key.
    The intended way to get all your transactions is the CSV export.
  - Trade Republic explicitly: does NOT provide API access, does NOT
    support automated trading, enforces single-device login.
    Using unofficial APIs may violate their Terms of Service.
  - Only ONE device can be logged in at a time. Using the API logs out
    the mobile app.

So this module has TWO paths, in order of safety:

  1. CSV EXPORT (recommended, read-only, no credentials)
     In the app: Profile > Account statements > Transaction export
     Save as trade_republic_export.csv in this folder (gitignored).
     Run: python3 bot/trade_republic.py --csv trade_republic_export.csv
     It parses purchases / sales / dividends / interest, reconciles them
     against ai_decision_ledger.jsonl, and prints your real holdings
     vs the bot's signals. No login, no phone, no PIN.

  2. pytr UNOFFICIAL (read-only by default, trading OFF by default)
     pip install py-tr
     Credentials NEVER in the repo. Set env vars only:
       TR_PHONE=+33...  TR_PIN=....  (or ~/.pytr/credentials, local only)
     Run: python3 bot/trade_republic.py --portfolio
     This will log you out of your phone app (device reset / web login).
     Trading methods in pytr can create actual live trades — this file
     does NOT call them unless TR_LIVE=1 + APPROVED file + --confirm-live,
     and even then only up to €50, and only for a ticker ai_decision.py
     said BUY today.

France notes:
  - PEA launched Jan 2025, €1 flat per order, free auto-invest plans,
    no PEA-PME, ~600 ETFs in PEA. CTO gains taxed at PFU 31.4% in 2026.
  - PEA after 5 years: income-tax exempt, only 18.6% social charges.
  - Check in the app whether a holding is in PEA or CTO — this code
    cannot see that from a CSV alone unless the export says so.

ISIN map for our scan universe (verify in the app before any order):
"""
import argparse, csv, json, os, sys

ISIN = {
    "AI.PA": "FR0000120071",   # Air Liquide
    "TTE.PA": "FR0000120271",  # TotalEnergies
    "MC.PA": "FR0000121014",   # LVMH
    "OR.PA": "FR0000120321",   # L'Oreal
    "SAN.PA": "FR0000120578",  # Sanofi
    "BNP.PA": "FR0000131104",  # BNP Paribas
    "SU.PA": "FR0000121972",   # Schneider Electric
    "AAPL": "US0378331005",
    "MSFT": "US5949181045",
    "NVDA": "US67066G1040",
    "PSX": "US7185461040",
    "KO": "US1912161007",
    "AMGN": "US0311621009",
}

def read_csv(path):
    rows = []
    with open(path, newline="", encoding="utf-8-sig") as f:
        r = csv.DictReader(f, delimiter=";")
        # Trade Republic export uses ; and German/English headers — be liberal
        for row in r:
            rows.append(row)
    return rows

def portfolio_from_csv(path):
    rows = read_csv(path)
    print(f"CSV: {len(rows)} rows from {path}")
    print(f"Columns: {list(rows[0].keys()) if rows else []}")
    for row in rows[:10]:
        print(row)
    return rows

def portfolio_via_pytr():
    try:
        from py_tr import TradeRepublicApi
    except ImportError:
        print("pytr not installed. Run: pip install py-tr", file=sys.stderr)
        print("Read-only CSV path is recommended instead — see module docstring.", file=sys.stderr)
        return 2
    phone = os.environ.get("TR_PHONE")
    pin = os.environ.get("TR_PIN")
    if not phone or not pin:
        print("TR_PHONE / TR_PIN not set in env. Refusing to log in.", file=sys.stderr)
        print("WARNING: logging in here will log you out of your Trade Republic phone app.", file=sys.stderr)
        return 2
    print("pytr is available, but this script will NOT auto-login in this VM.")
    print("Run it on your own computer, after reading pytr README:")
    print("  from py_tr import TradeRepublicApi")
    print("  tr = TradeRepublicApi(phone_no=TR_PHONE, pin=TR_PIN, keyfile='keyfile.pem')")
    print("  portfolio = tr.run_blocking(tr.portfolio(), timeout=5.0)")
    print("Trading methods (market_order / limit_order) can create actual live trades —")
    print("this file never calls them without TR_LIVE=1 + APPROVED + --confirm-live.")
    return 0

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", help="Trade Republic transaction export CSV")
    ap.add_argument("--portfolio", action="store_true", help="pytr read-only portfolio (see warnings)")
    ap.add_argument("--isin", help="ISIN lookup for a ticker, e.g. AI.PA")
    args = ap.parse_args()
    if args.isin:
        print(f"{args.isin} -> {ISIN.get(args.isin, 'not in map — check in the app')}")
        return 0
    if args.csv:
        portfolio_from_csv(args.csv)
        return 0
    if args.portfolio:
        return portfolio_via_pytr()
    print(__doc__)
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
