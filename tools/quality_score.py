"""Reproducible quality scoring from docs/quality/RUBRIC.json.

Usage:
    python tools/quality_score.py [path/to/RUBRIC.json]

Stdlib only. States: PASS=1.0, PARTIAL=0.5, FAIL/UNVERIFIED/BLOCKED=0; NA excluded.
A domain with zero seeded criteria is UNVERIFIED and excluded from the aggregate
until seeded. Binary safety gate: any criticality=safety criterion not PASS makes
the overall verdict BLOCKED(safety). Separate baselines: research (excludes
target_only criteria) and target platform (excludes research_only criteria).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

VALUE = {"PASS": 1.0, "PARTIAL": 0.5, "FAIL": 0.0, "UNVERIFIED": 0.0, "BLOCKED": 0.0}


def domain_score(domain: dict, drop: str) -> tuple[float | None, list[str]]:
    """Weighted score over non-NA criteria; None when no criteria apply."""
    num = den = 0.0
    problems: list[str] = []
    for c in domain.get("criteria", []):
        if c.get("status") == "NA" or c.get(drop):
            continue
        w = float(c["weight"])
        den += w
        num += w * VALUE.get(c["status"], 0.0)
        if c.get("criticality") == "safety" and c["status"] != "PASS":
            problems.append(c["id"])
    return (round(100 * num / den, 1) if den else None), problems


def main(argv: list[str]) -> int:
    path = Path(argv[1] if len(argv) > 1 else "docs/quality/RUBRIC.json")
    rubric = json.loads(path.read_text(encoding="utf-8"))
    print(f"rubric {rubric['version']} | {path}")

    for label, drop in (("RESEARCH PLATFORM", "target_only"),
                        ("TARGET PLATFORM", "research_only")):
        rows, num, den, safety_blocked, unverified = [], 0.0, 0.0, [], []
        for d in rubric["domains"]:
            score, unsafe = domain_score(d, drop)
            if score is None:
                unverified.append(d["id"])
                continue
            for cid in unsafe:
                safety_blocked.append(f"{d['id']}/{cid}")
            w = 1.0  # domain-level equal weight; criteria carry the weights
            num += w * score
            den += w
            rows.append((d["id"], score))
        rows.sort(key=lambda r: r[1])
        agg = round(num / den, 1) if den else None
        print(f"\n== {label} ==")
        for did, score in rows:
            print(f"  {score:6.1f}  {did}")
        if unverified:
            print(f"  UNVERIFIED (no seeded criteria): {', '.join(unverified)}")
        print(f"  aggregate: {agg if agg is not None else 'n/a'} "
              f"over {len(rows)} seeded domains | lowest: {rows[0] if rows else 'n/a'}")
        verdict = ("BLOCKED(safety): " + ", ".join(safety_blocked)) if safety_blocked else "safety gates: PASS"
        print(f"  {verdict}")
    print("\nmethod: " + rubric["method"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
