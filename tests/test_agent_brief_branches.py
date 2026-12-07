"""Branch coverage for agent_brief.py's script entry point.

The one branch the edges suite cannot reach is the ``if __name__ == "__main__"``
guard: importing the module always takes the false side. This file executes the
real source through runpy as ``__main__``, with the tree redirected to a temp
directory and the desk stubbed, so the guard's true side runs without reading
this tree or calling a model.

Read-only on source. Offline: ``desk.digest`` is stubbed, no model function is
reachable, and no file in this tree is opened.
"""

import contextlib
import io
import os
import runpy
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

import agent_brief
import desk


class MainGuardTests(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        # The tree's .env is loaded into os.environ at import by run_funnel, so
        # pin every key this path could read instead of depending on this
        # machine (test_desk.py and test_agent_brief_edges.py do the same).
        env = mock.patch.dict(
            os.environ,
            {"ZTT_JEV": "", "DEEPSEEK_API_KEY": "", "OPENROUTER_API_KEY": ""},
        )
        env.start()
        self.addCleanup(env.stop)

    def test_the_main_guard_runs_the_cli_and_exits_zero(self):
        out = io.StringIO()
        argv = ["agent_brief.py", "--offline", "--root", str(self.root)]
        with (
            mock.patch.object(sys, "argv", argv),
            mock.patch.object(desk, "digest", return_value="FACT SHEET") as digest,
            mock.patch.object(desk, "run") as ran,
            contextlib.redirect_stdout(out),
        ):
            with self.assertRaises(SystemExit) as exited:
                runpy.run_path(
                    str(Path(agent_brief.__file__).resolve()), run_name="__main__"
                )

        self.assertEqual(exited.exception.code, 0)
        self.assertIn("FACT SHEET", out.getvalue())
        digest.assert_called_once_with(self.root.resolve())
        ran.assert_not_called()


if __name__ == "__main__":
    unittest.main()
