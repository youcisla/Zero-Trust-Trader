#!/usr/bin/env python3
"""Purged walk-forward windows: train on the past, test on the next block.

The one thing an out-of-sample claim needs and this tree did not have: a split
where the test block is never visible to the training side, with a gap wide
enough that a label looking `lookahead` bars ahead cannot leak across the
boundary. The idea is taken from PyBroker's `walkforward_split` (Commons Clause,
so the mechanism is adopted and none of its code is); the purge rule is the one
the 2026-12-04 audit asks for (docs/audit-2026-12-04.md, N4).

Expanding windows by default: every window trains on everything before it, the
way a live system would have. `--rolling N` fixes the training length instead.

    python tools/walkforward.py --bars 15000 --windows 5 --lookahead 32
    python tools/walkforward.py --bars 15000 --windows 5 --rolling 4000 --json

Read-only: it prints index ranges and checks its own invariants.
"""

from __future__ import annotations

import argparse
import json


def purged_windows(n: int, windows: int, lookahead: int = 1,
                   rolling: int | None = None) -> list[dict]:
    """Split `n` bars into `windows` contiguous test blocks, each with a train set.

    Every returned window is ``{"train": (a, b), "test": (c, d)}`` with ``b <= c``:

      * test blocks are contiguous and cover the end of the series,
      * ``c - b >= lookahead`` before the first test bar (the purge gap),
      * train is everything before the purge, or the last `rolling` bars of it.
    """
    if n <= 0:
        raise ValueError("n must be positive")
    if windows <= 0:
        raise ValueError("windows must be positive")
    if lookahead <= 0:
        raise ValueError("lookahead must be positive")
    if rolling is not None and rolling <= 0:
        raise ValueError("rolling must be positive")
    step = n // (windows + 1)
    if step <= lookahead + 1:
        raise ValueError(f"{n} bars cannot hold {windows} windows with a "
                         f"{lookahead}-bar purge and a usable train set")
    out = []
    for w in range(windows):
        test_start = step * (w + 1)
        test_end = n if w == windows - 1 else test_start + step
        train_end = test_start - lookahead
        train_start = 0 if rolling is None else max(0, train_end - rolling)
        if train_end - train_start < 2:
            raise ValueError("window has no training bars before the purge")
        out.append({"train": (train_start, train_end), "test": (test_start, test_end)})
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bars", type=int, required=True, help="total bars available")
    ap.add_argument("--windows", type=int, default=5)
    ap.add_argument("--lookahead", type=int, default=1,
                    help="bars a label looks ahead; purged before each test block")
    ap.add_argument("--rolling", type=int, default=None,
                    help="fixed training length (default: expanding)")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    try:
        windows = purged_windows(a.bars, a.windows, a.lookahead, a.rolling)
    except ValueError as exc:
        print(f"refused: {exc}")
        return 2
    # The invariants are the product, so they are checked, not asserted in prose.
    for w in windows:
        assert w["test"][0] - w["train"][1] >= a.lookahead
        assert w["test"][0] < w["test"][1] <= a.bars
    if a.json:
        print(json.dumps(windows, indent=2))
        return 0
    for k, w in enumerate(windows, 1):
        tr, te = w["train"], w["test"]
        print(f"window {k}: train [{tr[0]:>6}, {tr[1]:>6})  purge "
              f"{te[0] - tr[1]:>3}  test [{te[0]:>6}, {te[1]:>6})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
