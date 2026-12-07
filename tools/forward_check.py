#!/usr/bin/env python3
"""Verify a pre-registered forward-test spec before its signals exist.

A pre-registration is only evidence if a third party can check that the spec it
reads is the spec that was frozen: the hash must be recomputable from the file,
and the file must still carry every field the protocol needs. The rules live in
`strategy_spec` because the shadow logger asks the same question; this is the
command line for a human.

    python tools/forward_check.py                      # docs/forward/FORWARD-0001.json
    python tools/forward_check.py path/to/FORWARD-0002.json

The hash rule (documented in the spec itself): sha256 of
strategy_spec.canonical(spec) with the `spec_hash` field removed, first 32 hex.

Read-only; exit 0 only when the hash verifies and the required fields exist.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import strategy_spec  # noqa: E402

DEFAULT = ROOT / "docs" / "forward" / "FORWARD-0001.json"

# Kept as names here so a test can ask the CLI module directly.
REQUIRED = strategy_spec.FORWARD_REQUIRED
spec_hash = strategy_spec.forward_spec_hash
check = strategy_spec.check_forward_spec


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("path", nargs="?", type=Path, default=DEFAULT)
    a = ap.parse_args(argv)
    problems = check(a.path)
    for p in problems:
        print(f"  FAIL {p}")
    if problems:
        print(f"forward spec: {len(problems)} problem(s)")
        return 1
    spec = json.loads(a.path.read_text(encoding="utf-8"))
    print(f"forward spec: {spec['forward_id']} verifies "
          f"(hash {spec['spec_hash']}, n_min {spec['statistics']['n_min']})")
    if "OPEN" in a.path.read_text(encoding="utf-8"):
        print("note: the spec still lists OPEN items - read pre_registration "
              "before treating it as frozen")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
