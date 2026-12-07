#!/usr/bin/env python3
"""Resolve one crashed scan's unknown trial count, by appending the row that says so.

`run_funnel.py` writes `total_tests=UNKNOWN scan_id=<id>` when a stage crashed
before its artifact could be read. `trials_total.total()` then refuses EVERY
later scan until that id is resolved - and nothing in the pipeline can resolve
it, because the id belongs to a run that is over. The ledger is append-only, so
the only repair is a new, signed row:

    TRIALS_RECONCILED total_tests=<n> scan_id=<id>

Use the count the failed stage actually declared when you have it
(`tier2_candidates.json`'s `total_tests` is the number the scan priced). This
tool refuses to lower an existing count, to touch a scan that is not unresolved,
or to run on a ledger whose chain does not verify.

    python tools/reconcile_trials.py --scan-id abc123 --total-tests 304
    python tools/reconcile_trials.py --scan-id abc123 --total-tests 304 --reason "tier2 crash"
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import trials_total as tt  # noqa: E402


def unresolved_scan(lines: list[str], scan_id: str) -> bool:
    """Is this scan's count still unknown - and is the scan the only one asking?"""
    unknown = False
    for line in lines:
        m = tt.SCAN_RE.search(line)
        if not m or m.group(1) != scan_id:
            continue
        if "total_tests=UNKNOWN" in line:
            unknown = True
        elif tt.TOTAL_RE.search(line) or tt.TRIALS_RE.search(line):
            unknown = False
    return unknown


def known_count(lines: list[str], scan_id: str) -> int:
    """The highest count already recorded for this scan (0 when none)."""
    best = 0
    for line in lines:
        m = tt.SCAN_RE.search(line)
        if not m or m.group(1) != scan_id:
            continue
        count = tt.TOTAL_RE.search(line) or tt.TRIALS_RE.search(line)
        if count:
            best = max(best, int(count.group(1)))
    return best


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--scan-id", required=True)
    ap.add_argument("--total-tests", required=True, type=int,
                    help="hypotheses this scan tested (tier2_candidates.json total_tests)")
    ap.add_argument("--reason", default="crashed scan, count taken from its stage artifact")
    ap.add_argument("--dry-run", action="store_true", help="say what would be written")
    a = ap.parse_args(argv)
    if a.total_tests < 0:
        ap.error("--total-tests must be nonnegative")
    log = tt.LOG
    lines = tt.read_lines(log)
    # The chain only: verify() also counts the ledger and checks the anchor, and
    # an unresolved count is exactly the state this tool exists to repair.
    key = tt.ledger_key()
    chain, chain_detail = tt.chain_state(lines, key)
    if chain == "broken":
        print(f"REFUSED: the ledger chain does not verify ({chain_detail})", file=sys.stderr)
        return 1
    if chain != "ok":
        print(f"ledger chain {chain}: {chain_detail}")

    if not any((m := tt.SCAN_RE.search(ln)) and m.group(1) == a.scan_id for ln in lines):
        print(f"REFUSED: scan_id {a.scan_id} is not in the ledger", file=sys.stderr)
        return 1
    if not unresolved_scan(lines, a.scan_id):
        print(f"REFUSED: scan_id {a.scan_id} has no unresolved count; nothing to reconcile",
              file=sys.stderr)
        return 1
    prior = known_count(lines, a.scan_id)
    if a.total_tests < prior:
        print(f"REFUSED: {a.total_tests} is below the {prior} already recorded for "
              f"{a.scan_id}; a repair may not lower the bar", file=sys.stderr)
        return 1

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    reason = " ".join(a.reason.split())
    body = f"{stamp} | TRIALS_RECONCILED total_tests={a.total_tests} scan_id={a.scan_id} | {reason}"
    signed = tt.sign_line(body, log, lines=lines)
    if a.dry_run:
        print(f"would append: {signed}")
        return 0
    with log.open("a", encoding="utf-8") as fh:
        fh.write(signed + "\n")
    # Advance the anchor with the row, exactly as tier3's log_run does: an
    # anchor that lagged its ledger could not tell a deleted newest row from a
    # fresh one.
    if tt.ledger_key() is not None:
        written = tt.read_lines(log)
        tt.write_anchor(sum(tt.total(log, lines=written)),
                        tt.last_sig(log, lines=written), path=log)
    legacy, logged = tt.total(log)
    print(f"appended reconciled row for {a.scan_id}: total_tests={a.total_tests}")
    print(f"trials now: {legacy + logged} (legacy={legacy} logged={logged})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
