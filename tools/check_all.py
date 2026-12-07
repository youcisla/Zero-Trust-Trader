#!/usr/bin/env python3
"""Run every local gate, in the order CI runs them, and stop at the first failure.

CI runs more than a developer remembers: Ruff, Pyright, the privacy scan, the
document check, the forward-spec check, the stubbed suite and the dashboard's
node fixtures. Running them by hand is how one gets skipped.

    python tools/check_all.py
    python tools/check_all.py --list
    python tools/check_all.py --only tests,docs

A missing optional tool (node, pyright) is reported and skipped, never treated
as a pass: the summary says which gates actually ran.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def steps() -> list[tuple[str, list[str], str | None]]:
    """(name, command, required executable) - the CI order, on this machine."""
    py = sys.executable
    return [
        ("ruff", [py, "-m", "ruff", "check", "."], None),
        ("pyright", [py, "-m", "pyright"], None),
        ("privacy", [py, "tools/check_public.py"], None),
        ("docs", [py, "tools/check_docs.py"], None),
        ("forward", [py, "tools/forward_check.py"], None),
        ("tests", [py, "tools/run_tests.py"], None),
        ("ui", ["node", "--test", "dashboard/tests/ui.test.cjs"], "node"),
    ]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--list", action="store_true", help="print the gates and exit")
    ap.add_argument("--only", default=None,
                    help="comma-separated gate names to run (default: all)")
    a = ap.parse_args(argv)
    wanted = {s.strip() for s in a.only.split(",")} if a.only else None
    chosen = [s for s in steps() if wanted is None or s[0] in wanted]
    unknown = (wanted or set()) - {s[0] for s in steps()}
    if unknown:
        ap.error(f"unknown gate(s): {', '.join(sorted(unknown))}")
    if a.list:
        for name, cmd, _ in chosen:
            print(f"{name:<8} {' '.join(cmd)}")
        return 0

    ran, skipped = [], []
    for name, cmd, needed in chosen:
        if needed and shutil.which(needed) is None:
            print(f"\n== {name}: SKIPPED ({needed} is not installed)")
            skipped.append(name)
            continue
        print(f"\n== {name}: {' '.join(cmd)}", flush=True)
        code = subprocess.call(cmd, cwd=ROOT)
        if code != 0:
            print(f"\n{name} FAILED (exit {code})", file=sys.stderr)
            return code
        ran.append(name)
    print(f"\nall local gates passed ({len(ran)} ran"
          + (f", {len(skipped)} skipped: {', '.join(skipped)}" if skipped else "") + ")")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
