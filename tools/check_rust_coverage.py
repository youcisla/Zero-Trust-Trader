#!/usr/bin/env python3
"""Per-module line-coverage floors for the Rust dashboard.

`cargo llvm-cov --fail-under-lines` covers the whole crate, so a regression in
`ledger.rs` can hide behind `main.rs`'s size. This reads llvm-cov's JSON export
and checks each source file against its own floor.

    cargo llvm-cov --locked --json --output-path cov.json
    python tools/check_rust_coverage.py cov.json

A file that is missing from the report is a failure, not a skip: a rename must
not silently retire a floor. Read-only.
"""

from __future__ import annotations

import argparse
import json
import sys

# A few points under the measured values (see dashboard/API.md); the point is to
# catch a regression, not to freeze the number.
FLOORS = {
    "src/main.rs": 88.0,
    "src/ledger.rs": 98.0,
    "src/health.rs": 98.0,
    "src/collector.rs": 95.0,
}
TOTAL_FLOOR = 92.0


def coverage_by_file(doc: dict) -> dict[str, float]:
    """The floors' files, mapped to their line coverage from llvm-cov's export."""
    out: dict[str, float] = {}
    for data in doc.get("data") or []:
        for entry in data.get("files") or []:
            name = str(entry.get("filename") or "").replace("\\", "/")
            lines = (entry.get("summary") or {}).get("lines") or {}
            percent = lines.get("percent")
            if percent is None:
                continue
            for key in FLOORS:
                if name == key or name.endswith("/" + key):
                    out[key] = float(percent)
    return out


def total_coverage(doc: dict) -> float | None:
    for data in doc.get("data") or []:
        lines = (data.get("totals") or {}).get("lines") or {}
        if lines.get("percent") is not None:
            return float(lines["percent"])
    return None


def problems(doc: dict, floors: dict[str, float] | None = None,
             total_floor: float | None = TOTAL_FLOOR) -> list[str]:
    floors = FLOORS if floors is None else floors
    got = coverage_by_file(doc)
    out = []
    for key, floor in floors.items():
        if key not in got:
            out.append(f"{key}: no coverage entry (renamed or not compiled?)")
        elif got[key] < floor:
            out.append(f"{key}: {got[key]:.2f}% < {floor:.1f}% floor")
    if total_floor is not None:
        total = total_coverage(doc)
        if total is None:
            out.append("total: no coverage entry")
        elif total < total_floor:
            out.append(f"total: {total:.2f}% < {total_floor:.1f}% floor")
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("json", help="llvm-cov JSON export (cargo llvm-cov --json --output-path)",
                    nargs="?", default="cov.json")
    a = ap.parse_args(argv)
    try:
        doc = json.loads(open(a.json, encoding="utf-8").read())
    except (OSError, ValueError) as exc:
        print(f"coverage report unreadable: {exc}", file=sys.stderr)
        return 2
    got = coverage_by_file(doc)
    for key in FLOORS:
        print(f"  {key:<20} {got.get(key, float('nan')):6.2f}%  floor {FLOORS[key]:.1f}%")
    total = total_coverage(doc)
    print(f"  {'total':<20} {total if total is not None else float('nan'):6.2f}%  floor {TOTAL_FLOOR:.1f}%")
    fails = problems(doc, FLOORS, TOTAL_FLOOR)
    for problem in fails:
        print(f"  FAIL {problem}", file=sys.stderr)
    print("rust coverage:", "ok" if not fails else f"{len(fails)} problem(s)")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
