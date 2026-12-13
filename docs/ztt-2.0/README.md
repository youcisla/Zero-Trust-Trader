# ZTT 2.0 — mission, scorecard, gates

## Mission summary (sections 1–31)

Zero-Trust Trader 2.0 turns the live Next.js app (Real eToro read-only by
default, Demo optional, paper trading only, `live_trading_enabled: false`)
into an evidence-first research product: scan the whole catalogue, decide
with deterministic gates plus a Risk veto, let DeepSeek and Jev vote only,
record every decision including NO_TRADE, and prove or disprove any edge
from the measurement ledger instead of asserting one. No live orders, no
leverage, no transfers, no purchases, no credential exposure. UI work runs
unslop. Sections 25–31 govern delivery: frozen scorecard rubric, gates
G0–G6, and **no merge to production** — PR + Preview verification, then stop
ready-for-owner-approval.

**Exact missing range note:** the owner's original mission paste was
truncated inside section 25; the continuation supplied sections 25–31.
Sections 1–24 are therefore summarised here from the audit brief and the
repo's own docs, not quoted verbatim — if the original text differs, this
summary must be corrected against it, not the other way round.

## Inventory (baseline, PR #26 `a10b8b42`)

Pages `/`, `/markets`, `/decide/[symbol]`, `/portfolio`, `/evidence`,
`/risk`, `/login` (+ `/privacy`, `/terms`, `/mentions-legales` drafts added
in this sprint). API routes under `src/app/api/` (decision, scan, universe,
history, news, status, connect, risk, paper-trades, activity, strategy,
agents, ledger + evidence/export/mark-outcomes, etoro/health, stream).
Domain logic in `src/lib/`. Universe: **877 symbols** (forex 97, crypto 167,
companies 444, ETFs 109, indices 28, commodities 24, bonds 8) —
`/api/universe` counts are authoritative. Baseline tests 73/73.

## Scorecard (frozen rubric — do not re-weight to flatter a release)

Each dimension 0–5: 0 absent, 1 claimed, 2 implemented untested,
3 implemented + regression test, 4 verified on Preview, 5 verified in
production over time. Baseline = PR #26. Current = this sprint (Preview
verification pending owner review). Target = G6.

| Dimension | Baseline | Current | Target |
|---|---|---|---|
| Safety / fail-closed | 3 | 4 | 5 |
| Risk-state durability | 1 | 3 | 5 |
| AI verdict validation | 2 | 4 | 4 |
| Evidence integrity (ledger) | 3 | 4 | 5 |
| Finance/cost truth | 3 | 4 | 4 |
| Scan/quant honesty | 2 | 3 | 4 |
| Security / authorization | 2 | 3 | 4 |
| Automations | 1 | 3 | 4 |
| UI provenance / a11y | 3 | 3 | 4 |
| Docs / regulatory readiness | 1 | 2 | 4 |
| Tests | 3 | 4 | 4 |

## Gates G0–G6

- **G0 Safety boundary** — no live-order path, paper only, votes only. PASS (unchanged, re-verified by grep + tests).
- **G1 Critical/high fixes with regression tests** — this sprint. PASS locally; Preview pending.
- **G2 Durable state provisioned** — Upstash/KV + `CRON_SECRET` + `OWNER_ETORO_SUB` set by owner in Vercel. BLOCKED on owner (code ready; BUY fail-closed until then unless ephemeral research explicitly allowed).
- **G3 Independent review** — separate step after this sprint. PENDING.
- **G4 Preview verification** — Vercel Preview Ready + route/status checks. PENDING PR.
- **G5 Owner approval to merge** — explicit yes required. NOT REQUESTED yet; do not merge.
- **G6 Production verification + evidence accumulation** — after merge only; n≥50 resolved before any lift/calibration claim.

## Task graph (next, in order)

1. Owner: provision Upstash/KV, `CRON_SECRET`, `OWNER_ETORO_SUB`; narrow eToro scopes to read-only and rotate secret (SEC-03, owner portal action).
2. Independent review of this PR; fix blockers.
3. Owner merge decision (G5). Then verify production risk durability + cron marking.
4. Deferred findings by severity — see `findings-register.md` (structured AI output, provider retries/circuit-breaker, per-user state or Postgres, backup/restore, CI/SBOM when `workflows` permission exists, legal review REG-01/03/04/06/08).
5. Evidence accumulation; no edge claim before the pre-registered bar.

## Execution state (resume point)

Sprint implemented on staging `~/workspace/ztt-next` from main `a10b8b42`;
open PRs at start: #27 (client-error fix, rebased on main) and stale #25.
This work branches from latest main, opens its own PR, verifies Preview,
and stops — **no merge**. If resuming: check the PR, Preview status, and
`findings-register.md` statuses before touching code.
