"""Publish and verify a signed statement about funnel_history.log, off this box.

ledger_head.json sits beside the ledger it protects: a process that can rewrite
both can roll the count back and the on-machine check will agree
(docs/audit-2026-12-04.md, N6). This writes a small signed statement (count,
chain tail, chain state, timestamp) that the operator copies or syncs to a
second failure domain, and verifies the live ledger against it.

    python tools/anchor_ledger.py emit --out anchor.json [--publish DIR]
    python tools/anchor_ledger.py verify --anchor anchor.json

Read-only on the ledger. Never places anything. exit 1 on a detected rollback,
truncation or edit; 2 when either side cannot be read.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import trials_total as tt  # noqa: E402

DEFAULT_OUT = ROOT / "anchor_statement.json"


def _sig(key: bytes, rec: dict) -> str:
    # rows is signed too: deleting an unsigned FAILED row leaves count, tail and
    # chain unchanged, and that is exactly the edit this statement must catch.
    body = f"anchor|{rec['count']}|{rec['signed_tail']}|{rec['chain']}|{rec['rows']}"
    return hmac.new(key, body.encode(), hashlib.sha256).hexdigest()


def build(log: Path | None = None, key: bytes | None = None) -> dict:
    log = log or tt.LOG
    k = key if key is not None else tt.ledger_key()
    lines = tt.read_lines(log)
    state, detail = tt.verify(log, key=k, bootstrap=False)
    rec = {"count": sum(tt.total(log, lines=lines)),
           "signed_tail": tt.last_sig(log, lines=lines),
           "chain": state, "detail": detail,
           "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "rows": len(lines)}
    if k is not None:
        rec["sig"] = _sig(k, rec)
    return rec


def verify(anchor: Path, log: Path | None = None, key: bytes | None = None) -> tuple[str, str]:
    """("ok" | "unsigned" | "rollback" | "truncated" | "broken" | "unreadable")."""
    log = log or tt.LOG
    k = key if key is not None else tt.ledger_key()
    try:
        rec = json.loads(Path(anchor).read_text(encoding="utf-8"))
        int(rec["count"])
        str(rec["signed_tail"])
        str(rec["chain"])
        int(rec["rows"])
    except (OSError, ValueError, KeyError, TypeError) as exc:
        return "unreadable", f"anchor statement: {exc}"
    if k is not None:
        if "sig" not in rec:
            return "unsigned", "anchor statement carries no signature"
        if not hmac.compare_digest(_sig(k, rec), str(rec["sig"])):
            return "broken", "anchor statement signature does not verify"
    # A statement that itself recorded an unverifiable chain cannot certify one.
    if rec["chain"] != "ok":
        return str(rec["chain"]), f"anchored chain state was {rec['chain']}"
    state, detail = tt.verify(log, key=k, bootstrap=False)
    if state in ("broken", "truncated", "rollback"):
        return state, f"local ledger: {detail}"
    lines = tt.read_lines(log)
    if len(lines) < int(rec.get("rows", 0)):
        return "truncated", f"{len(lines)} rows, anchored {rec.get('rows')}"
    count = sum(tt.total(log, lines=lines))
    tail = tt.last_sig(log, lines=lines)
    if count < int(rec["count"]):
        return "rollback", f"count {count} below the anchored {rec['count']}"
    sigs = {ln.rsplit(tt.SIG_PREFIX, 1)[1].strip()
            for ln in lines if tt.SIG_PREFIX in ln}
    if rec["signed_tail"] not in sigs and rec["signed_tail"] != "genesis":
        return "truncated", "the anchored chain tail is gone from the ledger"
    if count == int(rec["count"]) and tail != rec["signed_tail"]:
        return "truncated", "same count, different chain tail"
    if k is None:
        return "unsigned", "no ledger key: the statement cannot be checked"
    return "ok", f"count {count} >= anchored {rec['count']}, tail present"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("emit")
    e.add_argument("--out", default=str(DEFAULT_OUT))
    e.add_argument("--publish", default=None,
                   help="directory in another failure domain to copy the statement into")
    v = sub.add_parser("verify")
    v.add_argument("--anchor", default=str(DEFAULT_OUT))
    a = ap.parse_args(argv)

    if a.cmd == "emit":
        rec = build()
        out = Path(a.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(rec, sort_keys=True) + "\n", encoding="utf-8")
        print(f"anchor: count={rec['count']} chain={rec['chain']} -> {a.out}")
        if a.publish:
            dest = Path(a.publish) / Path(a.out).name
            if dest.resolve() == out.resolve():
                print("--publish must be a different file from --out")
                return 2
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(a.out, dest)
            print(f"published: {dest}")
        return 0

    state, detail = verify(Path(a.anchor))
    print(f"anchor verify: {state} — {detail}")
    return 0 if state == "ok" else (2 if state == "unreadable" else 1)


if __name__ == "__main__":
    raise SystemExit(main())
