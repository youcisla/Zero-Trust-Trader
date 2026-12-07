"""Edge cases for the PreToolUse guard: the payload path and every rule.

`test_gate_guard.py` samples each rule. This file drives the hook the way the
harness does - one JSON payload on stdin, one JSON decision on stdout, exit
code 0 either way - and covers what that file does not: every delete verb,
every separator, every protected name, quoting variants that must pass,
malformed payloads, and tools the guard does not know.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import pathlib
import runpy
import sys
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

_spec = importlib.util.spec_from_file_location(
    "gate_guard_edges", ROOT / ".claude" / "hooks" / "gate_guard.py")
gg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gg)

DELETE_VERBS = ("rm", "del", "erase", "unlink", "mv", "Remove-Item", "Move-Item")


def run_main(payload=None, raw=None):
    """Drive gg.main() the way the harness does; return (exit code, stdout)."""
    text = raw if raw is not None else json.dumps(payload)
    out = io.StringIO()
    with mock.patch.object(sys, "stdin", io.StringIO(text)), \
            contextlib.redirect_stdout(out):
        code = gg.main()
    return code, out.getvalue()


def decision(stdout):
    """The parsed deny envelope, or None when the hook stayed silent."""
    text = stdout.strip()
    return json.loads(text) if text else None


class TheMainEntryPoint(unittest.TestCase):
    def test_an_edit_that_lowers_the_trial_count_is_denied(self):
        code, out = run_main({"tool_name": "Edit", "tool_input": {
            "file_path": "trials_total.py",
            "old_string": "LEGACY_TRIALS = 2205",
            "new_string": "LEGACY_TRIALS = 1000"}})
        self.assertEqual(code, 0)
        envelope = decision(out)["hookSpecificOutput"]
        self.assertEqual(envelope["hookEventName"], "PreToolUse")
        self.assertEqual(envelope["permissionDecision"], "deny")
        self.assertIn("LEGACY_TRIALS", envelope["permissionDecisionReason"])

    def test_a_write_is_checked_by_its_content(self):
        code, out = run_main({"tool_name": "Write", "tool_input": {
            "file_path": "timemachine_mt5.py", "content": "PERMUTATIONS = 300"}})
        self.assertEqual(code, 0)
        self.assertIn("PERMUTATIONS", decision(out)["hookSpecificOutput"][
            "permissionDecisionReason"])

    def test_a_multiedit_is_denied_if_any_one_part_is(self):
        code, out = run_main({"tool_name": "MultiEdit", "tool_input": {
            "file_path": "start_supervisor.cmd",
            "edits": [{"new_string": "echo fine"},
                      {"new_string": "position_manager.py --apply"}]}})
        self.assertEqual(code, 0)
        self.assertIsNotNone(decision(out))

    def test_a_bash_delete_is_denied(self):
        code, out = run_main({"tool_name": "Bash", "tool_input": {
            "command": "rm funnel_history.log"}})
        self.assertEqual(code, 0)
        self.assertIn("protected runtime state", decision(out)[
            "hookSpecificOutput"]["permissionDecisionReason"])

    def test_powershell_goes_through_the_same_rule(self):
        code, out = run_main({"tool_name": "PowerShell", "tool_input": {
            "command": "git clean -fdx"}})
        self.assertEqual(code, 0)
        self.assertIsNotNone(decision(out))

    def test_allowed_calls_stay_silent(self):
        payloads = (
            {"tool_name": "Edit", "tool_input": {
                "file_path": "trials_total.py", "new_string": "LEGACY_TRIALS = 2205"}},
            {"tool_name": "Write", "tool_input": {
                "file_path": "notes.txt", "content": "anything"}},
            {"tool_name": "MultiEdit", "tool_input": {
                "file_path": "notes.py",
                "edits": [{"new_string": "a"}, "junk", {}, {"new_string": "b"}]}},
            {"tool_name": "Read", "tool_input": {"file_path": "funnel_history.log"}},
            {"tool_name": "Bash", "tool_input": {"command": "git status --porcelain"}},
            {"tool_name": "Bash", "tool_input": {}},
            {"tool_name": "Edit", "tool_input": None},
            {"tool_name": "Edit"},
            {"tool_input": {"command": "rm funnel_history.log"}},
        )
        for payload in payloads:
            with self.subTest(payload=payload):
                self.assertEqual(run_main(payload), (0, ""))

    def test_a_tool_input_that_is_not_an_object_allows_the_call(self):
        self.assertEqual(run_main({"tool_name": "Bash",
                                   "tool_input": ["rm", "funnel_history.log"]}),
                         (0, ""))

    def test_unparseable_stdin_allows_the_call(self):
        for raw in ("", "not json at all", '{"tool_name": '):
            with self.subTest(raw=raw):
                self.assertEqual(run_main(raw=raw), (0, ""))

    def test_stdin_that_cannot_be_read_allows_the_call(self):
        class Broken:
            def read(self, *args):
                raise OSError("no stdin")

        out = io.StringIO()
        with mock.patch.object(sys, "stdin", Broken()), \
                contextlib.redirect_stdout(out):
            self.assertEqual(gg.main(), 0)
        self.assertEqual(out.getvalue(), "")

    def test_a_json_payload_that_is_not_an_object_is_allowed(self):
        """BUG (gate_guard.py:120): `event.get` assumes the payload is a dict.

        The module promises it never raises, but a valid JSON list, string,
        number or null gets past json.load and then hits AttributeError - a
        broken guard becoming a broken session, which is what it says it must
        not do.
        """
        self.assertEqual(run_main(raw="[1, 2]"), (0, ""))

    def test_the_exit_code_is_zero_for_allow_and_deny_alike(self):
        allow = run_main({"tool_name": "Bash", "tool_input": {"command": "git status"}})
        block = run_main({"tool_name": "Bash", "tool_input": {"command": "git clean -fdx"}})
        self.assertEqual((allow[0], block[0]), (0, 0))


class TheScriptEntryPoint(unittest.TestCase):
    def test_running_the_file_as_a_script_exits_zero(self):
        hook = ROOT / ".claude" / "hooks" / "gate_guard.py"
        out = io.StringIO()
        with mock.patch.object(sys, "stdin", io.StringIO("{}")), \
                contextlib.redirect_stdout(out), \
                self.assertRaises(SystemExit) as caught:
            runpy.run_path(str(hook), run_name="__main__")
        self.assertEqual(caught.exception.code, 0)
        self.assertEqual(out.getvalue(), "")


class TheDenyEnvelope(unittest.TestCase):
    def test_deny_writes_one_json_decision_and_a_newline(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            gg.deny("because")
        self.assertEqual(out.getvalue(), json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": "because",
        }}) + "\n")

    def test_the_reason_is_passed_through_verbatim(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            gg.deny("a reason with `backticks` and 2205")
        self.assertEqual(decision(out.getvalue())["hookSpecificOutput"][
            "permissionDecisionReason"], "a reason with `backticks` and 2205")


class ThePayloadPathEdges(unittest.TestCase):
    def test_a_write_without_content_is_empty(self):
        for data in ({}, {"content": None}, {"content": ""}):
            with self.subTest(data=data):
                self.assertEqual(gg.new_text("Write", data), "")

    def test_an_edit_without_a_replacement_is_empty(self):
        self.assertEqual(gg.new_text("Edit", {"old_string": "a"}), "")

    def test_a_multiedit_keeps_only_real_edit_entries(self):
        self.assertEqual(gg.new_text("MultiEdit", {"edits": [
            "a", None, 3, {"new_string": "b"}]}), "b")

    def test_a_multiedit_without_a_list_of_edits_is_empty(self):
        for data in ({}, {"edits": None}, {"edits": "abc"}, {"edits": {"new_string": "a"}}):
            with self.subTest(data=data):
                self.assertEqual(gg.new_text("MultiEdit", data), "")

    def test_an_unknown_tool_reads_as_a_multiedit_with_no_parts(self):
        self.assertEqual(gg.new_text("Bash", {}), "")


class TheEditPathEdges(unittest.TestCase):
    def test_the_file_name_is_the_last_component_in_either_separator(self):
        self.assertIsNotNone(gg.check_edit(
            "some\\dir\\trials_total.py", "LEGACY_TRIALS = 1"))
        self.assertIsNotNone(gg.check_edit(
            "some/dir/TIMEMACHINE_MT5.PY", "PERMUTATIONS = 300"))

    def test_a_lookalike_name_is_not_guarded(self):
        for path in ("trials_total.py.bak", "notes_timemachine_mt5.py", "",
                     "backup/trials_total.py.orig"):
            with self.subTest(path=path):
                self.assertIsNone(gg.check_edit(path, "LEGACY_TRIALS = 1"))

    def test_the_typed_annotation_form_is_the_same_constant(self):
        self.assertIsNotNone(gg.check_edit("trials_total.py", "LEGACY_TRIALS: int = 1"))
        self.assertIsNone(gg.check_edit("trials_total.py", "LEGACY_TRIALS: int = 2205"))

    def test_one_wrong_assignment_among_several_is_enough(self):
        self.assertIsNotNone(gg.check_edit(
            "trials_total.py", "LEGACY_TRIALS = 2205\nLEGACY_TRIALS = 10"))

    def test_permutation_assignment_forms(self):
        for text in ("PERMUTATIONS=1000", "PERMUTATIONS = 1000  # locked"):
            with self.subTest(text=text):
                self.assertIsNone(gg.check_edit("timemachine_mt5.py", text))
        for text in ("PERMUTATIONS = 999", "PERMUTATIONS=0", "PERMUTATIONS = 10000"):
            with self.subTest(text=text):
                self.assertIsNotNone(gg.check_edit("timemachine_mt5.py", text))

    def test_an_indented_permutation_assignment_is_also_refused(self):
        """BUG (gate_guard.py:46): `^` with re.M misses an indented assignment.

        The real constant sits at column 0, but an edit could nest
        `PERMUTATIONS = 300` inside a block and change what the gate uses.
        """
        self.assertIsNotNone(gg.check_edit("timemachine_mt5.py", "    PERMUTATIONS = 300"))

    def test_the_alpha_tolerance_is_tight_but_real(self):
        self.assertIsNone(gg.check_edit("timemachine_mt5.py",
                                        "alpha: float = 0.0500000000001"))
        self.assertIsNotNone(gg.check_edit("timemachine_mt5.py",
                                           "alpha: float = 0.050001"))

    def test_alpha_spacing_variants(self):
        for text in ("alpha:float=0.1", "alpha:  float=0.1"):
            with self.subTest(text=text):
                self.assertIsNotNone(gg.check_edit("timemachine_mt5.py", text))

    def test_a_space_before_the_alpha_colon_is_also_refused(self):
        """BUG (gate_guard.py:47): `alpha\\s*:` is required, but `alpha :` is
        valid Python, so a reformatted threshold slips past the guard."""
        self.assertIsNotNone(gg.check_edit("timemachine_mt5.py", "alpha : float = 0.10"))

    def test_the_permutation_threshold_forms(self):
        for text in ("(ge+1)/(permutations+1)<0.05",
                     "(ge + 1) / (permutations + 1) < 0.049"):
            with self.subTest(text=text):
                got = gg.check_edit("timemachine_mt5.py", text)
                self.assertEqual(got is None, text.endswith("0.05"))

    def test_apply_is_refused_by_launcher_extension_not_by_name(self):
        for path in ("a.cmd", "a.bat", "A.CMD", "launchers/run_funnel.cmd"):
            with self.subTest(path=path):
                self.assertIsNotNone(gg.check_edit(path, "x --apply"))
        for path in ("a.cmd.bak", "a.ps1", "a.py", "cmd"):
            with self.subTest(path=path):
                self.assertIsNone(gg.check_edit(path, "x --apply"))

    def test_apply_inside_a_comment_is_still_a_refusal(self):
        self.assertIsNotNone(gg.check_edit("run.cmd", "rem --apply is banned"))


class TheDeleteVerbs(unittest.TestCase):
    def test_every_delete_verb_against_every_protected_name(self):
        for verb in DELETE_VERBS:
            for name in gg.PROTECTED:
                command = f"{verb} {name}"
                with self.subTest(command=command):
                    self.assertIsNotNone(gg.check_command(command))

    def test_a_verb_inside_a_longer_word_is_not_a_delete(self):
        for command in ("rmdir funnel_history.log", "delete funnel_history.log",
                        "mvp trades.csv", "erase_log.txt is fine to rm"):
            with self.subTest(command=command):
                self.assertIsNone(gg.check_command(command))

    def test_every_separator_that_starts_a_new_command_is_seen(self):
        for command in ("rm stops.json", "; rm stops.json", "&& rm stops.json",
                        "| rm stops.json", "echo hi\nrm stops.json",
                        "if exist x then rm stops.json", "sudo rm stops.json",
                        "& rm stops.json", "git status; sudo mv trades.csv /x"):
            with self.subTest(command=command):
                self.assertIsNotNone(gg.check_command(command))

    def test_deleting_something_unprotected_is_allowed(self):
        for command in ("rm notes.txt", "mv build/ dist/", "del old.log",
                        "Remove-Item temp.txt"):
            with self.subTest(command=command):
                self.assertIsNone(gg.check_command(command))

    def test_mentioning_a_protected_file_without_a_verb_is_allowed(self):
        for command in ('echo "rm funnel_history.log"',
                        "python -c \"print('trades.csv')\"",
                        "cat config.toml",
                        "tail -n 20 audit.jsonl"):
            with self.subTest(command=command):
                self.assertIsNone(gg.check_command(command))

    def test_an_empty_command_is_allowed(self):
        self.assertIsNone(gg.check_command(""))


class TheGitRules(unittest.TestCase):
    def test_git_clean_is_refused_however_it_is_spelled(self):
        for command in ("git clean -fdx", "GIT CLEAN -n", "git   clean",
                        "cd . && git clean -fd"):
            with self.subTest(command=command):
                self.assertIsNotNone(gg.check_command(command))

    def test_a_word_that_only_starts_with_clean_is_not_git_clean(self):
        self.assertIsNone(gg.check_command("git cleanly status"))

    def test_committing_a_protected_file_is_refused(self):
        for command in ("git add funnel_history.log", "git add --force stops.json",
                        "git add -A liquid_universe.json config.toml"):
            with self.subTest(command=command):
                self.assertIsNotNone(gg.check_command(command))

    def test_a_plain_git_add_is_allowed(self):
        for command in ("git add tests/test_gate_guard_edges.py", "git add -A"):
            with self.subTest(command=command):
                self.assertIsNone(gg.check_command(command))

    def test_restoring_or_checking_out_a_protected_file_is_refused(self):
        for command in ("git restore --staged trades.csv",
                        "git checkout HEAD -- stops.json"):
            with self.subTest(command=command):
                self.assertIsNotNone(gg.check_command(command))

    def test_a_plain_checkout_is_allowed(self):
        self.assertIsNone(gg.check_command("git checkout main"))

    def test_other_git_commands_on_a_protected_file_are_not_this_rule(self):
        for command in ("git status funnel_history.log",
                        "git diff funnel_history.log",
                        "git log --oneline -- funnel_history.log"):
            with self.subTest(command=command):
                self.assertIsNone(gg.check_command(command))

    def test_a_delete_wins_over_a_commit_in_the_reason(self):
        why = gg.check_command("git add funnel_history.log && rm funnel_history.log")
        self.assertIn("not deleted or moved", why)


if __name__ == "__main__":
    unittest.main()
