---
paths: ["v2-cloud/**"]
---
# Trading safety (applies to every file under v2-cloud/)

- Demo / paper only. Never remove the labels. Never promise profit.
- No live broker order endpoint, no auto live orders, no unattended Real trading.
- No secrets in files, prompts, commits, or logs.
- Fail closed: missing keys = not_run = NO_TRADE. Unknown = fail. Never invent numbers.
- No re-tuning on the same data. Champion-challenger, new pre-registered trial (>=50 signals).
- Push to `dev` only. PR + human review before `main`.
