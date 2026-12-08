# Account contract - the one page every component reads first

Written from the prompt's intake rule: one page, plain English, no code.
Everything here is a decision of the owner's; a component that disagrees
with this page refuses rather than overrides it.

## Account

- **Broker / platform:** the MT5 terminal on this machine, **demo account only**
  (the pre-flight refuses any server whose name does not contain `demo`).
- **Currency and size:** EUR, balance and equity about 200 on the demo
  (read live: `python risk_budget.py`). Leverage is the broker's 1:30.
- **Smallest trade:** 0.01 lots - the only size this account can afford.

## What the bot may do today

| Action | Status |
| --- | --- |
| Research, scan, backtest, write reports | allowed, free |
| Shadow trades (the forward test) | allowed, recorded in `docs/forward/signals-0001.jsonl` |
| Protective actions (trail, break-even, session close) | allowed through `position_manager.py`, risk-reducing only |
| **Demo orders** (entries) through the `mt5_mcp` bridge | authorized by the owner on 2026-12-07, via `demo_pilot.py` |
| Real-money orders | **never** - not by any component, any flag |

## Limits (the defaults in `demo_pilot.py`)

- Max 2 open positions, 3 new trades per UTC day.
- Stop for the day at -3R realized or 5 closed trades.
- One position per symbol; stop 1.5 x ATR14; no take-profit (the supervisor trails).
- Session: entries only 05:00-17:00 UTC; everything closes at the 17:00 session end.

## Decisions only the owner can fill in

1. **Markets.** Which symbols should the pilot trade? (The liquid universe
   currently holds 152 across shares, FX, indices, commodities and crypto;
   the pilot defaults to the first N of it.)
2. **Risk per trade.** 0.01 lots is 1R; is 1R per trade acceptable, or should
   the stop be tightened so 1R is a smaller share of equity?
3. **Daily target.** Do you want a daily profit lock - stop trading once the day
   is green by X R? (It raises the share of green days and slightly lowers mean R.)
4. **Never-trade list.** Any symbol or market you refuse outright?
5. **Paid calls.** Is any budget authorized for the desk's optional model
   layers? Default: none.

Until these are answered, the pilot runs with the defaults above.

## The owner's answers (2026-12-07), as understood

1. **Markets:** everything the terminal offers ("all of them and more").
   The pilot trades from `liquid_universe.json` - every symbol the terminal
   quotes is measured, and the 152 that survive the spread/ATR veto are what a
   scan can see. Trading the 1,561 rejected ones would mean paying spreads that
   are wider than the edge, which contradicts answer 2.
2. **Risk:** "long risk to not lose instant money" - read as: do not be stopped
   out by noise. The lever with 0.01 lots is stop distance, so 2.0 x ATR instead
   of 1.5. Note the trade-off: a wider stop loses MORE per stop-out, it only
   loses it less often.
3. **Daily target: 20R.** Stated plainly: at 1R per trade and 3 trades a day
   this cannot bind, and reaching it would need either dozens of trades or a
   much larger risk per trade - the ruin path in `docs/SIZE-AND-RUIN.md`. It is
   recorded as the owner's goal, not as a setting the code can honour safely.
4. **Never-trade list:** none ("trade everything").
5. **Paid calls:** "feel free" - recorded as authorization in principle. No
   amount is authorized, so nothing is spent until one is.
