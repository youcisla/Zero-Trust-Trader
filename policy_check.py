"""Prove the MT5 bridge policy is armed in the units the engine really uses.

Run:  python policy_check.py
Exit 0 = every control behaves as intended. Exit 1 = a control is broken.

This exercises the bridge's OWN code (load_config, check_preflight_limits) and
replays the exact requires_approval expression from tools/orders.py, so it
cannot drift from the shipped behaviour the way a prose description can.
"""

from __future__ import annotations

import sys
from decimal import Decimal

# The bridge is an external package that lives on the trading machine and is
# deliberately not a dependency of this tree, so CI cannot resolve it. Typed
# against the installed copy where present; unresolved is a known absence.
from mt5_mcp.config import load_config  # pyright: ignore[reportMissingImports]
from mt5_mcp.policy.preflight import PreflightInputs, check_preflight_limits  # pyright: ignore[reportMissingImports]
from mt5_mcp.types import OrderRequest  # pyright: ignore[reportMissingImports]


def requires_approval(cfg, volume: Decimal, price: Decimal) -> bool:
    """Verbatim replay of tools/orders.py: notional = volume * ref_price."""
    notional = volume * price
    threshold = cfg.policy.auto_approve_notional
    if threshold is None:
        # An unreadable threshold is not a disarmed one: the comparison below
        # raised TypeError and the run ended with no verdict at all.
        return True
    return bool(threshold > 0 and notional >= threshold)


def main() -> int:
    cfg = load_config()

    # Fail closed. The replay expression below treats auto_approve_notional <= 0
    # as "no order ever needs consent", which is the opposite of a safety gate.
    # If the config disarms it - or cannot state it - stop here instead of
    # reporting a green run.
    threshold = cfg.policy.auto_approve_notional
    if threshold is None or threshold <= 0:
        print(f"HARD STOP: auto_approve_notional={threshold} "
              "disarms the consent gate — every order would be auto-approved.\n"
              "Set a positive value in config.toml and re-run.")
        return 2

    ask = Decimal("1.12236")  # live EURUSD ask at setup time
    failures: list[str] = []

    def check(label: str, ok: bool, detail: str) -> None:
        print(f"  [{'PASS' if ok else 'FAIL'}] {label}: {detail}")
        if not ok:
            failures.append(label)

    print(f"config: auto_approve_notional={cfg.policy.auto_approve_notional} "
          f"max_notional_per_trade={cfg.policy.max_notional_per_trade} "
          f"max_orders_per_minute={cfg.policy.max_orders_per_minute} "
          f"allowlist={cfg.symbols.allowlist}")

    # 1. The gate must arm for the authorised 0.01-lot size.
    check(
        "consent gate fires on 0.01 lot",
        requires_approval(cfg, Decimal("0.01"), ask),
        f"notional={Decimal('0.01') * ask} >= {cfg.policy.auto_approve_notional}",
    )

    # 2. A 0.01-lot EURUSD entry passes preflight (allowed, pending approval).
    r1 = check_preflight_limits(
        "place_order",
        OrderRequest(symbol="EURUSD", side="buy", type="market", volume="0.01"),  # pyright: ignore[reportArgumentType]  (the bridge accepts a decimal string)
        PreflightInputs(notional=Decimal("0.01") * ask),
        cfg,
    )
    check("0.01 lot EURUSD passes preflight", r1 is None, f"refusal={r1}")

    # 3. Doubling the size must be refused by the cap, not merely advised.
    r2 = check_preflight_limits(
        "place_order",
        OrderRequest(symbol="EURUSD", side="buy", type="market", volume="0.02"),  # pyright: ignore[reportArgumentType]  (the bridge accepts a decimal string)
        PreflightInputs(notional=Decimal("0.02") * ask),
        cfg,
    )
    check(
        "0.02 lot EURUSD refused by max_notional_per_trade",
        r2 is not None and r2.code == "EXCEEDS_LOCAL_LIMIT",
        f"code={getattr(r2, 'code', None)}",
    )

    # 4. The symbol allowlist must refuse an out-of-scope instrument.
    r3 = check_preflight_limits(
        "place_order",
        OrderRequest(symbol="GBPUSD", side="buy", type="market", volume="0.01"),  # pyright: ignore[reportArgumentType]  (the bridge accepts a decimal string)
        PreflightInputs(notional=Decimal("0.01") * Decimal("1.27")),
        cfg,
    )
    check(
        "GBPUSD refused by symbol allowlist",
        r3 is not None and r3.code == "EXCEEDS_LOCAL_LIMIT",
        f"code={getattr(r3, 'code', None)}",
    )

    # 5. An exit must NEVER be blocked by the entry-side caps.
    r4 = check_preflight_limits(
        "close_position",
        OrderRequest(symbol="EURUSD", side="sell", type="market", volume="0.01"),  # pyright: ignore[reportArgumentType]  (the bridge accepts a decimal string)
        PreflightInputs(
            notional=Decimal("100"),
            estimated_realised_loss_on_close=Decimal("-50"),
        ),
        cfg,
    )
    check("close_position never blocked by caps", r4 is None, f"refusal={r4}")

    print()
    if failures:
        print(f"BROKEN: {', '.join(failures)}")
        return 1
    print("OK — gate armed, 0.01-lot ceiling enforced, exits always permitted.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
