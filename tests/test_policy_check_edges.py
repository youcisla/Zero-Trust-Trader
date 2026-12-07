"""Edge coverage for policy_check.py against a FAKE MT5 bridge.

policy_check.py imports the external ``mt5_mcp`` bridge, which lives on the
trading machine and is deliberately not a dependency of this tree, so no test
ever imported it. This suite installs fake ``mt5_mcp.config``,
``mt5_mcp.policy.preflight`` and ``mt5_mcp.types`` modules in ``sys.modules``
just long enough to import policy_check, then restores ``sys.modules`` exactly
as it was.

**This tests policy_check's OWN logic against a fake bridge, not the bridge.**
The fake has the bridge's shape (an OrderRequest, PreflightInputs, a refusal
with a ``code``), never its implementation, so nothing here proves the real
bridge is armed -- that is what running ``python policy_check.py`` on the
trading machine does. What it does prove is policy_check's side: the consent
replay at and around the threshold, every control's pass and fail path, the
exit codes, and that its output never prints values the config carries
privately.

The MT5 terminal is never touched: no fake here reaches MetaTrader5 at all.
"""

from __future__ import annotations

import contextlib
import io
import pathlib
import runpy
import sys
import types
import unittest
from dataclasses import dataclass, field
from decimal import Decimal
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]


# ---------------------------------------------------------------------------
# The fake bridge: just enough surface for policy_check's three imports.
# ---------------------------------------------------------------------------


@dataclass
class FakeOrderRequest:
    symbol: str
    side: str
    type: str
    volume: str


@dataclass
class FakePreflightInputs:
    notional: Decimal
    estimated_realised_loss_on_close: Decimal | None = None


class FakeRefusal:
    """The bridge's refusal shape: an object carrying a ``code``."""

    def __init__(self, code: str = "EXCEEDS_LOCAL_LIMIT"):
        self.code = code

    def __repr__(self) -> str:
        return f"FakeRefusal(code={self.code!r})"


@dataclass
class FakePolicy:
    auto_approve_notional: object = Decimal("0.01")
    max_notional_per_trade: object = Decimal("0.015")
    max_orders_per_minute: object = 2


@dataclass
class FakeSymbols:
    allowlist: list = field(default_factory=lambda: ["EURUSD"])


@dataclass
class FakeConfig:
    policy: FakePolicy = field(default_factory=FakePolicy)
    symbols: FakeSymbols = field(default_factory=FakeSymbols)
    # Values a real bridge config may carry and policy_check must never print.
    account_login: str = "12345678"
    password: str = "hunter2"
    api_key: str = "sk-live-0000000000"


def happy_config() -> FakeConfig:
    """A config whose consent gate arms for 0.01 lot at the live ask."""
    return FakeConfig()


def realistic_bridge(cfg: FakeConfig, calls: list | None = None):
    """A fake check_preflight_limits with the bridge's *shape*, not its code.

    Entry orders are refused above the per-trade cap or outside the allowlist;
    exits are never blocked. That is the behaviour policy_check asserts, so the
    fake lets the happy path be exercised end to end.
    """

    def check(action, order, inputs, config):
        if calls is not None:
            calls.append((action, order, inputs))
        if action == "close_position":
            return None
        if order.symbol not in config.symbols.allowlist:
            return FakeRefusal()
        if inputs.notional > config.policy.max_notional_per_trade:
            return FakeRefusal()
        return None

    return check


def scripted_bridge(*responses):
    """Return each scripted response in turn: r1, r2, r3, r4."""
    queue = list(responses)

    def check(action, order, inputs, config):
        return queue.pop(0)

    return check


_FAKE_NAMES = (
    "mt5_mcp",
    "mt5_mcp.config",
    "mt5_mcp.policy",
    "mt5_mcp.policy.preflight",
    "mt5_mcp.types",
)


def _fake_modules(load_config=None, check=None) -> dict:
    pkg = types.ModuleType("mt5_mcp")
    pkg.__path__ = []  # a package, so its submodules resolve

    config = types.ModuleType("mt5_mcp.config")
    config.load_config = load_config or happy_config

    policy_pkg = types.ModuleType("mt5_mcp.policy")
    policy_pkg.__path__ = []

    preflight = types.ModuleType("mt5_mcp.policy.preflight")
    preflight.PreflightInputs = FakePreflightInputs
    preflight.check_preflight_limits = check or (lambda *a, **k: None)

    bridge_types = types.ModuleType("mt5_mcp.types")
    bridge_types.OrderRequest = FakeOrderRequest

    return {
        "mt5_mcp": pkg,
        "mt5_mcp.config": config,
        "mt5_mcp.policy": policy_pkg,
        "mt5_mcp.policy.preflight": preflight,
        "mt5_mcp.types": bridge_types,
    }


@contextlib.contextmanager
def fake_bridge(load_config=None, check=None):
    """Install the fake bridge, then restore sys.modules exactly as it was."""
    saved = {name: sys.modules.get(name) for name in _FAKE_NAMES}
    sys.modules.update(_fake_modules(load_config, check))
    try:
        yield
    finally:
        for name, module in saved.items():
            if module is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = module


with fake_bridge():
    import policy_check as pc


def run_main(cfg: FakeConfig | None = None, check=None):
    """Call pc.main() with a fake config and bridge, returning (code, output)."""
    cfg = happy_config() if cfg is None else cfg
    if check is None:
        check = realistic_bridge(cfg)
    out = io.StringIO()
    with (
        mock.patch.object(pc, "load_config", return_value=cfg),
        mock.patch.object(pc, "check_preflight_limits", check),
        contextlib.redirect_stdout(out),
    ):
        code = pc.main()
    return code, out.getvalue()


# ---------------------------------------------------------------------------
# requires_approval: the verbatim replay of tools/orders.py's expression.
# ---------------------------------------------------------------------------


class RequiresApproval(unittest.TestCase):
    def cfg(self, threshold) -> FakeConfig:
        return FakeConfig(policy=FakePolicy(auto_approve_notional=threshold))

    def test_below_the_threshold_does_not_need_approval(self):
        self.assertFalse(
            pc.requires_approval(self.cfg(Decimal("5")), Decimal("1"), Decimal("4.99"))
        )

    def test_exactly_at_the_threshold_needs_approval(self):
        # The shipped expression is >=, so equality must arm the gate.
        self.assertTrue(
            pc.requires_approval(self.cfg(Decimal("5")), Decimal("1"), Decimal("5"))
        )

    def test_above_the_threshold_needs_approval(self):
        self.assertTrue(
            pc.requires_approval(self.cfg(Decimal("5")), Decimal("1"), Decimal("5.01"))
        )

    def test_zero_notional_is_below_any_positive_threshold(self):
        self.assertFalse(
            pc.requires_approval(self.cfg(Decimal("5")), Decimal("0"), Decimal("1.2"))
        )

    def test_negative_notional_is_below_any_positive_threshold(self):
        # A negative notional never arms consent; safe only while notional
        # cannot be negative (volume and price are positive on a real order).
        self.assertFalse(
            pc.requires_approval(self.cfg(Decimal("5")), Decimal("-1"), Decimal("1.2"))
        )

    def test_a_zero_threshold_disarms_the_gate(self):
        # Exactly why main() hard-stops on <= 0: a huge order needs no consent.
        self.assertFalse(
            pc.requires_approval(
                self.cfg(Decimal("0")), Decimal("1000"), Decimal("1000")
            )
        )

    def test_a_negative_threshold_disarms_the_gate(self):
        self.assertFalse(
            pc.requires_approval(
                self.cfg(Decimal("-1")), Decimal("1000"), Decimal("1000")
            )
        )

    def test_a_none_threshold_fails_closed(self):
        # A threshold that cannot be read needs approval: it never crashes and
        # never silently returns False.
        self.assertTrue(pc.requires_approval(self.cfg(None), Decimal("1"), Decimal("5")))


# ---------------------------------------------------------------------------
# main(): the hard stop, the happy path, and every control's fail path.
# ---------------------------------------------------------------------------


class MainHardStop(unittest.TestCase):
    def test_zero_threshold_hard_stops_with_exit_2(self):
        cfg = FakeConfig(policy=FakePolicy(auto_approve_notional=Decimal("0")))
        code, out = run_main(cfg)
        self.assertEqual(code, 2)
        self.assertIn("HARD STOP", out)
        self.assertIn("auto_approve_notional=0", out)
        self.assertIn("disarms the consent gate", out)
        # Nothing after the guard may run: no config line, no control checks.
        self.assertNotIn("[PASS]", out)
        self.assertNotIn("[FAIL]", out)
        self.assertNotIn("config:", out)

    def test_negative_threshold_hard_stops_with_exit_2(self):
        cfg = FakeConfig(policy=FakePolicy(auto_approve_notional=Decimal("-3")))
        code, out = run_main(cfg)
        self.assertEqual(code, 2)
        self.assertIn("HARD STOP", out)

    def test_a_none_threshold_hard_stops(self):
        # An unreadable threshold is a HARD STOP (exit 2), not a crash with no
        # verdict.
        cfg = FakeConfig(policy=FakePolicy(auto_approve_notional=None))
        rc, out = run_main(cfg)
        self.assertEqual(rc, 2)
        self.assertIn("HARD STOP", out)


class MainHappyPath(unittest.TestCase):
    def test_every_control_passes_and_exits_0(self):
        cfg = happy_config()
        calls: list = []
        code, out = run_main(cfg, realistic_bridge(cfg, calls))

        self.assertEqual(code, 0)
        self.assertNotIn("[FAIL]", out)
        for label in (
            "consent gate fires on 0.01 lot",
            "0.01 lot EURUSD passes preflight",
            "0.02 lot EURUSD refused by max_notional_per_trade",
            "GBPUSD refused by symbol allowlist",
            "close_position never blocked by caps",
        ):
            self.assertIn(f"[PASS] {label}", out)
        self.assertIn(
            "OK \u2014 gate armed, 0.01-lot ceiling enforced, exits always permitted.",
            out,
        )

        # Four bridge calls in order; the exit carries the notional and loss.
        self.assertEqual(
            [call[0] for call in calls],
            ["place_order", "place_order", "place_order", "close_position"],
        )
        self.assertEqual(calls[3][2].notional, Decimal("100"))
        self.assertEqual(calls[3][2].estimated_realised_loss_on_close, Decimal("-50"))

    def test_the_gate_fires_at_exactly_the_notional(self):
        # Pins the >= in the main() wiring, not just in requires_approval:
        # a strict > would leave an order at the threshold unapproved.
        cfg = FakeConfig(
            policy=FakePolicy(
                auto_approve_notional=Decimal("0.01") * Decimal("1.12236")
            )
        )
        code, out = run_main(cfg, realistic_bridge(cfg))
        self.assertEqual(code, 0)
        self.assertIn("[PASS] consent gate fires on 0.01 lot", out)


class ControlFailures(unittest.TestCase):
    """Each control, broken alone, is reported and turns the exit code to 1."""

    def assert_broken(self, out: str, label: str) -> None:
        self.assertIn(f"[FAIL] {label}", out)
        self.assertIn(f"BROKEN: {label}", out)
        self.assertEqual(out.count("[FAIL]"), 1)

    def test_consent_gate_that_does_not_fire(self):
        cfg = FakeConfig(policy=FakePolicy(auto_approve_notional=Decimal("100")))
        code, out = run_main(cfg, realistic_bridge(cfg))
        self.assertEqual(code, 1)
        self.assert_broken(out, "consent gate fires on 0.01 lot")
        self.assertIn("notional=0.0112236 >= 100", out)

    def test_preflight_refuses_the_authorised_size(self):
        refusal = FakeRefusal()
        code, out = run_main(
            check=scripted_bridge(refusal, FakeRefusal(), FakeRefusal(), None)
        )
        self.assertEqual(code, 1)
        self.assert_broken(out, "0.01 lot EURUSD passes preflight")
        self.assertIn(f"refusal={refusal}", out)

    def test_a_none_refusal_from_the_doubled_size(self):
        code, out = run_main(check=scripted_bridge(None, None, FakeRefusal(), None))
        self.assertEqual(code, 1)
        self.assert_broken(out, "0.02 lot EURUSD refused by max_notional_per_trade")
        self.assertIn("code=None", out)

    def test_a_wrong_code_from_the_doubled_size(self):
        code, out = run_main(
            check=scripted_bridge(
                None, FakeRefusal("SOMETHING_ELSE"), FakeRefusal(), None
            )
        )
        self.assertEqual(code, 1)
        self.assert_broken(out, "0.02 lot EURUSD refused by max_notional_per_trade")
        self.assertIn("code=SOMETHING_ELSE", out)

    def test_a_none_refusal_from_the_out_of_scope_symbol(self):
        code, out = run_main(check=scripted_bridge(None, FakeRefusal(), None, None))
        self.assertEqual(code, 1)
        self.assert_broken(out, "GBPUSD refused by symbol allowlist")

    def test_a_wrong_code_from_the_out_of_scope_symbol(self):
        code, out = run_main(
            check=scripted_bridge(None, FakeRefusal(), FakeRefusal("OTHER"), None)
        )
        self.assertEqual(code, 1)
        self.assert_broken(out, "GBPUSD refused by symbol allowlist")
        self.assertIn("code=OTHER", out)

    def test_an_exit_blocked_by_caps(self):
        code, out = run_main(
            check=scripted_bridge(None, FakeRefusal(), FakeRefusal(), FakeRefusal())
        )
        self.assertEqual(code, 1)
        self.assert_broken(out, "close_position never blocked by caps")

    def test_every_failure_is_listed_in_control_order(self):
        cfg = FakeConfig(policy=FakePolicy(auto_approve_notional=Decimal("100")))
        code, out = run_main(
            cfg,
            scripted_bridge(FakeRefusal(), None, None, FakeRefusal()),
        )
        self.assertEqual(code, 1)
        self.assertIn(
            "BROKEN: consent gate fires on 0.01 lot, "
            "0.01 lot EURUSD passes preflight, "
            "0.02 lot EURUSD refused by max_notional_per_trade, "
            "GBPUSD refused by symbol allowlist, "
            "close_position never blocked by caps",
            out,
        )
        self.assertEqual(out.count("[FAIL]"), 5)


class OutputPrivacy(unittest.TestCase):
    """The printed lines name policy fields, never the config's private values."""

    def test_the_config_line_names_only_the_policy_fields(self):
        cfg = happy_config()
        _, out = run_main(cfg, realistic_bridge(cfg))
        config_line = next(
            line for line in out.splitlines() if line.startswith("config: ")
        )
        self.assertIn("auto_approve_notional=0.01", config_line)
        self.assertIn("max_notional_per_trade=0.015", config_line)
        self.assertIn("max_orders_per_minute=2", config_line)
        self.assertIn("allowlist=['EURUSD']", config_line)
        # The whole config object is never printed.
        self.assertNotIn("FakeConfig(", out)

    def test_neither_a_passing_nor_a_failing_run_leaks_config_secrets(self):
        cfg = FakeConfig(policy=FakePolicy(auto_approve_notional=Decimal("100")))
        for code, out in (
            run_main(happy_config(), realistic_bridge(happy_config())),
            run_main(cfg, realistic_bridge(cfg)),
        ):
            self.assertIn(code, (0, 1))
            for secret in ("12345678", "hunter2", "sk-live-0000000000"):
                self.assertNotIn(secret, out)


class MainBlock(unittest.TestCase):
    def test_running_the_file_as_a_script_exits_with_main_s_code(self):
        # Covers the `if __name__ == "__main__": sys.exit(main())` line by
        # executing the real file under runpy with the fake bridge installed.
        cfg = happy_config()
        out = io.StringIO()
        with fake_bridge(load_config=lambda: cfg, check=realistic_bridge(cfg)):
            with contextlib.redirect_stdout(out):
                with self.assertRaises(SystemExit) as caught:
                    runpy.run_path(str(ROOT / "policy_check.py"), run_name="__main__")
        self.assertEqual(caught.exception.code, 0)
        self.assertIn("OK", out.getvalue())


if __name__ == "__main__":
    unittest.main()
