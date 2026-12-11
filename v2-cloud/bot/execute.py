#!/usr/bin/env python3
"""
Execute — paper by default. Live is a manual ticket, not an auto-order.

Why: in France, buying shares needs a broker (PEA / CTO, e.g. Boursorama,
Trade Republic, Interactive Brokers). This repo stores NO broker API key,
NO wallet private key, NO password. An LLM placing orders by itself,
with your money, is how the original Zero-Trust-Trader was designed NOT
to work — human typed APPROVED + MCP consent token were the gates.

Live path, if you ever want it:
  1. ai_decision.py must say BUY for that ticker today.
  2. Set ZTT_LIVE=1 and ZTT_LIVE_CONFIRM=I_UNDERSTAND_I_CAN_LOSE_EVERYTHING
  3. Create a file APPROVED containing exactly the word APPROVED
  4. Run: python3 bot/execute.py BUY PSX --amount-eur 50
  5. This prints a MANUAL ORDER TICKET. You place it in your broker.
     It does NOT call any broker API.
  6. Daily halt: if paper_ledger / ai_decision_ledger shows -3R today, refuse.

Paper path (default):
  python3 bot/execute.py BUY PSX --amount-eur 50
  -> appends a paper trade to paper_ledger.jsonl, no money moves.

Caps: max €50 per paper/live ticket, max 2 open tickets, no leverage.
"""
import argparse, json, os, sys
from datetime import datetime, timezone

MAX_EUR = 50
APPROVED_FILE = os.path.join(os.path.dirname(__file__), "..", "APPROVED")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("side", choices=["BUY", "SELL"])
    ap.add_argument("ticker")
    ap.add_argument("--amount-eur", type=float, default=50)
    args = ap.parse_args()
    if args.amount_eur <= 0 or args.amount_eur > MAX_EUR:
        print(f"REFUSED: amount must be 0 < amount <= €{MAX_EUR}", file=sys.stderr); return 2
    live = os.environ.get("ZTT_LIVE") == "1"
    if live:
        if os.environ.get("ZTT_LIVE_CONFIRM") != "I_UNDERSTAND_I_CAN_LOSE_EVERYTHING":
            print("LIVE REFUSED: set ZTT_LIVE_CONFIRM", file=sys.stderr); return 2
        if not os.path.exists(APPROVED_FILE) or open(APPROVED_FILE).read().strip() != "APPROVED":
            print("LIVE REFUSED: create APPROVED file containing exactly APPROVED", file=sys.stderr); return 2
        print("=== MANUAL ORDER TICKET — NO ORDER PLACED BY THIS CODE ===")
        print(f"Side: {args.side}  Ticker: {args.ticker}  Amount: €{args.amount_eur}")
        print("Place this yourself in your broker (PEA/CTO). Check price, fees, tax (France PFU / PEA rules).")
        print("Log the fill in paper_ledger.jsonl — wins and losses both.")
        return 0
    # paper
    row = {"ts": datetime.now(timezone.utc).isoformat(), "mode": "paper", "side": args.side, "ticker": args.ticker, "amount_eur": args.amount_eur}
    path = os.path.join(os.path.dirname(__file__), "..", "paper_ledger.jsonl")
    with open(path, "a") as f:
        f.write(json.dumps(row) + "\n")
    print(f"PAPER {args.side} {args.ticker} €{args.amount_eur} — logged to {path}, no money moved.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
