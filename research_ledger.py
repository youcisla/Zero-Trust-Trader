"""Signed record of every research evaluation, not only the scheduled funnel.

The trials ledger prices hypotheses the funnel tested. A batch sweep, an
exit-policy A/B or a hand-run Time Machine also produces selection
information - it tells a human what to test next - and none of that used to
leave a record. This is that record: one HMAC-chained line per research run,
in research_history.log beside funnel_history.log (both gitignored).

It never runs on the scan path and never gates anything on its own. Counting
policy for promotion decisions is owned by docs/STRATEGY-PROMOTION.md.

    with trial_run("batch_backtest", spec={"argv": argv}) as run:
        run["result"] = {...}

    @research("edge_decay")
    def main(argv=None): ...
"""

from __future__ import annotations

import functools
import hashlib
import json
import os
import sys
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

import process_lock
import trials_total as tt

HERE = Path(__file__).resolve().parent
LOG = HERE / "research_history.log"
# Two writers must never read the same tail: both would sign the same prev and
# the chain would fork permanently. Same exclusive lock the engine uses, plus a
# thread mutex because the file lock is process-scoped and the same process can
# legitimately run two writers (a test, a notebook).
LOCK_NAME = "research_history.lock"
_THREAD_LOCK = threading.Lock()
# Derived view the dashboard can read without parsing the whole log. Regenerated
# on every append; never the record itself.
SUMMARY = HERE / "research_summary.json"
# How research trials enter promotion decisions. Changing it is a policy change
# recorded in docs/STRATEGY-PROMOTION.md, not a code tweak.
POLICY_VERSION = 1


def _digest(obj) -> str | None:
    if obj is None:
        return None
    body = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(body.encode()).hexdigest()[:32]


def _append(rec: dict, path: Path | None = None) -> None:
    log = path or LOG
    lock = log.parent / LOCK_NAME
    with _THREAD_LOCK:
        if not process_lock.acquire(lock, 30):
            raise RuntimeError("research ledger is locked by another writer")
        try:
            body = json.dumps(rec, sort_keys=True, separators=(",", ":"), default=str)
            with log.open("a", encoding="utf-8") as fh:
                fh.write(tt.sign_line(body, log) + "\n")
        finally:
            process_lock.release(lock)
    if log == LOG:
        _write_summary(log)


def _write_summary(log: Path | None = None) -> None:
    """Publish the derived counts beside the log; never fail the tool on it.

    The summary follows the log's directory, so a caller (or a test) that
    redirects the ledger cannot accidentally rewrite the real tree's summary.
    """
    log = log or LOG
    out = log.parent / SUMMARY.name
    try:
        info = summary(log)
        info["policy_version"] = POLICY_VERSION
        tmp = out.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(info, sort_keys=True) + "\n", encoding="utf-8")
        os.replace(tmp, out)
    except (OSError, ValueError):
        pass


@contextmanager
def trial_run(tool: str, spec: dict | None = None, data: dict | None = None,
              promotion: bool = False, path: Path | None = None):
    """Record one research run; a crash is recorded as failed, then re-raised.

    A caller may mark the run failed itself (``run["status"] = "failed"``) - a
    tool that returns 1 has not produced a usable result. A usage error
    (argparse ``SystemExit``) is not a research run and leaves no row.
    """
    rec = {
        "utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tool": tool,
        "spec_hash": _digest(spec or {}),
        "data_hash": _digest(data),
        "result_sha256": None,
        "promotion": promotion,
        "status": None,
    }
    try:
        yield rec
    except SystemExit:
        rec["_skip"] = True
        raise
    except BaseException:
        rec["status"] = "failed"
        raise
    else:
        if rec["status"] is None:
            rec["status"] = "ok"
        rec["result_sha256"] = _digest(rec.pop("result", None))
    finally:
        if not rec.pop("_skip", False):
            _append(rec, path)


def research(tool: str, promotion: bool = False):
    """Decorator form: a research entry point's every call leaves a record."""
    def deco(fn):
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            spec = {"args": list(args), "kwargs": kwargs, "argv": sys.argv[1:]}
            with trial_run(tool, spec=spec, promotion=promotion) as run:
                out = fn(*args, **kwargs)
                run["result"] = out
                if isinstance(out, int) and out != 0:
                    run["status"] = "failed"
                return out
        return wrapper
    return deco


def records(path: Path | None = None) -> list[dict]:
    log = path or LOG
    if not log.exists():
        return []
    out = []
    for line in log.read_text(encoding="utf-8", errors="replace").splitlines():
        body = line.rsplit(tt.SIG_PREFIX, 1)[0] if tt.SIG_PREFIX in line else line
        try:
            rec = json.loads(body)
        except ValueError:
            raise ValueError("research ledger contains an unreadable row")
        if not isinstance(rec, dict) or "tool" not in rec:
            raise ValueError("research ledger contains an unreadable row")
        out.append(rec)
    return out


def verify(path: Path | None = None, key: bytes | None = None) -> tuple[str, str]:
    """("ok" | "unsigned" | "broken" | "empty", detail) for the chain."""
    log = path or LOG
    k = key if key is not None else tt.ledger_key()
    if not log.exists():
        return "empty", "no research log yet"
    lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
    signed = [(i, ln) for i, ln in enumerate(lines, 1) if tt.SIG_PREFIX in ln]
    if not signed:
        return "unsigned", "no signed rows"
    if k is None:
        return "unsigned", f"{len(signed)} signed rows, but no key to verify them"
    prev = "genesis"
    for lineno, line in signed:
        body, sig = line.rsplit(tt.SIG_PREFIX, 1)
        if tt.line_sig(k, prev, body) != sig.strip():
            return "broken", f"chain breaks at line {lineno}"
        prev = sig.strip()
    return "ok", f"{len(signed)} signed rows, chain intact"


def summary(path: Path | None = None) -> dict:
    recs = records(path)
    state, detail = verify(path)
    return {"records": len(recs),
            "promoted": sum(1 for r in recs if r.get("promotion")),
            "failed": sum(1 for r in recs if r.get("status") == "failed"),
            "chain": state, "detail": detail, "policy_version": POLICY_VERSION}


if __name__ == "__main__":
    info = summary()
    print(f"research runs {info['records']}  promoted {info['promoted']}  "
          f"failed {info['failed']}")
    print(f"# chain={info['chain']} {info['detail']}")
