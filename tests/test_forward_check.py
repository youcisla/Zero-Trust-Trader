"""A pre-registration is checkable or it is a wish.

These pin the two properties a third party relies on: the hash recomputes from
the file, and any edit to the frozen spec is detected. Plus the completeness
rule - a spec missing its retirement rule is not a pre-registration.
"""

from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]

import forward_check as fc  # noqa: E402


def frozen() -> dict:
    doc = json.loads(fc.DEFAULT.read_text(encoding="utf-8"))
    return doc


class TheFrozenSpec(unittest.TestCase):
    def test_the_committed_spec_verifies_and_is_complete(self):
        self.assertEqual(fc.check(fc.DEFAULT), [])

    def test_every_field_the_protocol_needs_is_present(self):
        missing = [k for k in fc.REQUIRED if k not in frozen()]
        self.assertEqual(missing, [])

    def test_the_hash_recomputes_from_the_file(self):
        doc = frozen()
        self.assertEqual(fc.spec_hash(doc), doc["spec_hash"])

    def test_an_edited_spec_no_longer_verifies(self):
        doc = frozen()
        doc["statistics"]["n_min"] += 1
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "FORWARD-0001.json"
            path.write_text(json.dumps(doc), encoding="utf-8")
            problems = fc.check(path)
        self.assertTrue(any("spec_hash does not verify" in p for p in problems), problems)

    def test_a_spec_without_a_retirement_rule_is_refused(self):
        doc = frozen()
        doc["retirement_rule"] = []
        doc["spec_hash"] = fc.spec_hash(doc)
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "FORWARD-0001.json"
            path.write_text(json.dumps(doc), encoding="utf-8")
            self.assertIn("retirement_rule is empty: a test with no stop is not pre-registered",
                          fc.check(path))

    def test_a_missing_file_is_a_problem_not_a_crash(self):
        self.assertTrue(fc.check(pathlib.Path("does-not-exist.json")))


if __name__ == "__main__":
    unittest.main()
