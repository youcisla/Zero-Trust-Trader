"""Edge coverage for agent_brief.py: the CLI shell around the desk.

Read-only on source. No network and no terminal: every test that could reach a
model patches it out, and nothing here imports or calls MetaTrader5.

The file covers the three exits a watcher can take (offline, no key, model
failure), both output formats, and the two files a brief leaves behind.
"""

import contextlib
import io
import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

import agent_brief
import desk
import desk_store as store


def _notes(**overrides):
    """A complete, JSON-safe set of notes, shaped like desk.run's output."""
    notes = {
        "generated_utc": "2026-12-07T12:00:00Z",
        "model": "fixture-model",
        "facts_sha": "abc123",
        "roles": {
            "scout": {"agent": "scout", "status": "ok", "summary": "one headline"},
            "skeptic": {"agent": "skeptic", "status": "ok", "verdict": "noise"},
            "chief": {"agent": "chief", "status": "ok", "summary": "the run was quiet"},
            "jury": {"agent": "jury", "status": "ok", "verdict": "stand_down"},
        },
        "status": "ok",
        "jev": {
            "status": "ok",
            "model": "jev-1",
            "answers": {
                "attention": {
                    "choice": "show",
                    "probabilities": {"show": 0.8},
                    "confidence": 0.7,
                }
            },
        },
    }
    notes.update(overrides)
    return notes


class _BriefCase(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        # The tree's .env is loaded into os.environ at import by run_funnel, so a
        # test that reads the ambient environment depends on this machine. Pin
        # the keys this suite reasons about; test_desk.py does the same.
        env = mock.patch.dict(os.environ, {"ZTT_JEV": "", "DEEPSEEK_API_KEY": "",
                                          "OPENROUTER_API_KEY": ""})
        env.start()
        self.addCleanup(env.stop)

    def _run_brief(self, notes, argv=()):
        """Run main with desk.run stubbed; every writer but the two files is mocked."""
        out = io.StringIO()
        with (
            mock.patch.object(desk, "run", return_value=notes) as ran,
            mock.patch.object(store, "record") as recorded,
            mock.patch.object(store, "export") as exported,
            mock.patch.object(agent_brief.audit, "write") as audited,
            contextlib.redirect_stdout(out),
        ):
            code = agent_brief.main(["--root", str(self.root), *argv])
        return {
            "code": code,
            "out": out.getvalue(),
            "run": ran,
            "record": recorded,
            "export": exported,
            "audit": audited,
        }

    def _journal(self):
        lines = (self.root / desk.JOURNAL).read_text(encoding="utf-8").splitlines()
        return [json.loads(line) for line in lines]


class FeedConfigTests(_BriefCase):
    """desk.toml is the feed source only when nothing was passed on the CLI."""

    def test_a_missing_file_configures_no_feeds(self):
        self.assertEqual(agent_brief.feeds_from_config(self.root), [])

    def test_only_string_urls_survive_the_config(self):
        (self.root / "desk.toml").write_text(
            'news_feeds = ["https://a.example/rss", 42, "https://b.example/rss"]\n',
            encoding="utf-8",
        )
        self.assertEqual(
            agent_brief.feeds_from_config(self.root),
            ["https://a.example/rss", "https://b.example/rss"],
        )

    def test_malformed_toml_configures_no_feeds(self):
        (self.root / "desk.toml").write_text("news_feeds = [\n", encoding="utf-8")
        self.assertEqual(agent_brief.feeds_from_config(self.root), [])

    def test_an_unreadable_file_configures_no_feeds(self):
        with mock.patch.object(Path, "read_text", side_effect=OSError("denied")):
            self.assertEqual(agent_brief.feeds_from_config(self.root), [])


class OfflineTests(_BriefCase):
    """--offline is the fact sheet and nothing else: no key, no model, no files."""

    def test_offline_prints_the_digest_and_calls_nothing(self):
        out = io.StringIO()
        with (
            mock.patch.object(desk, "digest", return_value="FACT SHEET") as digest,
            mock.patch.object(desk, "run") as ran,
            mock.patch.object(desk, "chat") as chat,
            mock.patch.object(desk, "_post") as post,
            mock.patch.object(agent_brief.audit, "write") as audited,
            contextlib.redirect_stdout(out),
        ):
            code = agent_brief.main(["--offline", "--root", str(self.root)])
        self.assertEqual(code, 0)
        self.assertIn("FACT SHEET", out.getvalue())
        digest.assert_called_once_with(self.root.resolve())
        ran.assert_not_called()
        chat.assert_not_called()
        post.assert_not_called()
        audited.assert_not_called()

    def test_offline_without_root_uses_the_tree_beside_the_script(self):
        with (
            mock.patch.object(agent_brief, "HERE", self.root),
            mock.patch.object(desk, "digest", return_value="FACTS") as digest,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            code = agent_brief.main(["--offline"])
        self.assertEqual(code, 0)
        digest.assert_called_once_with(self.root.resolve())

    def test_offline_digest_is_bounded_for_a_huge_artifact(self):
        big = {"results": [{"symbol": f"S{i}", "pad": "x" * 80} for i in range(400)]}
        (self.root / "tier3_results.json").write_text(json.dumps(big), encoding="utf-8")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = agent_brief.main(["--offline", "--root", str(self.root)])
        text = out.getvalue()
        self.assertEqual(code, 0)
        self.assertIn("the desk shows the first 6000 of", text)
        self.assertIn("the file itself is complete", text)
        self.assertLess(len(text), 8000)

    def test_an_artifact_beyond_the_read_limit_is_named_not_read(self):
        (self.root / "tier3_results.json").write_text(
            '{"pad": "' + "y" * (desk.MAX_ARTIFACT + 1) + '"}', encoding="utf-8"
        )
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = agent_brief.main(["--offline", "--root", str(self.root)])
        self.assertEqual(code, 0)
        self.assertIn("tier3_results.json: present but unreadable", out.getvalue())


class NoKeyTests(_BriefCase):
    """A missing key is an operator error: exit 2, a hint, and zero calls."""

    def test_missing_key_exits_2_with_the_documented_hint(self):
        out = io.StringIO()
        with (
            mock.patch.dict(
                os.environ,
                {"DEEPSEEK_API_KEY": "", "ZTT_JEV": "", "OPENROUTER_API_KEY": ""},
            ),
            mock.patch.object(
                desk, "_post", side_effect=AssertionError("the model was reached")
            ),
            mock.patch.object(agent_brief.audit, "write") as audited,
            contextlib.redirect_stdout(out),
        ):
            code = agent_brief.main(["--root", str(self.root)])

        self.assertEqual(code, 2)
        self.assertIn("no key", out.getvalue())
        notes = json.loads((self.root / desk.NOTES).read_text(encoding="utf-8"))
        self.assertEqual(notes["status"], "no key")
        self.assertEqual(
            notes["hint"], "set DEEPSEEK_API_KEY (env or .env); nothing was called"
        )
        for role in ("scout", "skeptic", "chief", "jury"):
            self.assertEqual(notes["roles"][role]["status"], "skipped: no key")

        args, fields = audited.call_args
        self.assertEqual(args, ("agent_brief",))
        self.assertEqual(
            fields,
            {
                "status": "no key",
                "model": notes["model"],
                "facts_sha": notes["facts_sha"],
                "feeds": 0,
            },
        )

        journal = self._journal()
        self.assertEqual(len(journal), 1)
        self.assertEqual(journal[0]["status"], "no key")
        self.assertEqual(journal[0]["roles"]["jury"], "skipped: no key")

        exported = json.loads((self.root / store.EXPORT).read_text(encoding="utf-8"))
        self.assertEqual(exported["count"], 1)


class ModelFailureTests(_BriefCase):
    """A failing model call is an error with a reason, never a green no-op."""

    def test_a_failing_model_call_is_reported_not_skipped(self):
        out = io.StringIO()
        with (
            mock.patch.dict(
                os.environ, {"DEEPSEEK_API_KEY": "fixture-key", "ZTT_JEV": ""}
            ),
            mock.patch.object(desk, "headlines", return_value=[]),
            mock.patch.object(
                desk,
                "_post",
                side_effect=desk.DeskError("model endpoint unreachable: fixture"),
            ),
            mock.patch.object(store, "record"),
            mock.patch.object(store, "export"),
            mock.patch.object(agent_brief.audit, "write") as audited,
            contextlib.redirect_stdout(out),
        ):
            code = agent_brief.main(
                ["--root", str(self.root), "--feeds", "https://example.invalid/rss"]
            )

        self.assertEqual(code, 2)
        self.assertIn("desk: error", out.getvalue())
        notes = json.loads((self.root / desk.NOTES).read_text(encoding="utf-8"))
        self.assertEqual(notes["status"], "error")
        for role in ("scout", "chief", "jury"):
            self.assertEqual(notes["roles"][role]["status"], "error")
            self.assertIn("fixture", notes["roles"][role]["reason"])
        self.assertEqual(audited.call_args.kwargs["status"], "error")

        reasons = self._journal()[0]["reasons"]
        self.assertIn("scout", reasons)
        self.assertIn("jury", reasons)


class OutputTests(_BriefCase):
    """--json is the notes verbatim; the text form is one line per role."""

    def test_json_prints_the_notes_verbatim(self):
        notes = _notes()
        result = self._run_brief(notes, ["--json"])
        self.assertEqual(result["code"], 0)
        self.assertEqual(json.loads(result["out"]), notes)
        result["record"].assert_called_once()
        result["export"].assert_called_once()

    def test_text_output_renders_each_role_and_the_decision_model(self):
        result = self._run_brief(_notes())
        out = result["out"]
        self.assertEqual(result["code"], 0)
        self.assertIn("desk: ok", out)
        self.assertIn("scout    ok           one headline", out)
        self.assertIn("skeptic  ok           noise", out)
        self.assertIn("jury     ok           stand_down", out)
        self.assertIn(
            "jev      ok           show (p 0.80, confidence 0.70) - jev-1", out
        )

    def test_text_output_defaults_missing_decision_fields(self):
        notes = _notes(jev={"status": "ok", "model": "jev-1", "answers": {}})
        out = self._run_brief(notes)["out"]
        self.assertIn("jev      ok           ? (p 0.00, confidence 0.00) - jev-1", out)

    def test_text_output_reports_a_decision_model_that_did_not_answer(self):
        notes = _notes(
            jev={"status": "disabled", "reason": "the decision model is off"}
        )
        out = self._run_brief(notes)["out"]
        self.assertIn("jev      disabled     the decision model is off", out)

    def test_a_role_line_falls_back_from_summary_to_verdict_to_reason(self):
        notes = _notes(
            roles={
                "scout": {"agent": "scout", "status": "no feed configured"},
                "skeptic": {"agent": "skeptic", "status": "error", "reason": "boom"},
                "chief": {
                    "agent": "chief",
                    "status": "ok",
                    "summary": "summary wins",
                    "verdict": "not printed",
                },
            }
        )
        out = self._run_brief(notes)["out"]
        self.assertIn("scout    no feed configured", out)
        self.assertIn("skeptic  error        boom", out)
        self.assertIn("chief    ok           summary wins", out)

    def test_a_non_ok_run_exits_2(self):
        result = self._run_brief(_notes(status="rejected"))
        self.assertEqual(result["code"], 2)


class NotesFileTests(_BriefCase):
    """The notes file is replaced atomically and the journal keeps the record."""

    def test_notes_file_is_written_atomically_with_the_expected_fields(self):
        notes = _notes()
        out = io.StringIO()
        calls = []
        original = Path.replace

        def spy(source, target):
            calls.append((source, Path(target)))
            return original(source, target)

        with (
            mock.patch.object(desk, "run", return_value=notes),
            mock.patch.object(store, "record"),
            mock.patch.object(store, "export"),
            mock.patch.object(agent_brief.audit, "write"),
            mock.patch.object(Path, "replace", autospec=True, side_effect=spy),
            contextlib.redirect_stdout(out),
        ):
            code = agent_brief.main(["--root", str(self.root)])

        self.assertEqual(code, 0)
        self.assertEqual(len(calls), 1)
        source, target = calls[0]
        self.assertEqual(source.name, "agent_notes.json.tmp")
        self.assertEqual(target, self.root.resolve() / desk.NOTES)
        self.assertFalse(source.exists())
        self.assertEqual(json.loads(target.read_text(encoding="utf-8")), notes)

        journal = self._journal()
        self.assertEqual(len(journal), 1)
        self.assertEqual(
            set(journal[0]),
            {
                "ts",
                "status",
                "model",
                "model_returned",
                "drift",
                "facts_sha",
                "roles",
                "chief",
                "rejected",
                "reasons",
            },
        )
        self.assertEqual(journal[0]["chief"], "the run was quiet")
        self.assertFalse(journal[0]["drift"])

    def test_the_journal_keeps_rejected_and_error_reasons(self):
        notes = _notes(
            status="rejected",
            roles={
                "chief": {
                    "agent": "chief",
                    "status": "rejected",
                    "reason": "uncited numbers: 999",
                },
                "jury": {"agent": "jury", "status": "error", "reason": "endpoint down"},
            },
        )
        self._run_brief(notes)
        line = self._journal()[0]
        self.assertEqual(line["rejected"], ["uncited numbers: 999"])
        self.assertEqual(line["reasons"], {"jury": "endpoint down"})

    def test_explicit_feeds_win_over_the_config_file(self):
        (self.root / "desk.toml").write_text(
            'news_feeds = ["https://config.example/rss"]\n', encoding="utf-8"
        )
        result = self._run_brief(
            _notes(), ["--feeds", " https://a.example/rss , https://b.example/rss , "]
        )
        self.assertEqual(
            result["run"].call_args.args[1],
            ["https://a.example/rss", "https://b.example/rss"],
        )

    def test_config_feeds_are_used_when_the_cli_has_none(self):
        (self.root / "desk.toml").write_text(
            'news_feeds = ["https://config.example/rss"]\n', encoding="utf-8"
        )
        result = self._run_brief(_notes())
        self.assertEqual(
            result["run"].call_args.args[1], ["https://config.example/rss"]
        )

    def test_the_decision_layer_is_switched_on_only_by_policy(self):
        result = self._run_brief(_notes())
        self.assertFalse(result["run"].call_args.kwargs["jev_enabled"])


class WindowTests(_BriefCase):
    """The watcher speaks only in the scan window; outside it exits 0 quietly."""

    def test_outside_the_window_nothing_is_called(self):
        import run_funnel

        out = io.StringIO()
        with (
            mock.patch.object(run_funnel, "in_window", return_value=False) as in_window,
            mock.patch.object(desk, "digest") as digest,
            mock.patch.object(desk, "run") as ran,
            contextlib.redirect_stdout(out),
        ):
            code = agent_brief.main(
                ["--window-only", "--offline", "--root", str(self.root)]
            )
        self.assertEqual(code, 0)
        self.assertIn("outside the scan window", out.getvalue())
        self.assertEqual(in_window.call_args.args[0], "05:00-17:00")
        digest.assert_not_called()
        ran.assert_not_called()

    def test_inside_the_window_the_watcher_continues(self):
        import run_funnel

        with (
            mock.patch.object(run_funnel, "in_window", return_value=True),
            mock.patch.object(desk, "digest", return_value="FACTS") as digest,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            code = agent_brief.main(
                ["--window-only", "--offline", "--root", str(self.root)]
            )
        self.assertEqual(code, 0)
        digest.assert_called_once()


if __name__ == "__main__":
    unittest.main()
