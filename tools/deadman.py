"""Dead-man check: is anything actually running, and is the evidence fresh?

The dashboard writes dashboard_heartbeat.json, the supervisor writes
engine_state.json, and every scan appends to funnel_history.log. Nothing outside
this machine notices when all three stop (docs/audit-2026-12-04.md, N11).

This is the check an external scheduler (another failure domain) can call: it
reads, reports, and exits non-zero. It never writes, never alerts by itself, and
never restarts anything.

    python tools/deadman.py --json
    python tools/deadman.py --check

Exit: 0 all fresh; 1 stale or missing; 2 nothing could be read.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

LIMITS = {"engine_s": 900, "dashboard_s": 30, "scan_s": 2700}


def _parse_ts(value) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(float(value), tz=timezone.utc)
    text = str(value).strip().replace("Z", "+00:00")
    try:
        ts = datetime.fromisoformat(text)
    except ValueError:
        return None
    return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)


def _json_ts(path: Path, fields=("generated_utc", "ts", "time")) -> datetime | None:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(doc, dict):
        return None
    for field in fields:
        ts = _parse_ts(doc.get(field))
        if ts is not None:
            return ts
    return None


def _ledger_ts(path: Path) -> datetime | None:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None
    for line in reversed(lines):
        ts = _parse_ts(line.split("|", 1)[0].strip())
        if ts is not None:
            return ts
    return None


def _mtime(path: Path) -> datetime | None:
    try:
        return datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)
    except OSError:
        return None


def scan_window(now: datetime) -> bool:
    """Scans are expected 05:00-17:00 UTC on weekdays (AGENTS.md §3)."""
    return now.weekday() < 5 and 5 <= now.hour < 17


def _engine_path(root: Path) -> Path:
    """The supervisor publishes engine_state.<nanos>.json generations; the
    dashboard resolves the newest by mtime. A fixed name would look missing."""
    gens = list(root.glob("engine_state.*.json"))
    if gens:
        def mtime(p: Path) -> float:
            try:
                return p.stat().st_mtime
            except OSError:  # pruned between glob and stat
                return 0.0
        return max(gens, key=mtime)
    return root / "engine_state.json"


def collect(root: Path | None = None) -> dict:
    root = root or ROOT
    engine_path = _engine_path(root)
    engine = _json_ts(engine_path) or _mtime(engine_path)
    dashboard = _json_ts(root / "dashboard_heartbeat.json")
    scan = _ledger_ts(root / "funnel_history.log")
    return {"engine": engine, "dashboard": dashboard, "scan": scan}


def evaluate(now: datetime, facts: dict, limits: dict | None = None) -> dict:
    limits = {**LIMITS, **(limits or {})}
    checks = []
    for name in ("engine", "dashboard"):
        ts = facts.get(name)
        age = None if ts is None else round((now - ts).total_seconds(), 1)
        # The supervisor is intentionally unscheduled until a real position
        # opens (AGENTS.md §8), so an absent engine file is not a failure; a
        # present-but-stale one is (it stopped while it was meant to run).
        if age is None:
            state = "not_expected" if name == "engine" else "missing"
        else:
            state = "stale" if age > limits[f"{name}_s"] else "ok"
        checks.append({"name": name, "age_s": age, "limit_s": limits[f"{name}_s"],
                       "state": state})
    in_window = scan_window(now)
    ts = facts.get("scan")
    age = None if ts is None else round((now - ts).total_seconds(), 1)
    scan_state = ("not_expected" if not in_window
                  else "missing" if age is None
                  else "stale" if age > limits["scan_s"] else "ok")
    checks.append({"name": "scan", "age_s": age, "limit_s": limits["scan_s"],
                   "state": scan_state, "in_window": in_window})
    failing = [c for c in checks if c["state"] in ("stale", "missing")]
    readable = any(facts.get(k) is not None for k in ("engine", "dashboard", "scan"))
    if not readable:
        state = "unknown"
    elif failing:
        state = "fail"
    else:
        state = "ok"
    return {"generated_utc": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "checks": checks, "failing": [c["name"] for c in failing],
            "state": state}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--engine-s", type=int, default=LIMITS["engine_s"])
    ap.add_argument("--dashboard-s", type=int, default=LIMITS["dashboard_s"])
    ap.add_argument("--scan-s", type=int, default=LIMITS["scan_s"])
    a = ap.parse_args(argv)
    now = datetime.now(timezone.utc)
    doc = evaluate(now, collect(),
                   {"engine_s": a.engine_s, "dashboard_s": a.dashboard_s,
                    "scan_s": a.scan_s})
    if a.json:
        print(json.dumps(doc, indent=2))
    else:
        for c in doc["checks"]:
            age = "?" if c["age_s"] is None else f"{c['age_s']:.0f}s"
            print(f"  {c['name']:9} {c['state']:12} age {age:>8} (limit {c['limit_s']}s)")
        print("dead-man:", doc["state"])
    if not a.check:
        return 0
    return {"ok": 0, "fail": 1}.get(doc["state"], 2)


if __name__ == "__main__":
    raise SystemExit(main())
