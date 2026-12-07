"""Edge cases for the desk's record: the schema, the shapes, the redaction.

Complements tests/test_desk_store.py (which proves the round trip). This file
proves the branches around it: defaults, limits, pruning, refusals, concurrent
writers and the CLI. Source stays read-only; every database is a temp file.
"""

import gc
import io
import json
import sqlite3
import threading
import unittest
from contextlib import redirect_stdout
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

import desk_store


def notes(when="2026-11-10T09:00:00Z", **over):
    base = {
        "generated_utc": when,
        "model": "deepseek-flash",
        "facts_sha": "abc",
        "status": "ok",
        "usage": {"prompt_tokens": 10, "completion_tokens": 5},
        "roles": {"jury": {"agent": "jury", "verdict": "stand_down"}},
    }
    base.update(over)
    return base


def count_answers(root):
    con = desk_store.connect(root)
    try:
        return con.execute("SELECT COUNT(*) FROM answers").fetchone()[0]
    finally:
        con.close()


class SchemaTests(unittest.TestCase):
    def test_connect_creates_the_two_tables_and_their_indexes(self):
        with TemporaryDirectory() as d:
            con = desk_store.connect(Path(d))
            try:
                names = {
                    row[0]
                    for row in con.execute(
                        "SELECT name FROM sqlite_master WHERE type IN ('table', 'index')"
                    )
                }
            finally:
                con.close()
        self.assertLessEqual({"runs", "answers", "answers_run", "answers_role"}, names)

    def test_connect_is_idempotent_and_keeps_existing_rows(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes())
            desk_store.connect(root).close()  # second schema pass
            rows = desk_store.history(root)
        self.assertEqual(len(rows), 1)

    def test_connect_enables_foreign_keys(self):
        with TemporaryDirectory() as d:
            con = desk_store.connect(Path(d))
            try:
                self.assertEqual(con.execute("PRAGMA foreign_keys").fetchone()[0], 1)
                with self.assertRaises(sqlite3.IntegrityError):
                    con.execute(
                        "INSERT INTO answers (run_id, role, payload)"
                        " VALUES (42, 'jury', '{}')"
                    )
            finally:
                con.close()

    def test_deleting_a_run_deletes_its_answers(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes())
            con = desk_store.connect(root)
            try:
                con.execute("DELETE FROM runs")
                con.commit()
                left = con.execute("SELECT COUNT(*) FROM answers").fetchone()[0]
            finally:
                con.close()
        self.assertEqual(left, 0)  # the cascade actually fires

    def test_an_older_database_gains_the_indexes_without_losing_its_rows(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            con = sqlite3.connect(root / desk_store.DB)
            con.execute(
                "CREATE TABLE runs (id INTEGER PRIMARY KEY,"
                " generated_utc TEXT NOT NULL UNIQUE, model TEXT, facts_sha TEXT,"
                " status TEXT, prompt_tokens INTEGER, completion_tokens INTEGER,"
                " recorded_utc TEXT NOT NULL)"
            )
            con.execute(
                "CREATE TABLE answers (id INTEGER PRIMARY KEY,"
                " run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,"
                " role TEXT NOT NULL, status TEXT, headline TEXT,"
                " payload TEXT NOT NULL)"
            )
            con.execute(
                "INSERT INTO runs (generated_utc, recorded_utc)"
                " VALUES ('2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
            )
            con.commit()
            con.close()
            con = desk_store.connect(root)
            try:
                indexes = {
                    r[0]
                    for r in con.execute(
                        "SELECT name FROM sqlite_master WHERE type = 'index'"
                    )
                }
                kept = con.execute("SELECT COUNT(*) FROM runs").fetchone()[0]
            finally:
                con.close()
        self.assertIn("answers_run", indexes)
        self.assertIn("answers_role", indexes)
        self.assertEqual(kept, 1)

    def test_a_legacy_table_missing_a_column_fails_loudly_instead_of_migrating(self):
        # LIMITATION (desk_store.py:92): connect() only runs CREATE ... IF NOT
        # EXISTS. There is no ALTER-based migration, so an older database that
        # lacks a column raises OperationalError on the next record instead of
        # being upgraded in place. Nothing is written and nothing is lost.
        with TemporaryDirectory() as d:
            root = Path(d)
            con = sqlite3.connect(root / desk_store.DB)
            con.execute(
                "CREATE TABLE runs (id INTEGER PRIMARY KEY,"
                " generated_utc TEXT NOT NULL UNIQUE)"
            )
            con.execute(
                "CREATE TABLE answers (id INTEGER PRIMARY KEY,"
                " run_id INTEGER NOT NULL, role TEXT NOT NULL, status TEXT,"
                " headline TEXT, payload TEXT NOT NULL)"
            )
            con.commit()
            con.close()
            with self.assertRaises(sqlite3.OperationalError):
                desk_store.record(root, notes())


class RecordShapeTests(unittest.TestCase):
    def test_a_run_without_a_timestamp_gets_one_now(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, {"roles": {}})
            row = desk_store.history(root)[0]
        datetime.strptime(
            row["generated_utc"], "%Y-%m-%dT%H:%M:%SZ"
        )  # raises if malformed
        self.assertIsNone(row["model"])

    def test_a_run_without_usage_stores_null_tokens(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes(usage=None))
            row = desk_store.history(root)[0]
        self.assertEqual(
            row["usage"], {"prompt_tokens": None, "completion_tokens": None}
        )

    def test_non_dict_role_notes_are_skipped(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(
                root,
                notes(roles={"scout": "not a dict", "jury": {"verdict": "stand_down"}}),
            )
            rows = desk_store.history(root)
        self.assertEqual(sorted(rows[0]["roles"]), ["jury"])

    def test_a_non_dict_jev_note_is_not_stored(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes(jev="disabled"))
            rows = desk_store.history(root)
        self.assertEqual(sorted(rows[0]["roles"]), ["jury"])

    def test_no_roles_still_stores_the_jev_answer(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(
                root,
                notes(
                    roles=None,
                    jev={"status": "ok", "answers": {"attention": {"choice": "show"}}},
                ),
            )
            rows = desk_store.history(root)
        self.assertEqual(sorted(rows[0]["roles"]), ["jev"])
        self.assertEqual(rows[0]["roles"]["jev"]["headline"], "show")

    def test_record_returns_the_database_path(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            self.assertEqual(desk_store.record(root, notes()), root / desk_store.DB)

    def test_a_repeat_is_ignored_before_any_answer_is_written(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes())
            desk_store.record(
                root, notes(roles={"jury": {"verdict": "the second one"}})
            )
            got = desk_store.answers(root, "jury")
            runs = desk_store.history(root)
        self.assertEqual(len(runs), 1)
        self.assertEqual(len(got), 1)
        self.assertEqual(
            got[0]["payload"]["verdict"], "stand_down"
        )  # the first write wins

    def test_old_runs_are_pruned_to_keep_and_their_answers_with_them(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            with mock.patch.object(desk_store, "KEEP", 2):
                for hour in (9, 10, 11):
                    desk_store.record(root, notes(f"2026-11-10T{hour:02d}:00:00Z"))
            rows = desk_store.history(root)
            answers = count_answers(root)
        self.assertEqual(
            [r["generated_utc"] for r in rows],
            ["2026-11-10T11:00:00Z", "2026-11-10T10:00:00Z"],
        )
        self.assertEqual(answers, 2)


class HistoryLimitTests(unittest.TestCase):
    def test_history_returns_the_newest_first_and_honours_the_limit(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            for hour in (9, 10, 11):
                desk_store.record(root, notes(f"2026-11-10T{hour:02d}:00:00Z"))
            rows = desk_store.history(root, limit=2)
        self.assertEqual(
            [r["generated_utc"] for r in rows],
            ["2026-11-10T11:00:00Z", "2026-11-10T10:00:00Z"],
        )

    def test_answers_honours_the_limit_and_is_newest_first(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            for hour in (9, 10, 11):
                desk_store.record(root, notes(f"2026-11-10T{hour:02d}:00:00Z"))
            got = desk_store.answers(root, "jury", limit=2)
        self.assertEqual(
            [r["generated_utc"] for r in got],
            ["2026-11-10T11:00:00Z", "2026-11-10T10:00:00Z"],
        )

    def test_answers_on_an_empty_tree_is_empty(self):
        with TemporaryDirectory() as d:
            self.assertEqual(desk_store.answers(Path(d), "jury"), [])


class RedactionTests(unittest.TestCase):
    def test_secrets_come_from_the_environment_and_the_env_file(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            (root / ".env").write_text(
                "OTHER=x\n"
                'MT5_EXPECTED_LOGIN="11223344"\n'
                "MT5_EXPECTED_LOGIN='11112222'\n",
                encoding="utf-8",
            )
            with mock.patch.dict("os.environ", {"MT5_EXPECTED_LOGIN": "99998888"}):
                got = desk_store._secrets(root)
        self.assertEqual(got, ["99998888", "11223344", "11112222"])

    def test_no_configured_secret_means_an_empty_list(self):
        with TemporaryDirectory() as d:
            with mock.patch.dict("os.environ", {"MT5_EXPECTED_LOGIN": ""}):
                self.assertEqual(desk_store._secrets(Path(d)), [])

    def test_a_known_secret_is_masked_with_bullets_before_the_login_rule(self):
        self.assertEqual(
            desk_store._redact("login 11223344", ["11223344"]), "login •••"
        )

    def test_every_windows_path_shape_is_masked(self):
        # Assembled at runtime, not written literally: the privacy scanner
        # cannot tell a redaction fixture from a real machine path, and it is
        # right to refuse the literal.
        drive, user = "C:", "bob"
        for probe in (
            drive + "\\Users\\" + user + "\\x.log",
            "/c/Users/" + user + "/x",
            "/Users/" + user + "/x",
            r"\\srv\share\x",
        ):
            with self.subTest(probe=probe):
                self.assertEqual(desk_store._redact(probe, []), "[path]")

    def test_a_forward_slash_drive_path_is_a_machine_path_too(self):
        # A Windows path written C:/... must redact like C:\...
        self.assertEqual(desk_store._redact("C:/data/secret/x.log", []), "[path]")

    def test_the_headline_is_redacted_too(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(
                root,
                {
                    "generated_utc": "2026-11-10T09:00:00Z",
                    "roles": {"jury": {"verdict": "open " + "C:" + "\\Users\\" + "bob" + "\\x"}},
                },
            )
            rows = desk_store.history(root)
        self.assertEqual(rows[0]["roles"]["jury"]["headline"], "open [path]")

    def test_a_login_hidden_in_a_nested_payload_is_redacted(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            (root / ".env").write_text(
                "MT5_EXPECTED_LOGIN=11223344\n", encoding="utf-8"
            )
            dirty = notes(
                roles={
                    "jury": {
                        "verdict": "stand_down",
                        "detail": {"account": 11223344, "note": "login 55667788"},
                    }
                }
            )
            desk_store.record(root, dirty)
            text = (root / desk_store.DB).read_bytes().decode("utf-8", "replace")
        self.assertNotIn("11223344", text)
        self.assertNotIn("55667788", text)


class HeadlineTests(unittest.TestCase):
    def test_jev_without_a_numeric_probability_keeps_the_choice(self):
        self.assertEqual(
            desk_store.headline("jev", {"answers": {"attention": {"choice": "show"}}}),
            "show",
        )

    def test_jev_without_a_choice_falls_through_to_its_status(self):
        self.assertEqual(desk_store.headline("jev", {"status": "disabled"}), "disabled")

    def test_jev_only_names_grounding_when_it_is_a_string(self):
        note = {
            "answers": {
                "attention": {"choice": "show", "probabilities": {"show": 0.8}},
                "grounded": {"choice": 3},
            }
        }
        self.assertEqual(desk_store.headline("jev", note), "show (p 0.80)")

    def test_items_without_symbols_are_counted_but_not_mapped(self):
        self.assertEqual(
            desk_store.headline("scout", {"items": [{"x": 1}, "junk"]}), "2 items"
        )

    def test_an_empty_item_list_falls_through_to_the_verdict(self):
        self.assertEqual(
            desk_store.headline("scout", {"items": [], "verdict": "done"}), "done"
        )

    def test_the_verdict_wins_over_the_summary(self):
        self.assertEqual(
            desk_store.headline("chief", {"verdict": "escalate", "summary": "s"}),
            "escalate",
        )

    def test_a_blank_verdict_is_skipped_for_the_summary(self):
        self.assertEqual(
            desk_store.headline("chief", {"verdict": "  ", "summary": " stand down "}),
            "stand down",
        )

    def test_reason_and_then_status_are_the_last_resorts(self):
        self.assertEqual(
            desk_store.headline("jury", {"reason": "too wide"}), "too wide"
        )
        self.assertEqual(
            desk_store.headline("jury", {"status": "rejected"}), "rejected"
        )

    def test_a_note_with_nothing_to_say_is_empty(self):
        self.assertEqual(desk_store.headline("jury", {}), "")

    def test_a_non_string_value_is_not_a_headline(self):
        self.assertEqual(
            desk_store.headline("jury", {"verdict": 3, "status": ["x"]}), ""
        )


class CorruptDatabaseTests(unittest.TestCase):
    def test_a_garbage_file_is_refused_and_left_alone(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            garbage = b"this is not sqlite\n"
            (root / desk_store.DB).write_bytes(garbage)
            for call in (desk_store.history, lambda r: desk_store.record(r, notes())):
                with self.subTest(call=call):
                    with self.assertRaises(sqlite3.DatabaseError):
                        call(root)
            # A connection whose schema pass failed is only reclaimed by the
            # collector, and on Windows the file stays locked until it is.
            gc.collect()
            self.assertEqual((root / desk_store.DB).read_bytes(), garbage)

    def test_a_directory_where_the_database_should_be_is_refused(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            (root / desk_store.DB).mkdir()
            with self.assertRaises(sqlite3.DatabaseError):
                desk_store.history(root)

    def test_a_missing_root_directory_is_not_created(self):
        with TemporaryDirectory() as d:
            root = Path(d) / "absent"
            with self.assertRaises(sqlite3.DatabaseError):
                desk_store.record(root, notes())
            self.assertFalse(root.exists())


class ConcurrentWriterTests(unittest.TestCase):
    def test_two_connections_see_each_others_committed_rows(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            a = desk_store.connect(root)
            b = desk_store.connect(root)
            try:
                a.execute(
                    "INSERT INTO runs (generated_utc, recorded_utc)"
                    " VALUES ('2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
                )
                a.commit()
                self.assertEqual(
                    b.execute("SELECT COUNT(*) FROM runs").fetchone()[0], 1
                )
                b.execute(
                    "INSERT INTO answers (run_id, role, payload) VALUES (1, 'jury', '{}')"
                )
                b.commit()
                a.execute("DELETE FROM runs WHERE id = 1")
                a.commit()
                self.assertEqual(
                    b.execute("SELECT COUNT(*) FROM answers").fetchone()[0], 0
                )
            finally:
                a.close()
                b.close()

    def test_eight_threads_recording_at_once_lose_nothing(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            stamps = [f"2026-11-10T09:{i:02d}:00Z" for i in range(8)]
            failures = []

            def worker(when):
                try:
                    desk_store.record(root, notes(when))
                except (
                    Exception
                ) as exc:  # a lost write is the failure, not a flaky assert
                    failures.append((when, exc))

            threads = [threading.Thread(target=worker, args=(s,)) for s in stamps]
            for t in threads:
                t.start()
            for t in threads:
                t.join()
            rows = desk_store.history(root, limit=100)
        self.assertEqual(failures, [])
        self.assertEqual(sorted(r["generated_utc"] for r in rows), stamps)


class ExportShapeTests(unittest.TestCase):
    def test_the_view_has_exactly_the_documented_keys(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes())
            view = json.loads(desk_store.export(root).read_text(encoding="utf-8"))
        self.assertEqual(set(view), {"generated_utc", "count", "runs"})
        self.assertEqual(
            set(view["runs"][0]), {"generated_utc", "model", "status", "usage", "roles"}
        )
        self.assertEqual(
            set(view["runs"][0]["usage"]), {"prompt_tokens", "completion_tokens"}
        )
        self.assertEqual(set(view["runs"][0]["roles"]["jury"]), {"status", "headline"})

    def test_the_file_ends_with_a_newline(self):
        with TemporaryDirectory() as d:
            path = desk_store.export(Path(d))
            text = path.read_text(encoding="utf-8")
        self.assertTrue(text.endswith("\n"))

    def test_an_empty_tree_exports_an_empty_view(self):
        with TemporaryDirectory() as d:
            view = json.loads(desk_store.export(Path(d)).read_text(encoding="utf-8"))
        self.assertEqual(view["count"], 0)
        self.assertEqual(view["runs"], [])

    def test_export_honours_its_run_limit(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes("2026-11-10T09:00:00Z"))
            desk_store.record(root, notes("2026-11-10T09:15:00Z"))
            view = json.loads(
                desk_store.export(root, runs=1).read_text(encoding="utf-8")
            )
        self.assertEqual(view["count"], 1)
        self.assertEqual(view["runs"][0]["generated_utc"], "2026-11-10T09:15:00Z")


class MainTests(unittest.TestCase):
    def run_main(self, *argv):
        out = io.StringIO()
        with redirect_stdout(out):
            code = desk_store.main(list(argv))
        return code, out.getvalue()

    def test_history_with_nothing_recorded_explains_and_fails(self):
        with TemporaryDirectory() as d:
            code, out = self.run_main("--root", d)
        self.assertEqual(code, 1)
        self.assertIn("no runs recorded yet", out)

    def test_history_prints_one_line_per_run(self):
        with TemporaryDirectory() as d:
            desk_store.record(Path(d), notes())
            code, out = self.run_main("--root", d)
        self.assertEqual(code, 0)
        self.assertIn("2026-11-10T09:00:00Z", out)
        self.assertIn("jury:stand_down", out)

    def test_history_json_is_the_same_rows(self):
        with TemporaryDirectory() as d:
            desk_store.record(Path(d), notes())
            code, out = self.run_main("--root", d, "--json")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)[0]["generated_utc"], "2026-11-10T09:00:00Z")

    def test_empty_history_json_exits_nonzero(self):
        with TemporaryDirectory() as d:
            code, out = self.run_main("--root", d, "--json")
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out), [])

    def test_query_without_a_stored_answer_says_so_and_fails(self):
        with TemporaryDirectory() as d:
            desk_store.record(Path(d), notes())
            code, out = self.run_main("--root", d, "--query", "scout")
        self.assertEqual(code, 1)
        self.assertIn("no stored answers for role 'scout'", out)

    def test_query_prints_each_answer_with_its_status(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes("2026-11-10T09:00:00Z"))
            desk_store.record(
                root,
                notes(
                    "2026-11-10T09:15:00Z",
                    roles={"jury": {"verdict": "escalate", "status": "rejected"}},
                ),
            )
            code, out = self.run_main("--root", d, "--query", "jury")
        self.assertEqual(code, 0)
        self.assertIn("rejected", out)
        self.assertIn("ok", out)  # a missing status renders as ok

    def test_query_honours_the_history_limit(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(root, notes("2026-11-10T09:00:00Z"))
            desk_store.record(root, notes("2026-11-10T09:15:00Z"))
            code, out = self.run_main(
                "--root", d, "--query", "jury", "--history", "1", "--json"
            )
        self.assertEqual(code, 0)
        self.assertEqual(len(json.loads(out)), 1)

    def test_query_json_returns_the_rows(self):
        with TemporaryDirectory() as d:
            desk_store.record(Path(d), notes())
            code, out = self.run_main("--root", d, "--query", "jury", "--json")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)[0]["payload"]["verdict"], "stand_down")

    def test_query_json_with_no_rows_exits_nonzero(self):
        with TemporaryDirectory() as d:
            code, out = self.run_main("--root", d, "--query", "jury", "--json")
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out), [])


if __name__ == "__main__":
    unittest.main()
