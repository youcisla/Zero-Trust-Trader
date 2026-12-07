"""The one branch no in-process suite can reach: the module's ``__main__`` guard.

`tests/test_desk_store.py` and `tests/test_desk_store_edges.py` cover the
module as an imported library, which never executes line 249 - `sys.exit(main())`
under `if __name__ == "__main__":`. This file runs the module as a script via
runpy, with a patched argv and a temp root, so the guard and its exit status are
observed like any other branch. Source stays read-only; no database is real.
"""

import io
import json
import runpy
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

import desk_store


class MainGuardTests(unittest.TestCase):
    def run_as_script(self, root, *argv):
        """Execute desk_store.py as __main__; return (exit code, stdout)."""
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["desk_store", "--root", str(root), *argv]):
            with redirect_stdout(out):
                with self.assertRaises(SystemExit) as ctx:
                    runpy.run_module("desk_store", run_name="__main__")
        return ctx.exception.code, out.getvalue()

    def test_the_guard_exits_with_the_status_of_an_empty_json_history(self):
        with TemporaryDirectory() as d:
            code, out = self.run_as_script(Path(d), "--json")
        self.assertEqual(code, 1)          # main() says "nothing recorded"
        self.assertEqual(json.loads(out), [])

    def test_the_guard_exits_zero_and_prints_a_recorded_run(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            desk_store.record(
                root,
                {
                    "generated_utc": "2026-11-10T09:00:00Z",
                    "status": "ok",
                    "roles": {"jury": {"verdict": "stand_down"}},
                },
            )
            code, out = self.run_as_script(root)
        self.assertEqual(code, 0)
        self.assertIn("2026-11-10T09:00:00Z", out)
        self.assertIn("jury:stand_down", out)


if __name__ == "__main__":
    unittest.main()
