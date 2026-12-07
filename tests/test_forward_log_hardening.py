"""Hardening of the forward-test logger: spec, transactions, freshness.

The three validity gaps pinned here:

1. the artifact's own spec must match every verdict-bearing field of the
   frozen pre-registration - one changed parameter is one refusal, by name;
2. writers of one log are serialised (read-validate-append under one lock),
   the append is durable, and a torn final line is refused, never skipped;
3. a stale artifact is refused instead of retried, and the launcher settles
   before it records and propagates a real failure.

Every test passes ``--log`` to a temporary file; the real signal log is never
touched. No terminal is needed: ``record`` is offline and ``settle`` is driven
through mocks, as in the other forward-log suites.
"""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from _mt5stub import install  # noqa: E402

install()

import _forward_fixtures  # noqa: E402
import forward_log as fl  # noqa: E402
import process_lock  # noqa: E402

SPEC = fl.load_spec()
NOW = "2026-12-07T01:00:00Z"
BAR_T = 1_000_000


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


def payload(*results, scan_id: str = "scan1", spec: dict | None = None) -> dict:
    return {"scan_id": scan_id, "gate": "t", "permutations": 1000, "seed": 19,
            "results": list(results), "spec": scan_spec() if spec is None else spec}


def write_artifact(directory: str, scan_id: str, symbols: list[str]) -> pathlib.Path:
    path = pathlib.Path(directory) / f"{scan_id}.json"
    doc = payload(*[candidate(s) for s in symbols], scan_id=scan_id,
                  spec=_forward_fixtures.scan_spec())
    doc["generated_utc"] = "2026-12-07 10:01:44"
    path.write_text(json.dumps(doc), encoding="utf-8")
    return path


class FullSpecValidation(unittest.TestCase):
    """The artifact's spec is compared field by field with the frozen one."""

    def test_the_frozen_scan_spec_is_the_positive_control(self):
        rows = fl.record(payload(candidate()), SPEC, [], NOW)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["spec_hash"], SPEC["spec_hash"])

    def test_a_changed_parameter_is_refused_by_name(self):
        changed = {
            "tf": "H1", "horizon": 31, "session_close": "16:00",
            "donchian": 21, "ema_fast": 51, "ema_slow": 201, "atr_k": 1.6,
            "rr": 2.0, "corr_max": 0.8, "gate": "z",
            "exit_policy": "fixed-target-v1", "cost_model_version": "cm-v0",
            "commission_r": 0.05, "swap_r_per_day": 0.05,
            "spread_scale": 2.0, "slippage_px": 0.5,
        }
        for field, bad in changed.items():
            with self.subTest(field=field):
                with self.assertRaises(fl.Refused) as caught:
                    fl.record(payload(candidate(), spec=scan_spec(**{field: bad})),
                              SPEC, [], NOW)
                self.assertIn(field, str(caught.exception))

    def test_a_missing_parameter_is_refused_by_name(self):
        for field in scan_spec():
            with self.subTest(field=field):
                doc = scan_spec()
                del doc[field]
                with self.assertRaises(fl.Refused) as caught:
                    fl.record(payload(candidate(), spec=doc), SPEC, [], NOW)
                self.assertIn(field, str(caught.exception))

    def test_strategies_must_be_a_non_empty_subset_of_the_frozen_families(self):
        for bad in ([], ["macd"], "donchian", ["donchian", "macd"]):
            with self.subTest(bad=bad):
                with self.assertRaises(fl.Refused):
                    fl.record(payload(candidate(), spec=scan_spec(strategies=bad)),
                              SPEC, [], NOW)

    def test_a_spec_that_is_not_an_object_is_refused(self):
        for bad in ("M15", 3, []):
            with self.subTest(bad=bad):
                with self.assertRaises(fl.Refused) as caught:
                    fl.record(payload(candidate(), spec=bad), SPEC, [], NOW)
                self.assertIn("spec", str(caught.exception))

    def test_a_missing_or_null_spec_beside_a_claimed_identity_is_refused(self):
        doc = payload(candidate())
        del doc["spec"]
        doc["spec_hash"] = "0" * 32
        with self.assertRaises(fl.Refused) as caught:
            fl.record(doc, SPEC, [], NOW)
        self.assertIn("spec", str(caught.exception))
        null = payload(candidate())
        null["spec"] = None
        with self.assertRaises(fl.Refused):
            fl.record(null, SPEC, [], NOW)


class StaleArtifact(unittest.TestCase):
    """An old artifact retried after a newer scan must not be appended."""

    def _rows(self, stamp: str) -> list[dict]:
        return fl.record(payload(candidate("EURUSD")), SPEC, [], stamp)

    def test_an_artifact_older_than_the_newest_logged_signal_is_refused(self):
        rows = self._rows("2026-12-07T02:00:00Z")
        with self.assertRaises(fl.Refused) as caught:
            fl.record(payload(candidate("XAUUSD")), SPEC, rows, "2026-12-07T01:59:59Z")
        self.assertIn("stale", str(caught.exception))

    def test_a_signal_at_the_same_time_is_not_stale(self):
        rows = self._rows("2026-12-07T02:00:00Z")
        again = fl.record(payload(candidate("XAUUSD")), SPEC, rows,
                          "2026-12-07T02:00:00Z")
        self.assertEqual(len(again), 1)

    def test_a_row_without_a_signal_time_does_not_make_an_artifact_stale(self):
        rows = [{"event": "open", "signal_id": "a", "symbol": "EURUSD"}]
        self.assertEqual(
            len(fl.record(payload(candidate("XAUUSD")), SPEC, rows,
                          "2026-12-07T01:00:00Z")), 1)


class LogTransactions(unittest.TestCase):
    """One writer at a time, durable appends, and a torn line is never skipped."""

    def test_a_partial_final_line_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            log.write_text('{"event": "open", "signal_id": "a", "symbol": "EURUSD"}\n'
                           '{"event": "open", "signal_id": "b"', encoding="utf-8")
            with self.assertRaises(fl.Refused) as caught:
                fl.read_rows(log)
        self.assertIn("line 2 is not JSON", str(caught.exception))

    def test_append_rows_flushes_and_fsyncs_before_returning(self):
        with tempfile.TemporaryDirectory() as d, mock.patch("os.fsync") as fsync:
            log = pathlib.Path(d) / "signals.jsonl"
            fl.append_rows([{"event": "open", "signal_id": "a", "symbol": "S"}], log)
        fsync.assert_called_once()

    def test_record_refuses_while_another_writer_holds_the_log_lock(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            results = write_artifact(d, "scan1", ["EURUSD"])
            lock = fl._log_lock_path(log)
            self.assertTrue(process_lock.acquire(lock, 60))
            try:
                self.assertEqual(
                    fl.main(["record", "--log", str(log), "--results", str(results)]), 4)
                self.assertFalse(log.exists())
            finally:
                process_lock.release(lock)
            self.assertEqual(
                fl.main(["record", "--log", str(log), "--results", str(results)]), 0)
            self.assertEqual(len(fl.read_rows(log)), 1)
            # The lock is released in finally, so it can be taken again.
            self.assertTrue(process_lock.acquire(lock, 60))
            process_lock.release(lock)

    def test_settle_refuses_while_another_writer_holds_the_log_lock(self):
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            lock = fl._log_lock_path(log)
            self.assertTrue(process_lock.acquire(lock, 60))
            real = process_lock.acquire

            def acquire(path, age):
                return True if path.name == "funnel.lock" else real(path, age)

            try:
                with mock.patch("process_lock.acquire", side_effect=acquire), \
                     mock.patch("process_lock.release"), \
                     mock.patch("marketdata.connect") as connect:
                    self.assertEqual(fl.main(["settle", "--log", str(log)]), 4)
                    connect.assert_not_called()
            finally:
                process_lock.release(lock)

    def test_two_processes_writing_one_log_never_interleave_a_row(self):
        # 40 rows per batch is more than one stdio buffer, so without the log
        # lock a flush can land in the middle of another writer's line. Each
        # child retries until it has written, so both really do contend.
        child = """
import sys, time
sys.path.insert(0, sys.argv[3])
import forward_log as fl
log, results = sys.argv[1], sys.argv[2]
for _ in range(120):
    if fl.main(["record", "--log", log, "--results", results]) == 0:
        sys.exit(0)
    time.sleep(0.05)
sys.exit(1)
"""
        with tempfile.TemporaryDirectory() as d:
            log = pathlib.Path(d) / "signals.jsonl"
            artifacts = [write_artifact(d, "p1", [f"AAA{i}" for i in range(40)]),
                         write_artifact(d, "p2", [f"BBB{i}" for i in range(40)])]
            procs = [subprocess.Popen(
                [sys.executable, "-c", child, str(log), str(art), str(ROOT)],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                for art in artifacts]
            outs = [p.communicate(timeout=180) for p in procs]
            codes = [p.returncode for p in procs]
            rows = fl.read_rows(log)  # a torn line would raise here
        self.assertEqual(codes, [0, 0], outs)
        ids = [r["signal_id"] for r in rows]
        self.assertEqual(len(ids), 80)
        self.assertEqual(len(set(ids)), 80)  # no row written twice
        self.assertEqual({r["scan_id"] for r in rows}, {"p1", "p2"})


class Launcher(unittest.TestCase):
    """run_forward.cmd settles first and does not hide a real failure."""

    def test_settle_precedes_record_and_failures_propagate(self):
        text = (ROOT / "run_forward.cmd").read_text(encoding="utf-8")
        self.assertLess(text.index("forward_log.py settle"),
                        text.index("forward_log.py record"))
        self.assertIn('set "SETTLE_RC=%ERRORLEVEL%"', text)
        self.assertIn('if "%SETTLE_RC%"=="3" set "SETTLE_RC=0"', text)
        self.assertIn('if not "%SETTLE_RC%"=="0" exit /b %SETTLE_RC%', text)
        self.assertNotIn("exit /b 0", text.split("forward_log.py record")[1])


if __name__ == "__main__":
    unittest.main()
