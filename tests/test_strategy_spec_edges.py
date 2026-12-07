"""Edge suite for strategy_spec: canonical bytes, spec identity, and refusals.

test_gate_immutability pins that each verdict-bearing input changes the hash;
test_forward_check pins the committed FORWARD-0001 file. This file covers the
branches those never reach: canonical's stability contract, the slippage
fallback in build_spec, a Tier 2 artifact without a top list, forward_spec_hash
dropping the recorded hash, and every refusal check_forward_spec can return.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import re
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import cost_model  # noqa: E402
import strategy_spec as ss  # noqa: E402

HEX32 = re.compile(r"^[0-9a-f]{32}$")


class _Opaque:
    """Something json cannot serialise, with a stable string form."""

    def __str__(self) -> str:
        return "<opaque>"


def ns(**over) -> argparse.Namespace:
    """A namespace shaped like tier3_deep's parser, every dest populated."""
    values = dict(
        tf="M15", horizon=96, session_close="17:00", bars=15000,
        donchian=20, ema_fast=50, ema_slow=200, atr_k=1.5, rr=1.5,
        seed=19, permutations=1000, t_gate=False, corr_max=0.7,
        spread_scale=1.0, slippage=0.0, commission_r=0.0, swap_r=0.0,
    )
    values.update(over)
    return argparse.Namespace(**values)


def clean_forward_spec() -> dict:
    """A complete, self-consistent pre-registration."""
    doc = {
        "forward_id": "FORWARD-TEST",
        "created_utc": "2026-12-07T00:00:00Z",
        "question": "does the edge hold out of sample?",
        "primary_metric": "mean R",
        "universe_rule": "the liquid universe",
        "data_sources": ["closed bars"],
        "cost_model": "cm-v1",
        "scan": {"tf": "M15"},
        "exit": {"policy": "trail-stop-v1"},
        "signal": {"family": "donchian"},
        "statistics": {"alpha_one_sided": 0.05, "n_min": 30},
        "duration": {"days": 30},
        "operational_slos": {"scan_minutes": 40},
        "retirement_rule": ["stop after 30 days or a 10R drawdown"],
        "success_rule": {"mean_r": 0.2},
        "shadow_log": "docs/forward/signals-0001.jsonl",
        "pre_registration": "2026-12-07",
    }
    doc["spec_hash"] = ss.forward_spec_hash(doc)
    return doc


class CanonicalIsStable(unittest.TestCase):
    def test_key_order_does_not_change_the_bytes(self):
        self.assertEqual(ss.canonical({"b": 1, "a": 2}),
                         ss.canonical({"a": 2, "b": 1}))

    def test_nested_keys_are_sorted_too(self):
        self.assertEqual(ss.canonical({"outer": {"b": 1, "a": 2}}),
                         ss.canonical({"outer": {"a": 2, "b": 1}}))

    def test_separators_are_compact(self):
        self.assertEqual(ss.canonical({"a": 1, "b": [1, 2]}), '{"a":1,"b":[1,2]}')

    def test_default_str_serialises_what_json_cannot(self):
        self.assertEqual(ss.canonical({"x": _Opaque()}), '{"x":"<opaque>"}')

    def test_a_path_is_stringified_not_rejected(self):
        path = pathlib.Path("docs") / "forward"
        self.assertEqual(ss.canonical({"p": path}),
                         json.dumps({"p": str(path)}, sort_keys=True,
                                    separators=(",", ":")))


class SpecHashIsContentIdentity(unittest.TestCase):
    def test_the_empty_dict_hashes_the_empty_object(self):
        self.assertEqual(ss.spec_hash({}),
                         hashlib.sha256(b"{}").hexdigest()[:32])

    def test_the_shape_is_32_lowercase_hex(self):
        self.assertRegex(ss.spec_hash({"tf": "M15"}), HEX32)

    def test_key_order_does_not_change_the_hash(self):
        self.assertEqual(ss.spec_hash({"a": 1, "b": 2}),
                         ss.spec_hash({"b": 2, "a": 1}))


class BuildSpecNamesEveryInput(unittest.TestCase):
    def test_every_field_is_carried_over(self):
        a = ns(t_gate=True, spread_scale=2.0, slippage=0.0002,
               commission_r=0.01, swap_r=0.02)
        self.assertEqual(
            ss.build_spec(a, {"strategies": ["donchian"]}),
            {
                "spec_version": ss.SPEC_VERSION,
                "tf": "M15",
                "horizon": 96,
                "session_close": "17:00",
                "bars": 15000,
                "donchian": 20,
                "ema_fast": 50,
                "ema_slow": 200,
                "atr_k": 1.5,
                "rr": 1.5,
                "seed": 19,
                "permutations": 1000,
                "gate": "t",
                "corr_max": 0.7,
                "exit_policy": "trail-stop-v1",
                "cost_model_version": cost_model.VERSION,
                "spread_scale": 2.0,
                "slippage_px": 0.0002,
                "commission_r": 0.01,
                "swap_r_per_day": 0.02,
                "strategies": ["donchian"],
            })

    def test_the_default_gate_is_the_z_gate(self):
        self.assertEqual(ss.build_spec(ns(), {})["gate"], "z")

    def test_slippage_falls_back_to_the_slippage_px_name(self):
        a = ns()
        del a.slippage
        a.slippage_px = 0.0003
        self.assertEqual(ss.build_spec(a, {})["slippage_px"], 0.0003)

    def test_slippage_wins_when_both_names_exist(self):
        a = ns(slippage=0.0002, slippage_px=9.0)
        self.assertEqual(ss.build_spec(a, {})["slippage_px"], 0.0002)

    def test_optional_attributes_default(self):
        a = ns()
        for name in ("spread_scale", "slippage", "commission_r", "swap_r"):
            delattr(a, name)
        spec = ss.build_spec(a, {})
        self.assertEqual(
            (spec["spread_scale"], spec["slippage_px"],
             spec["commission_r"], spec["swap_r_per_day"]),
            (1.0, 0.0, 0.0, 0.0))
        self.assertIsNone(spec["strategies"])


class BuildDataManifestIsTheTierTwoArtifact(unittest.TestCase):
    def test_a_missing_top_list_is_an_empty_shortlist(self):
        manifest = ss.build_data_manifest(ns(tf="H1"), {})
        self.assertEqual(manifest, {"tf": "H1", "symbols_tested": None,
                                    "total_tests": None, "strategies": None,
                                    "shortlist": []})

    def test_a_short_row_keeps_the_columns_it_has(self):
        src = {"top": [{"symbol": "EURUSD", "strategy": "donchian", "side": "long"},
                       {"symbol": "XAUUSD"}]}
        self.assertEqual(
            ss.build_data_manifest(ns(), src)["shortlist"],
            [["EURUSD", "donchian", "long"], ["XAUUSD", None, None]])


class ForwardSpecHashIsTheBodyHash(unittest.TestCase):
    def test_the_recorded_hash_is_ignored(self):
        body = {"forward_id": "F", "statistics": {"n_min": 30}}
        self.assertEqual(ss.forward_spec_hash({**body, "spec_hash": "a" * 32}),
                         ss.forward_spec_hash({**body, "spec_hash": "b" * 32}))

    def test_it_equals_spec_hash_of_the_body(self):
        spec = {"a": 1, "spec_hash": "x" * 32}
        self.assertEqual(ss.forward_spec_hash(spec), ss.spec_hash({"a": 1}))

    def test_without_a_recorded_hash_it_is_spec_hash(self):
        spec = {"a": 1}
        self.assertEqual(ss.forward_spec_hash(spec), ss.spec_hash(spec))


class CheckForwardSpecRefuses(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = pathlib.Path(self._tmp.name)

    def write(self, doc, name="FORWARD-TEST.json") -> pathlib.Path:
        path = self.dir / name
        path.write_text(json.dumps(doc), encoding="utf-8")
        return path

    def check(self, doc) -> list[str]:
        return ss.check_forward_spec(self.write(doc))

    def refrozen(self, doc: dict) -> dict:
        doc["spec_hash"] = ss.forward_spec_hash(doc)
        return doc

    def test_a_complete_spec_has_no_problems(self):
        self.assertEqual(self.check(clean_forward_spec()), [])

    def test_an_unreadable_path_is_a_problem_not_a_crash(self):
        problems = ss.check_forward_spec(self.dir / "does-not-exist.json")
        self.assertEqual(len(problems), 1)
        self.assertIn("does-not-exist.json: unreadable", problems[0])

    def test_malformed_json_is_unreadable(self):
        path = self.dir / "broken.json"
        path.write_text("{not json", encoding="utf-8")
        problems = ss.check_forward_spec(path)
        self.assertIn("broken.json: unreadable", problems[0])

    def test_a_non_object_is_refused(self):
        for payload in ([1, 2], "a string", 42):
            with self.subTest(payload=payload):
                self.assertEqual(self.check(payload),
                                 ["FORWARD-TEST.json: not a JSON object"])

    def test_each_missing_required_field_is_named(self):
        for field in ss.FORWARD_REQUIRED:
            doc = clean_forward_spec()
            del doc[field]
            if field != "spec_hash":
                self.refrozen(doc)
            with self.subTest(field=field):
                self.assertEqual(self.check(doc), [f"missing field: {field}"])

    def test_a_hash_mismatch_names_both_values(self):
        doc = clean_forward_spec()
        doc["spec_hash"] = "0" * 32
        problems = self.check(doc)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("spec_hash does not verify", problems[0])
        self.assertIn(f"recorded {'0' * 32}", problems[0])
        self.assertIn(ss.forward_spec_hash(doc), problems[0])

    def test_alpha_must_be_strictly_between_zero_and_a_half(self):
        for alpha in (0, 0.5, -0.1, 1.0, 0.499):
            with self.subTest(alpha=alpha):
                doc = clean_forward_spec()
                doc["statistics"]["alpha_one_sided"] = alpha
                self.refrozen(doc)
                problems = self.check(doc)
                if 0 < alpha < 0.5:
                    self.assertEqual(problems, [])
                else:
                    self.assertIn("statistics.alpha_one_sided must be in (0, 0.5)",
                                  problems)

    def test_a_missing_alpha_is_zero_and_refused(self):
        doc = clean_forward_spec()
        del doc["statistics"]["alpha_one_sided"]
        self.assertIn("statistics.alpha_one_sided must be in (0, 0.5)",
                      self.check(self.refrozen(doc)))

    def test_n_min_must_be_declared_before_the_test(self):
        for n_min in (0, -5, None):
            with self.subTest(n_min=n_min):
                doc = clean_forward_spec()
                if n_min is None:
                    del doc["statistics"]["n_min"]
                else:
                    doc["statistics"]["n_min"] = n_min
                self.assertIn("statistics.n_min must be declared before the test",
                              self.check(self.refrozen(doc)))

    def test_an_empty_retirement_rule_is_refused(self):
        doc = clean_forward_spec()
        doc["retirement_rule"] = []
        self.assertIn(
            "retirement_rule is empty: a test with no stop is not pre-registered",
            self.check(self.refrozen(doc)))

    def test_no_statistics_section_skips_the_statistics_checks(self):
        for statistics in (None, {}):
            with self.subTest(statistics=statistics):
                doc = clean_forward_spec()
                doc["statistics"] = statistics
                self.assertEqual(self.check(self.refrozen(doc)), [])

    def test_a_non_mapping_statistics_section_is_refused_not_a_crash(self):
        doc = clean_forward_spec()
        doc["statistics"] = "not-a-section"
        self.refrozen(doc)
        self.assertTrue(any("statistics" in p for p in self.check(doc)))

    def test_a_non_numeric_alpha_is_a_refusal_not_a_crash(self):
        doc = clean_forward_spec()
        doc["statistics"]["alpha_one_sided"] = "five percent"
        self.refrozen(doc)
        self.assertIn("statistics.alpha_one_sided must be in (0, 0.5)", self.check(doc))

    def test_a_non_numeric_n_min_is_a_refusal_not_a_crash(self):
        doc = clean_forward_spec()
        doc["statistics"]["n_min"] = "many"
        self.refrozen(doc)
        self.assertIn("statistics.n_min must be declared before the test", self.check(doc))


if __name__ == "__main__":
    unittest.main()
