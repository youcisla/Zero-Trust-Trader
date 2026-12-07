"""Run local regression tests without a real terminal or external sockets."""

from __future__ import annotations

import argparse
import socket
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tests"), str(ROOT)]
from _mt5stub import install


def _escape(text: str) -> str:
    """The workflow-command escaping GitHub requires (%, CR, LF)."""
    return text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def error_annotations(result) -> list[str]:
    """One GitHub `::error::` line per failed test.

    CI logs need a token to download, but annotations are readable without one;
    without this a Linux-only failure is just "exit code 1" from the outside.
    """
    lines = []
    for test, trace in result.failures + result.errors:
        body = [ln for ln in trace.strip().splitlines() if ln.strip()]
        lines.append(f"::error title={_escape(test.id())}::"
                     f"{_escape(body[-1] if body else 'failed')}")
    return lines


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--annotate", action="store_true",
                    help="emit GitHub ::error:: lines for each failed test")
    a = ap.parse_args(argv)
    install()
    original_connect = socket.socket.connect

    def local_connect(sock, address):
        if isinstance(address, tuple) and address[0] not in ("127.0.0.1", "localhost", "::1"):
            raise RuntimeError("tests refuse external socket connections")
        return original_connect(sock, address)

    socket.socket.connect = local_connect
    try:
        suite = unittest.defaultTestLoader.discover(str(ROOT / "tests"))
        result = unittest.TextTestRunner(verbosity=2).run(suite)
        if a.annotate:
            for line in error_annotations(result):
                print(line)
        return 0 if result.wasSuccessful() else 1
    finally:
        socket.socket.connect = original_connect


if __name__ == "__main__":
    raise SystemExit(main())
