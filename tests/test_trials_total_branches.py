"""The remaining branches of trials_total.py: its __main__ block.

The MainBlock tests in test_trials_total_edges run the CLI as a temp copy of
the script, so coverage attributes lines 375-388 to the copy and the real
trials_total.py stays at 96%. These tests execute the same block in-process
under trials_total.py's own filename: the whole module is compiled from its
real source (so line numbers match) and executed in a namespace whose
__file__ points into a temp directory, which makes HERE and LOG resolve there.
The real funnel_history.log and ledger_head.json are never read or written.
"""

from __future__ import annotations

import contextlib
import io
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import trials_total as tt  # noqa: E402

SOURCE = pathlib.Path(tt.__file__).read_text(encoding="utf-8")


class MainBlockBranches(unittest.TestCase):
    """A test tree: tt.LOG and tt.HERE point into one temp directory."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = pathlib.Path(self.tmp.name)
        self.log = self.dir / "funnel_history.log"
        self._orig_log, self._orig_here = tt.LOG, tt.HERE
        tt.LOG, tt.HERE = self.log, self.dir
        self.addCleanup(setattr, tt, "LOG", self._orig_log)
        self.addCleanup(setattr, tt, "HERE", self._orig_here)
        self.log.write_text("total_tests=42 | STAND_DOWN\n", encoding="utf-8")

    def run_main(self, summary) -> str:
        """Run trials_total.py as __main__ in a throwaway namespace.

        Executing the full source keeps the real line numbers (a slice would
        renumber from 1 and cover nothing); the namespace copy keeps the
        exec's bindings out of the imported module, and __file__ in the temp
        tree makes the module's own HERE/LOG point there.
        """
        stub = mock.Mock()
        stub.summary = summary
        out = io.StringIO()
        code = compile(SOURCE, tt.__file__, "exec")
        namespace = dict(
            tt.__dict__,
            __name__="__main__",
            __file__=str(self.dir / "trials_total.py"),
        )
        with (
            mock.patch.dict(sys.modules, {"research_ledger": stub}),
            # An empty value is not a key (trials_total._key_value), so the
            # result does not depend on the developer's environment.
            mock.patch.dict(os.environ, {"ZTT_LEDGER_KEY": ""}),
            contextlib.redirect_stdout(out),
        ):
            exec(code, namespace)
        return out.getvalue()

    def test_main_prints_total_chain_and_research_summary(self):
        text = self.run_main(
            lambda: {"records": 3, "promoted": 1, "failed": 1, "policy_version": 4}
        )
        self.assertEqual(text.splitlines()[0], str(tt.LEGACY_TRIALS + 42))
        self.assertIn("# legacy=2205 logged=42", text)
        self.assertIn("# chain=unsigned", text)
        self.assertIn("# research=3 promoted=1 failed=1 policy=v4", text)

    def test_main_reports_research_unavailable_for_every_caught_error(self):
        for exc in (ValueError("no ledger"), OSError("disk gone")):
            with self.subTest(exc=type(exc).__name__):

                def boom(exc=exc):
                    raise exc

                self.assertIn(f"# research=unavailable ({exc})", self.run_main(boom))


if __name__ == "__main__":
    unittest.main()
