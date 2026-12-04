"""The one list of strategy families the funnel may test.

tier2_patterns, tier3_deep, the Time Machine CLI and the docs all read LIVE, so
a family cannot be traded by the matrix and unknown to the accounting, or
accepted by analyse() and absent from the matrix.

LEGACY is quarantined history: the scanners remain because the parity fixtures
compare them against an independent implementation, but analyse() refuses
them. A manual run of a family the funnel does not trade produces a hypothesis
count the ledger never sees (docs/audit-2026-12-04.md, N8).
"""

LIVE = ("donchian", "rsi", "bollinger")
LEGACY = ("pullback", "macd")


def live(strategy: str) -> bool:
    return strategy in LIVE
