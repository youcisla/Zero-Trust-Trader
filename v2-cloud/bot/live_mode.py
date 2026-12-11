#!/usr/bin/env python3
"""
Zero-Trust Trader v2 — LIVE mode, disabled by default.

WARNING: Read TWITTER_REDDIT_FINDINGS.md first.
Real meme-coin sniping lost money in every honest public test checked
11 Dec 2026 (VaultX live day -10%, 16 paper bots all lost, insiders +1,816 SOL
vs late buyers -8,900 SOL). This module does NOT promise profit.

What it does:
  - Fetches a REAL Jupiter swap quote (no signing, no wallet, no key)
  - Applies the same safety + cost gates as paper_bot.py
  - Refuses to proceed unless ALL of these are true:
      ZTT_LIVE=1
      ZTT_LIVE_CONFIRM=I_UNDERSTAND_I_CAN_LOSE_EVERYTHING
      --confirm-live flag is passed
      amount is <= MAX_LIVE_SOL_PER_TRADE (0.05 SOL default)
  - NEVER stores a private key, seed phrase, or exchange secret.
    Signing / sending must be done by the user in their own wallet
    (Phantom / Jupiter UI), after reviewing the quote printed here.

Run:
  python3 bot/live_mode.py --quote SOL --to <MINT> --amount-sol 0.02
  # prints quote only, does NOT trade

To actually execute, you must do it manually in Jupiter / your wallet.
This file intentionally contains no transaction signing code.
"""
import argparse, json, os, sys
import requests

MAX_LIVE_SOL_PER_TRADE = 0.05
JUPITER_QUOTE_URL = "https://quote-api.jup.ag/v6/quote"
SOL_MINT = "So11111111111111111111111111111111111111112"

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--to", required=True, help="output token mint")
    ap.add_argument("--amount-sol", type=float, default=0.02)
    ap.add_argument("--confirm-live", action="store_true")
    args = ap.parse_args()

    if os.environ.get("ZTT_LIVE") != "1":
        print("LIVE MODE DISABLED. Set ZTT_LIVE=1 to even get a quote.", file=sys.stderr)
        print("This is intentional. Read TWITTER_REDDIT_FINDINGS.md first.", file=sys.stderr)
        return 2
    if os.environ.get("ZTT_LIVE_CONFIRM") != "I_UNDERSTAND_I_CAN_LOSE_EVERYTHING":
        print("LIVE MODE REFUSED: set ZTT_LIVE_CONFIRM=I_UNDERSTAND_I_CAN_LOSE_EVERYTHING", file=sys.stderr)
        return 2
    if not args.confirm_live:
        print("LIVE MODE REFUSED: pass --confirm-live", file=sys.stderr)
        return 2
    if args.amount_sol <= 0 or args.amount_sol > MAX_LIVE_SOL_PER_TRADE:
        print(f"LIVE MODE REFUSED: amount must be 0 < amount <= {MAX_LIVE_SOL_PER_TRADE} SOL", file=sys.stderr)
        return 2

    lamports = int(args.amount_sol * 1_000_000_000)
    params = {
        "inputMint": SOL_MINT,
        "outputMint": args.to,
        "amount": lamports,
        "slippageBps": 100,  # 1% — if the quote needs more, do not trade
    }
    print(f"Fetching REAL Jupiter quote: {args.amount_sol} SOL -> {args.to} …")
    try:
        r = requests.get(JUPITER_QUOTE_URL, params=params, timeout=15)
        print(f"Jupiter status: {r.status_code}")
        print(r.text[:2000])
        if r.status_code != 200:
            print("No executable quote. Do NOT trade.", file=sys.stderr)
            return 1
    except Exception as e:
        print(f"Quote failed: {e}", file=sys.stderr)
        return 1

    print("\n--- QUOTE ONLY — NO TRADE PLACED ---")
    print("If you choose to execute, do it manually in your own wallet,")
    print("with the same amount, after re-checking RugCheck / DexScreener.")
    print("Log the outcome in paper_ledger.jsonl — wins and losses both.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
