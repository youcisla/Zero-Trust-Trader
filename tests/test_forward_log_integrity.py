"""Integrity hardening of the forward-test logger: artifacts, time, events.

Pins what the review of b6f3d74 still let through:

A. the CLI refuses an artifact that cannot say what it ran, and one whose
   ``spec_hash`` does not identify its own spec;
B. a row is dated by the scan's ``generated_utc``, never by the time it was
   read;
C. the event stream is internally consistent: one open per signal, a close
   only after its open, no open after that close, a finite R on every close,
   and one spec hash per log;
D. run_forward.cmd defers on both lock-busy codes and propagates the rest.

Every test passes ``--log`` to a temporary file; the real signal log is never
touched. ``record`` is offline and ``settle`` is driven through mocks, as in
the other forward-log suites.
"""

from __future__ import annotations

import contextlib
import io
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import forward_log as fl  # noqa: E402
import strategy_spec  # noqa: E402

SPEC = fl.load_spec()
NOW = "2026-12-07T01:00:00Z"
BAR_T = 1_000_000
HASH = "a" * 32


def candidate(symbol: str = "EURUSD", family: str = "donchian",
              side: str = "long", bar_t: int = BAR_T) -> dict:
    mid, risk = 100.0, 1.5
    entry = mid + 0.01 if side == "long" else mid
    return {
        "symbol": symbol, "strategy": family, "timeframe": "M15",
        "current": {"side": side, "reference_ask": mid + 0.01, "reference_bid": mid,
                    "proposed_entry": entry,
                    "proposed_stop": entry - risk if side == "long" else entry + risk,
                    "risk": risk, "atr14": 1.0},
        "significance": {"z": 2.0, "t_stat_R": 2.1, "z_crit_bonferroni": 5.1,
                         "n_tests": 221546},
        "permutation": {"p_value": 0.031},
        "data": {"last_t": bar_t},
    }


def scan_spec(**overrides) -> dict:
    """A build_spec() document that is exactly the frozen configuration."""
    scan, exit_spec, cost = SPEC["scan"], SPEC["exit"], SPEC["cost_model"]
    doc = {
        "tf": scan["timeframe"],
        "horizon": exit_spec["horizon_bars"],
        "session_close": exit_spec["session_close_utc"],
        "donchian": scan["donchian"]["n"],
        "ema_fast": scan["donchian"]["ema_fast"],
        "ema_slow": scan["donchian"]["ema_slow"],
        "atr_k": scan["atr"]["stop_k"],
        "rr": scan["rr"],
        "corr_max": scan["corr_max"],
        "gate": "t",
        "exit_policy": exit_spec["policy"],
        "cost_model_version": cost["version"],
        "commission_r": cost["commission_r"],
        "swap_r_per_day": cost["swap_r_per_day"],
        "spread_scale": 1.0,
        "slippage_px": 0.0,
        "strategies": list(scan["families"]),
    }
    doc.update(overrides)
    return doc


def payload(*results, scan_id: str = "scan1", **extra) -> dict:
    return {"scan_id": scan_id, "gate": "t", "permutations": 1000, "seed": 19,
            "results": list(results), **extra}


def production_payload(**extra) -> dict:
    """An artifact shaped like tier3's: a spec, its own hash, and a write time."""
    doc = payload(candidate(), spec=scan_spec(),
                  spec_hash=strategy_spec.spec_hash(scan_spec()),
                  generated_utc="2026-12-07 10:01:44")
    doc.update(extra)
    return doc


def write_artifact(directory: str, doc: dict) -> pathlib.Path:
    path = pathlib.Path(directory) / "tier3_results.json"
    path.write_text(json.dumps(doc), encoding="utf-8")
    return path


def run_record(log: pathlib.Path, results: pathlib.Path) -> tuple[int, str]:
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        rc = fl.main(["record", "--log", str(log), "--results", str(results)])
    return rc, out.getvalue()


class ProductionSpec(unittest.TestCase):
    """A production artifact must say what it ran, and its hash must agree."""

    def test_the_cli_refuses_a_claimed_identity_without_a_spec(self):
        with tempfile.TemporaryDirectory() as d:
            results = write_artifact(d, payload(candidate(), spec_hash="0" * 32,
                                                generated_utc="2026-12-07 10:01:44"))
            rc, out = run_record(pathlib.Path(d) / "log.jsonl", results)
        self.assertEqual(rc, 1)
        self.assertIn("refused:", out)
        self.assertIn("spec is missing", out)

    def test_the_pure_rule_still_tolerates_a_unit_fixture_without_a_spec(self):
        # A bare fixture payload (no spec and no spec_hash) still exercises
        # record() directly; the CLI's require_spec is an explicit extra rule.
        rows = fl.record(payload(candidate()), SPEC, [], NOW)
        self.assertEqual(len(rows), 1)

    def test_require_spec_refuses_even_a_payload_with_no_spec_keys(self):
        with self.assertRaises(fl.Refused) as caught:
            fl.record(payload(candidate()), SPEC, [], NOW, require_spec=True)
        self.assertIn("spec is missing", str(caught.exception))

    def test_the_cli_refuses_a_spec_hash_that_does_not_identify_its_spec(self):
        with tempfile.TemporaryDirectory() as d:
            results = write_artifact(
                d, payload(candidate(), spec=scan_spec(), spec_hash="0" * 32,
                           generated_utc="2026-12-07 10:01:44"))
            rc, out = run_record(pathlib.Path(d) / "log.jsonl", results)
        self.assertEqual(rc, 1)
        self.assertIn("spec_hash", out)

    def test_the_pure_rule_refuses_the_same_mismatch(self):
        with self.assertRaises(fl.Refused) as caught:
            fl.record(payload(candidate(), spec=scan_spec(), spec_hash="0" * 32),
                      SPEC, [], NOW)
        self.assertIn("does not identify its spec", str(caught.exception))

    def test_the_cli_accepts_a_spec_hash_that_identifies_its_spec(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "log.jsonl"
            results = write_artifact(d, production_payload())
            rc, out = run_record(log, results)
            rows = fl.read_rows(log)
        self.assertEqual(rc, 0, out)
        self.assertEqual(len(rows), 1)


class SignalTime(unittest.TestCase):
    """The row is dated by the scan, not by the moment it was read."""

    def test_the_cli_refuses_an_artifact_without_generated_utc(self):
        doc = production_payload()
        del doc["generated_utc"]
        with tempfile.TemporaryDirectory() as d:
            results = write_artifact(d, doc)
            rc, out = run_record(pathlib.Path(d) / "log.jsonl", results)
        self.assertEqual(rc, 1)
        self.assertIn("generated_utc", out)

    def test_the_cli_refuses_a_malformed_generated_utc(self):
        with tempfile.TemporaryDirectory() as d:
            results = write_artifact(d, production_payload(generated_utc="not a time"))
            rc, out = run_record(pathlib.Path(d) / "log.jsonl", results)
        self.assertEqual(rc, 1)
        self.assertIn("generated_utc", out)

    def test_the_cli_dates_the_row_by_the_artifact_time(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "log.jsonl"
            results = write_artifact(d, production_payload())
            rc, _ = run_record(log, results)
            rows = fl.read_rows(log)
        self.assertEqual(rc, 0)
        self.assertEqual(rows[0]["signal_utc"], "2026-12-07T10:01:44Z")

    def test_a_fixture_without_a_claimed_identity_keeps_the_fallback(self):
        # A payload that carries no spec_hash is a unit fixture, not a scan
        # artifact: the helper's `now` fallback still applies. A production
        # artifact always carries the hash (tier3 writes it beside the spec).
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "log.jsonl"
            results = write_artifact(d, payload(candidate(), spec=scan_spec()))
            rc, _ = run_record(log, results)
        self.assertEqual(rc, 0)

    def test_the_helper_falls_back_to_now_only_when_not_required(self):
        self.assertEqual(fl._stamp({}, "NOW"), "NOW")
        self.assertEqual(fl._stamp({"generated_utc": "garbled"}, "NOW"), "NOW")
        for bad in ({}, {"generated_utc": "garbled"}):
            with self.subTest(bad=bad), self.assertRaises(fl.Refused):
                fl._stamp(bad, "NOW", required=True)


def event(kind: str, sid: str, hash_: str = HASH, **extra) -> dict:
    row = {"event": kind, "signal_id": sid, "spec_hash": hash_}
    if kind == "open":
        row["symbol"] = "EURUSD"
    row.update(extra)
    return row


def write_log(directory: str, rows: list[dict]) -> pathlib.Path:
    log = pathlib.Path(directory) / "signals.jsonl"
    log.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    return log


class EventStream(unittest.TestCase):
    """One open per signal, a close after it, a finite R, one spec hash."""

    def test_a_consistent_stream_is_the_positive_control(self):
        rows = [event("open", "a"), event("close", "a", R=1.0),
                event("open", "b"), event("close", "b", R=-0.5)]
        fl.validate_events(rows)
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(fl.read_rows(write_log(d, rows)), rows)

    def test_two_open_events_for_one_signal_are_refused(self):
        with self.assertRaises(fl.Refused) as caught:
            fl.validate_events([event("open", "a"), event("open", "a")])
        self.assertIn("second open", str(caught.exception))

    def test_a_close_with_no_open_is_refused(self):
        with self.assertRaises(fl.Refused) as caught:
            fl.validate_events([event("close", "a", R=1.0)])
        self.assertIn("has no open", str(caught.exception))

    def test_an_open_after_that_signal_s_close_is_refused(self):
        with self.assertRaises(fl.Refused) as caught:
            fl.validate_events([event("open", "a"), event("close", "a", R=1.0),
                                event("open", "a")])
        self.assertIn("after its close", str(caught.exception))

    def test_a_close_whose_R_is_not_a_finite_number_is_refused(self):
        for bad in (float("nan"), float("inf"), float("-inf"), None, "n/a", True):
            with self.subTest(bad=bad):
                with self.assertRaises(fl.Refused) as caught:
                    fl.validate_events([event("open", "a"),
                                        event("close", "a", R=bad)])
                self.assertIn("finite", str(caught.exception))

    def test_rows_from_two_spec_hashes_are_refused(self):
        with self.assertRaises(fl.Refused) as caught:
            fl.validate_events([event("open", "a", hash_="a" * 32),
                                event("open", "b", hash_="b" * 32)])
        self.assertIn("mixes spec hashes", str(caught.exception))

    def test_read_rows_is_the_enforcement_point(self):
        with tempfile.TemporaryDirectory() as d:
            log = write_log(d, [event("close", "a", R=1.0)])
            with self.assertRaises(fl.Refused):
                fl.read_rows(log)


class LockBusy(unittest.TestCase):
    """Each busy lock names itself; the launcher defers on both codes."""

    def test_the_busy_message_names_which_lock(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            out = io.StringIO()
            with mock.patch("process_lock.acquire", return_value=False), \
                 contextlib.redirect_stdout(out):
                rc = fl.main(["settle", "--log", str(log)])
            self.assertEqual(rc, 3)          # the terminal keeps code 3
            self.assertIn("funnel.lock", out.getvalue())

            out = io.StringIO()
            with mock.patch("process_lock.acquire", side_effect=[True, False]), \
                 mock.patch("process_lock.release"), \
                 contextlib.redirect_stdout(out):
                fl.main(["settle", "--log", str(log)])
            self.assertIn("signals.jsonl.lock", out.getvalue())

    def test_the_launcher_defers_on_both_lock_codes(self):
        text = (ROOT / "run_forward.cmd").read_text(encoding="utf-8")
        self.assertIn('if "%SETTLE_RC%"=="3" set "SETTLE_RC=0"', text)
        self.assertIn('if "%SETTLE_RC%"=="4" set "SETTLE_RC=0"', text)
        self.assertIn('if not "%SETTLE_RC%"=="0" exit /b %SETTLE_RC%', text)


if __name__ == "__main__":
    unittest.main()
