# AGENTS.md — Zero-Trust Trader (shared contract for Claude Code, Codex, Copilot, Cursor)

`CLAUDE.md` starts with `@AGENTS.md` — this file is the single shared contract. Claude-only rules live below the import in `CLAUDE.md`.

## Project

Single FastAPI app (`main.py`, `app = FastAPI`, entrypoint `main:app`), Vercel project `youcisla-trade-bot`, root directory `v2-cloud`, Python 3.12. Frontend is one `index.html`. No build step.

## Commands

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt fastapi uvicorn
.venv/bin/python bot/strategies.py
# TestClient checks: / /api/status /api/strategies /api/decision (fail-closed) — see .github/workflows/v2-cloud-ci.yml
```

## Hard rules (enforced by hooks + CI + branch protection, not just this file)

- Demo / paper only. Never remove "Demo / Paper only" labels. Never claim profit or guaranteed wins. Keep "Not financial advice. You can lose money." visible.
- No live trading: no live broker order endpoint, no auto live orders, no unattended Real trading. Live = manual ticket only.
- No secrets in the repo. Env vars only. Never commit `.env`, keys, tokens, or CSV exports.
- Fail closed: missing AI keys = `not_run` = NO_TRADE. Unknown fundamentals = fail. Never invent data.
- No re-tuning on the same data. Self-evolution = champion-challenger, new pre-registered out-of-sample trial (≥50 signals). See `docs/architecture.md`.
- Push to `dev` only. Never merge to `main` yourself; open a PR for human review.
- Binary files: the GitHub push tool rejects binaries — inline SVG/CSS only.
