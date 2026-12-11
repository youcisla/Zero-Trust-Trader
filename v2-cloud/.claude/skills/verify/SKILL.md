---
name: verify
description: Run the Zero-Trust Trader v4 verification checks before a commit — compile, strategy ranking, and FastAPI TestClient checks (all routes 200, decision fail-closed, bad strategy rejected).
---
Run, from `v2-cloud/`:
1. `python -m py_compile main.py bot/*.py`
2. `python bot/strategies.py` — ranking must print, default must be the highest-ranked strategy.
3. FastAPI TestClient: GET `/`, `/api/scan`, `/api/status`, `/api/strategies`, `/api/strategy`, `/api/agents`, `/api/connect?action=status`, `/api/decision?ticker=USO` — all 200. POST `/api/strategy` with an unknown id must be 400.
4. Confirm: no live trading endpoint, no secret in the diff, "Demo / Paper only" labels intact, no profit promise in UI/README/docs.
If any check fails, do not commit.
