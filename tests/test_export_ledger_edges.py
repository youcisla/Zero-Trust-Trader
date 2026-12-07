"""Edge shapes for the immutable deal-history export; no terminal is used.

Complements tests/test_export_ledger.py: that file pins the core contract, this
one walks the deal shapes, the publish failure modes and every refusal branch of
main() with a mocked terminal.
"""

import contextlib
import csv
import io
import os
import runpy
import sys
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from _mt5stub import install

install()
import export_ledger as exporter


def deal(
    entry,
    *,
    kind=None,
    when=None,
    position_id=42,
    symbol="FIXTURE",
    volume=0.01,
    price=None,
    **kwargs,
):
    """One MT5-shaped deal; entry=0 is an opening deal, entry=1 a closing one."""
    return SimpleNamespace(
        symbol=symbol,
        position_id=position_id,
        entry=entry,
        type=entry if kind is None else kind,
        price=(100 + entry) if price is None else price,
        time=(1000 + entry * 3600) if when is None else when,
        volume=volume,
        commission=0,
        swap=0,
        fee=0,
        **kwargs,
    )


def terminal(**overrides):
    """A terminal fake whose every observation is valid unless overridden."""
    fields = {
        "initialize": lambda: True,
        "shutdown": lambda: None,
        "symbol_select": lambda *args: True,
        "symbol_info": lambda *args: SimpleNamespace(visible=True),
        "symbol_info_tick": lambda *args: SimpleNamespace(time=1000),
        "account_info": lambda: SimpleNamespace(login=12345, server="fixture-demo"),
        "terminal_info": lambda: SimpleNamespace(connected=True),
        "history_deals_get": lambda *args: [],
        "last_error": lambda: (0, "fixture"),
    }
    fields.update(overrides)
    return SimpleNamespace(**fields)


class TestClosedRowsEdges(unittest.TestCase):
    def test_zero_cost_shape_without_cost_attributes(self):
        opened = SimpleNamespace(
            symbol="FIXTURE",
            position_id=7,
            entry=0,
            type=0,
            price=1.1,
            time=1000,
            volume=0.01,
        )
        closed = SimpleNamespace(
            symbol="FIXTURE",
            position_id=7,
            entry=1,
            type=1,
            price=1.2,
            time=4600,
            volume=0.01,
        )
        rows = exporter.closed_rows([opened, closed], "FIXTURE", {}, 0)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["side"], "long")
        self.assertEqual(rows[0]["stop"], "")
        self.assertEqual(rows[0]["hold_hours"], "1.0000")

    def test_short_position_uses_the_sell_entry(self):
        rows = exporter.closed_rows(
            [deal(0, kind=1), deal(1, kind=0)], "FIXTURE", {}, 0
        )
        self.assertEqual(rows[0]["side"], "short")

    def test_other_symbols_are_ignored(self):
        rows = exporter.closed_rows(
            [deal(0, symbol="OTHER"), deal(1, symbol="OTHER"), deal(0), deal(1)],
            "FIXTURE",
            {},
            0,
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["symbol"], "FIXTURE")

    def test_out_of_order_deals_reconstruct_the_same_trade(self):
        ordered = exporter.closed_rows([deal(0), deal(1)], "FIXTURE", {}, 0)
        shuffled = exporter.closed_rows([deal(1), deal(0)], "FIXTURE", {}, 0)
        self.assertEqual(shuffled, ordered)
        self.assertEqual(shuffled[0]["hold_hours"], "1.0000")

    def test_interleaved_positions_are_grouped_by_position_id(self):
        rows = exporter.closed_rows(
            [
                deal(0, position_id=1, when=1000),
                deal(0, position_id=2, when=2000),
                deal(1, position_id=1, when=4600),
                deal(1, position_id=2, when=5600),
            ],
            "FIXTURE",
            {},
            0,
        )
        self.assertEqual(len(rows), 2)

    def test_rows_are_sorted_by_close_time(self):
        rows = exporter.closed_rows(
            [
                deal(0, position_id=2, when=5000),
                deal(1, position_id=2, when=9000),
                deal(0, position_id=1, when=1000),
                deal(1, position_id=1, when=4000),
            ],
            "FIXTURE",
            {},
            0,
        )
        closed = [row["closed"] for row in rows]
        self.assertEqual(closed, sorted(closed))
        self.assertEqual(closed[0], "1970-01-01 01:06:40")
        self.assertEqual(closed[1], "1970-01-01 02:30:00")

    def test_stop_map_hit_is_formatted_and_miss_is_blank(self):
        for stop, expected in [("99.50", "99.50"), (99.5, "99.5")]:
            with self.subTest(stop=stop):
                rows = exporter.closed_rows(
                    [deal(0), deal(1)], "FIXTURE", {"42": stop}, 0
                )
                self.assertEqual(rows[0]["stop"], expected)
        rows = exporter.closed_rows([deal(0), deal(1)], "FIXTURE", {"7": "99"}, 0)
        self.assertEqual(rows[0]["stop"], "")

    def test_non_numeric_stop_is_refused(self):
        with self.assertRaises(exporter.ExportError):
            exporter.closed_rows(
                [deal(0), deal(1)], "FIXTURE", {"42": "not-a-price"}, 0
            )

    def test_broker_offset_converts_the_exit_time_to_utc(self):
        exit_time, entry_time = 1_700_000_000, 1_700_000_000 - 3600
        cases = [
            (0, "2023-11-14 22:13:20"),
            (7200, "2023-11-14 20:13:20"),
            (-3600, "2023-11-14 23:13:20"),
        ]
        for offset, expected in cases:
            with self.subTest(offset=offset):
                rows = exporter.closed_rows(
                    [deal(0, when=entry_time), deal(1, when=exit_time)],
                    "FIXTURE",
                    {},
                    offset,
                )
                self.assertEqual(rows[0]["closed"], expected)
                self.assertEqual(rows[0]["hold_hours"], "1.0000")

    def test_inconsistent_entry_exit_directions_are_refused(self):
        for entry_kind, exit_kind in [(0, 0), (1, 1)]:
            with (
                self.subTest(entry_kind=entry_kind, exit_kind=exit_kind),
                self.assertRaises(exporter.ExportError),
            ):
                exporter.closed_rows(
                    [deal(0, kind=entry_kind), deal(1, kind=exit_kind)],
                    "FIXTURE",
                    {},
                    0,
                )

    def test_exit_before_entry_is_refused(self):
        with self.assertRaises(exporter.ExportError):
            exporter.closed_rows(
                [deal(0, when=5000), deal(1, when=4000)], "FIXTURE", {}, 0
            )

    def test_nonfinite_or_nonpositive_deal_time_is_refused(self):
        for bad in (float("nan"), float("inf"), 0, -1):
            with self.subTest(when=bad), self.assertRaises(exporter.ExportError):
                exporter.closed_rows([deal(0, when=bad), deal(1)], "FIXTURE", {}, 0)

    def test_open_position_is_skipped_while_closed_one_is_kept(self):
        rows = exporter.closed_rows(
            [deal(0, position_id=1), deal(0, position_id=2), deal(1, position_id=2)],
            "FIXTURE",
            {},
            0,
        )
        self.assertEqual(len(rows), 1)


class TestNumberContract(unittest.TestCase):
    def test_non_numeric_text_is_refused(self):
        for value in ("abc", None, object()):
            with self.subTest(value=value), self.assertRaises(exporter.ExportError):
                exporter._number(value, "price")

    def test_positive_requires_a_strictly_positive_number(self):
        for value in (0, -1):
            with self.subTest(value=value), self.assertRaises(exporter.ExportError):
                exporter._number(value, "price", positive=True)
        self.assertEqual(exporter._number(-1, "cost"), -1)

    def test_nonfinite_number_is_refused(self):
        for value in (float("nan"), float("inf"), float("-inf")):
            with self.subTest(value=value), self.assertRaises(exporter.ExportError):
                exporter._number(value, "price")


class TestWriteExportEdges(unittest.TestCase):
    def test_canonical_ledger_is_refused(self):
        with self.assertRaises(exporter.ExportError):
            exporter.write_export(exporter.HERE / "trades.csv", [])

    def test_failed_publish_leaves_no_temporary_file(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "snapshot.csv"
            output.write_text("existing history\n", encoding="utf-8")
            with self.assertRaises(FileExistsError):
                exporter.write_export(output, [])
            self.assertEqual(output.read_text(encoding="utf-8"), "existing history\n")
            self.assertEqual(list(Path(directory).iterdir()), [output])

    def test_parent_directories_are_created(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "a" / "b" / "snapshot.csv"
            exporter.write_export(output, [])
            with output.open(newline="", encoding="utf-8") as stream:
                self.assertEqual(stream.readline().strip(), ",".join(exporter.FIELDS))

    def test_row_writer_failure_cleans_up_and_writes_nothing(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "snapshot.csv"
            with self.assertRaises(ValueError):
                exporter.write_export(output, [{"unexpected": "column"}])
            self.assertFalse(output.exists())
            self.assertEqual(list(Path(directory).iterdir()), [])


class TestMainEdges(unittest.TestCase):
    def setUp(self):
        self._directory = tempfile.TemporaryDirectory()
        self.addCleanup(self._directory.cleanup)
        self.output = Path(self._directory.name) / "snapshot.csv"
        self.base_argv = ["--out", str(self.output), "--symbol", "FIXTURE"]

    def run_main(
        self,
        argv,
        *,
        fake=None,
        login="12345",
        stop_map=None,
        offset=0,
        stops_error=None,
    ):
        fake = terminal() if fake is None else fake
        out, err = io.StringIO(), io.StringIO()
        env = {} if login is None else {"MT5_EXPECTED_LOGIN": login}
        load = (
            mock.Mock(side_effect=stops_error)
            if stops_error is not None
            else mock.Mock(return_value={} if stop_map is None else stop_map)
        )
        with (
            mock.patch.object(exporter, "mt5", fake),
            mock.patch.object(exporter.stops, "load", load),
            mock.patch.object(exporter.md, "broker_offset", return_value=offset),
            mock.patch.dict(os.environ, env),
            contextlib.redirect_stdout(out),
            contextlib.redirect_stderr(err),
        ):
            if login is None:
                os.environ.pop("MT5_EXPECTED_LOGIN", None)
            code = exporter.main(argv)
        return code, out.getvalue(), err.getvalue()

    def test_bad_login_pin_is_refused_before_the_terminal(self):
        initialize = mock.Mock(return_value=True)
        for pin in (None, "", "abc", "0", "-5", "12.5"):
            with self.subTest(pin=pin):
                code, _, err = self.run_main(
                    self.base_argv, fake=terminal(initialize=initialize), login=pin
                )
                self.assertEqual(code, 2)
                self.assertIn("MT5_EXPECTED_LOGIN", err)
        initialize.assert_not_called()

    def test_initialize_failure_is_refused(self):
        code, _, err = self.run_main(
            self.base_argv, fake=terminal(initialize=lambda: False)
        )
        self.assertEqual(code, 2)
        self.assertIn("terminal initialization failed", err)

    def test_unavailable_account_or_terminal_is_refused(self):
        cases = {
            "no account": {"account_info": lambda: None},
            "no terminal": {"terminal_info": lambda: None},
            "disconnected": {"terminal_info": lambda: SimpleNamespace(connected=False)},
        }
        for label, overrides in cases.items():
            with self.subTest(label):
                code, _, err = self.run_main(self.base_argv, fake=terminal(**overrides))
                self.assertEqual(code, 2)
                self.assertIn("account/terminal observation unavailable", err)

    def test_wrong_login_or_live_server_is_refused(self):
        cases = [
            SimpleNamespace(login=99999, server="fixture-demo"),
            SimpleNamespace(login=12345, server="fixture-live"),
        ]
        for account in cases:
            with self.subTest(account=account):
                code, _, err = self.run_main(
                    self.base_argv, fake=terminal(account_info=lambda: account)
                )
                self.assertEqual(code, 2)
                self.assertIn("demo account identity does not match the pin", err)

    def test_missing_symbol_is_refused(self):
        code, _, err = self.run_main(
            self.base_argv, fake=terminal(symbol_info=lambda *args: None)
        )
        self.assertEqual(code, 2)
        self.assertIn("symbol unavailable", err)

    def test_symbol_selection_failure_warns_cleanup(self):
        calls = []

        def select(symbol, enable):
            calls.append((symbol, enable))
            return False

        fake = terminal(
            symbol_select=select,
            symbol_info=lambda *args: SimpleNamespace(visible=False),
        )
        code, _, err = self.run_main(self.base_argv, fake=fake)
        self.assertEqual(code, 2)
        self.assertIn("symbol selection failed", err)
        self.assertIn("warning: symbol selection cleanup failed", err)
        self.assertEqual(calls, [("FIXTURE", True), ("FIXTURE", False)])

    def test_tick_calibration_failure_is_refused(self):
        for tick in (None, SimpleNamespace(time=0)):
            with self.subTest(tick=tick):
                fake = terminal(symbol_info_tick=mock.Mock(return_value=tick))
                code, _, err = self.run_main(self.base_argv, fake=fake)
                self.assertEqual(code, 2)
                self.assertIn("timestamp calibration unavailable", err)

    def test_no_deals_writes_nothing(self):
        code, out, err = self.run_main(self.base_argv)
        self.assertEqual(code, 1)
        self.assertIn("no fully closed representable trades", out)
        self.assertNotIn("export refused", err)
        self.assertFalse(self.output.exists())

    def test_only_open_positions_write_nothing(self):
        code, out, _ = self.run_main(
            self.base_argv, fake=terminal(history_deals_get=lambda *args: [deal(0)])
        )
        self.assertEqual(code, 1)
        self.assertIn("no fully closed representable trades", out)
        self.assertFalse(self.output.exists())

    def test_unrepresentable_history_is_refused_without_output(self):
        fake = terminal(history_deals_get=lambda *args: [deal(0, volume=0.02), deal(1)])
        code, _, err = self.run_main(self.base_argv, fake=fake)
        self.assertEqual(code, 2)
        self.assertIn("export refused", err)
        self.assertFalse(self.output.exists())

    def test_existing_snapshot_is_refused_before_the_terminal(self):
        self.output.write_text("keep\n", encoding="utf-8")
        initialize = mock.Mock(return_value=True)
        code, _, err = self.run_main(
            self.base_argv, fake=terminal(initialize=initialize)
        )
        self.assertEqual(code, 2)
        self.assertIn("choose a new snapshot", err)
        self.assertEqual(self.output.read_text(encoding="utf-8"), "keep\n")
        initialize.assert_not_called()

    def test_canonical_ledger_target_is_refused(self):
        canonical = Path(self._directory.name) / "trades.csv"
        initialize = mock.Mock(return_value=True)
        with mock.patch.object(exporter, "HERE", Path(self._directory.name)):
            code, _, err = self.run_main(
                ["--out", str(canonical)], fake=terminal(initialize=initialize)
            )
        self.assertEqual(code, 2)
        self.assertIn("choose a new snapshot", err)
        initialize.assert_not_called()

    def test_successful_export_writes_a_snapshot(self):
        shutdown = mock.Mock()
        deals = [deal(0, when=1_700_000_000 - 3600), deal(1, when=1_700_000_000)]
        fake = terminal(shutdown=shutdown, history_deals_get=lambda *args: deals)
        code, out, err = self.run_main(
            self.base_argv, fake=fake, stop_map={"42": "99"}, offset=7200
        )
        self.assertEqual(code, 0)
        self.assertIn("wrote 1 trade(s)", out)
        self.assertNotIn("missing initial stops", err)
        shutdown.assert_called_once_with()
        with self.output.open(newline="", encoding="utf-8") as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["symbol"], "FIXTURE")
        self.assertEqual(rows[0]["stop"], "99")
        self.assertEqual(rows[0]["closed"], "2023-11-14 20:13:20")

    def test_success_without_stops_warns_but_still_writes(self):
        fake = terminal(history_deals_get=lambda *args: [deal(0), deal(1)])
        code, out, err = self.run_main(self.base_argv, fake=fake)
        self.assertEqual(code, 0)
        self.assertIn("wrote 1 trade(s)", out)
        self.assertIn("missing initial stops", err)
        self.assertTrue(self.output.exists())

    def test_hidden_symbol_is_deselected_after_the_export(self):
        select = mock.Mock(return_value=True)
        fake = terminal(
            symbol_select=select,
            symbol_info=lambda *args: SimpleNamespace(visible=False),
            history_deals_get=lambda *args: [deal(0), deal(1)],
        )
        code, _, _ = self.run_main(self.base_argv, fake=fake)
        self.assertEqual(code, 0)
        self.assertEqual(
            select.call_args_list,
            [mock.call("FIXTURE", True), mock.call("FIXTURE", False)],
        )

    def test_shutdown_runs_when_history_reconstruction_fails(self):
        shutdown = mock.Mock()
        fake = terminal(
            shutdown=shutdown, history_deals_get=lambda *args: [deal(0), deal(1)]
        )
        code, _, err = self.run_main(
            self.base_argv, fake=fake, stops_error=ValueError("bad stop map")
        )
        self.assertEqual(code, 2)
        self.assertIn("bad stop map", err)
        shutdown.assert_called_once_with()

    def test_oserror_while_publishing_is_refused(self):
        fake = terminal(history_deals_get=lambda *args: [deal(0), deal(1)])
        with mock.patch.object(
            exporter, "write_export", side_effect=OSError("disk full")
        ):
            code, _, err = self.run_main(self.base_argv, fake=fake)
        self.assertEqual(code, 2)
        self.assertIn("disk full", err)

    def test_days_outside_bounds_is_a_usage_error(self):
        for days in (0, -1, 3651):
            with (
                self.subTest(days=days),
                contextlib.redirect_stderr(io.StringIO()) as err,
                self.assertRaises(SystemExit) as raised,
            ):
                exporter.main(["--days", str(days), "--out", str(self.output)])
            self.assertEqual(raised.exception.code, 2)
            self.assertIn("--days must be between 1 and 3650", err.getvalue())
            self.assertFalse(self.output.exists())

    def test_days_bounds_are_accepted_and_shape_the_history_window(self):
        history = mock.Mock(return_value=[])
        fake = terminal(history_deals_get=history)
        cases = [([], 30), (["--days", "1"], 1), (["--days", "3650"], 3650)]
        for extra, days in cases:
            with self.subTest(days=days):
                history.reset_mock()
                code, _, _ = self.run_main(
                    ["--out", str(self.output), *extra], fake=fake
                )
                self.assertEqual(code, 1)
                start, end = history.call_args.args
                self.assertEqual(end - start, timedelta(days=days + 1))

    def test_module_entry_point_exits_with_main_status(self):
        with (
            mock.patch.dict(os.environ, {"MT5_EXPECTED_LOGIN": "0"}),
            mock.patch.object(sys, "argv", ["export_ledger.py"]),
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            with self.assertRaises(SystemExit) as raised:
                runpy.run_module("export_ledger", run_name="__main__")
        self.assertEqual(raised.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
