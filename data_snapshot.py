"""Fingerprint of the bars a deep test actually read.

Phase 1 hashes the Tier 2 artifact; that does not prove which bars the terminal
served. This records a content hash of the OHLC and timestamps for every
analysis, so a result can be tied to the exact series and a replay can be
checked against it without storing the private data itself.

Phase 2 scope: fingerprint only. Persisting raw bars and tick windows to a
private snapshot directory is a later step; this is the identity, not the copy.
"""

from __future__ import annotations

import hashlib

import numpy as np


def bars_fingerprint(bars: dict) -> dict:
    """sha256 over the OHLC arrays and timestamps, plus the facts that bound them.

    fetch() hands back strided column views (``arr[:, 4]``), and a memoryview of
    those cannot be cast to bytes - so each array is made C-contiguous first.
    """
    digest = hashlib.sha256()
    for key in ("o", "h", "l", "c", "t"):
        if key in bars:
            digest.update(key.encode())
            digest.update(np.ascontiguousarray(bars[key]).tobytes())
    times = bars.get("t")
    return {
        "bars_sha256": digest.hexdigest()[:32],
        "bars": int(len(bars.get("c", []))),
        "first_t": int(times[0]) if times is not None and len(times) else None,
        "last_t": int(times[-1]) if times is not None and len(times) else None,
    }
