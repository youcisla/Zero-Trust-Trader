# Financial invariants + threat model

## Invariants (must never break; each has a test or a gate)

1. No live broker order endpoint; `live_trading_enabled: false` is hardcoded, not env-flippable.
2. Real eToro access is read-only; Demo optional; paper places no real orders.
3. DeepSeek/Jev are votes only — neither approves, sizes or places anything; missing/invalid vote = NO_TRADE.
4. Every applicable gate must pass for BUY; Risk veto cannot be overridden.
5. Kill-switch/limits: durable when storage is configured; unknown state fails closed; non-durable state blocks BUY unless ephemeral paper research is explicitly allowed.
6. An unrecorded BUY is not allowed: ledger write failure downgrades BUY to NO_TRADE.
7. Unknown cost/currency/fundamentals/news = fail, never invented; missing numbers render "—", never 0.
8. Money is whole cents at the paper ticket; cost gate uses unrounded bps; Jev floor ∈ [0.55, 1].
9. Evidence claims need the pre-registered n; BUY-cohort restriction is labelled wherever cohort numbers appear.
10. Secrets never in repo/chat/logs; status endpoints expose booleans only.

## Threat model (summary)

Assets: eToro token + client secret, `APP_SECRET`, AI provider keys (spend),
`CRON_SECRET`, durable-store token, risk configuration, ledger/paper
evidence integrity, owner portfolio privacy, Vercel quota.
Actors: anonymous visitor, any eToro account holder, owner, cross-site
attacker, malicious upstream (Yahoo/RSS/SEC/AI providers), supply chain.
Boundaries: browser↔API (session cookie, Origin check, rate limits),
API↔providers (untrusted headlines/data, validated AI verdicts),
API↔durable store (atomic Lua append, fail-closed risk load).
Top residual risks: eToro scopes still over-granted in the portal (owner
action SEC-03), single-operator assumption until `OWNER_ETORO_SUB` is set,
per-instance rate limits/spend guard (brakes, not boundaries), provider
terms/licensing for Yahoo/RSS redistribution (REG-03/04, legal review).
