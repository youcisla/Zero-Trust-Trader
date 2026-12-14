# Sprint 7 QUANT — persisted trial registry, anytime-valid Promote, paired ablation

Effective model: Muse Spark (owner-approved latest-top-model-available;
Wonder compliance UNVERIFIED/NON-COMPLIANT, see README model policy).
Methodology only. **No edge claim**: n=0 resolved outcomes, cost schedule
unverified, research mode, paper only, `live_trading_enabled: false`.
Nothing in this slice is wired into routes/UI/ledger — coordinator owns
integration (checklist at the end). Findings touched: QUANT-07/10/12/13/
14/15 (all remain partial; this slice advances the harness, it does not
close them and moves no score by itself).

## 1. Persisted trial registry (`src/lib/trial-registry-store.ts`)

Before: `evidence-bar.ts` registry was pure/caller-persisted. A caller
could persist it, drop an embarrassing trial, and present the rest —
multiplicity undercounted (QUANT-13), the exact failure the registry
exists to prevent.

Design:

- **Append-only hash-chained envelope** (`ztt-trial-registry` v1):
  entries `{seq, prevHash, entryHash, record}` with
  `entryHash = SHA-256(prevHash || canonical{seq, record})`, envelope
  `{count, headHash}`. Dropping, reordering, editing or truncating any
  entry breaks verification on decode.
- **Full re-derivation on every load**: entries replay through
  `registerTrial` and must reproduce stored records byte-for-byte
  (canonical form), so forged eligibility/hashes fail closed on top of
  chain tampering.
- **One Redis key, atomic CAS append**: whole envelope under
  `ztt:trial-registry:v1` in the existing Upstash/KV (same env pairs as
  the ledger via `resolveLedgerStoreConfig`). A Lua script SETs the new
  envelope only if the current value is byte-identical to what the
  writer loaded; concurrent writers conflict, reload and retry (≤5),
  so neither trial is lost. One key beats list+head-pointer, which can
  tear. Registry is bounded ≤10,000 trials / 8M chars encoded.
- **Idempotent append**: identical re-append (same id/config/window/
  universe/registeredAt) returns `duplicate: true` — safe retry after
  an ambiguous timeout, reconciled by trial id. Same id, different
  content throws.
- **Fail closed**: corrupt durable value throws on load/append and is
  never overwritten or reset to empty (resetting would erase
  multiplicity). No durable env pair ⇒ per-instance memory,
  `health().durable=false`, half-pair config error surfaced; Promote
  refuses ephemeral registries.
- **Honest limit**: a hash chain proves no edit *after* a head hash was
  observed. Backdating a whole fabricated log is only detectable if
  head hashes are anchored outside the store — export/backup and an
  owner-visible status field are integration requirements, not done here.

### Neon vs Redis (evaluation only — no purchase/migration without owner)

| | Redis envelope (this slice) | Neon Postgres |
|---|---|---|
| Provisioning | Already the ledger/risk path; same env pairs, no new vendor | New vendor/account, connection string, pooling decisions |
| Atomicity | Lua CAS on one key; adequate at registry scale | Transactions, unique constraints, append-only table + triggers |
| Audit/query | Whole-log load + replay; fine ≤10k trials | SQL audit, per-family queries, PITR backups |
| Risks | Envelope rewrite per append (small); no server-side append-only enforcement — a token holder can SET a fabricated log (head-hash anchoring mitigates) | Migration + dual-write risk; serverless connection limits; another secret to manage |

Recommendation: **stay on Redis for v1** — it removes the
caller-persisted hole with zero new provisioning. Revisit Neon when
any of: registry approaches the size bound, per-user registries arrive,
or audit needs server-side append-only enforcement. That is an owner
decision with cost attached; not taken here.

## 2. Anytime-valid Promote (`src/lib/anytime-valid.ts`)

Before: `evolutionCheck` (`src/lib/agents.ts`) promoted at n≥50 with
net>0. Checked as outcomes resolve, that is optional stopping: the
false-promotion rate is far above nominal, and n=50 detects only
~0.40R at sd 1R. It is unsafe if wired (QUANT-15) and should be
deprecated in favour of this rule at integration.

Method: betting e-process (Waudby-Smith & Ramdas / GRAPA-style plug-in
lambda, predictable, capped so wealth never absorbs at zero) on
outcomes bounded by a **pre-registered** `anytime_valid_bound_r` in the
trial config, which must also declare `promote_rule_id` and
`champion_id`. By Ville's inequality, P(sup wealth ≥ 1/α) ≤ α under
the null at *every* stopping time — peeking after each outcome does
not inflate error. Alpha is Bonferroni-split over registry multiplicity
(universe screened × family trials), so trying many challengers is
charged for.

`evaluatePromotion` never throws; champion stays unless **all** pass:
registry valid + challenger claim-eligible + registry durable, promote
rule pre-registered, non-overlapping outcomes in resolution order
(overlap breaks the conditional-mean null), n≥50 policy floor
(descriptive, not powered), attrition accounted (lost=0, unresolved
≤10%), primary horizon/benchmark, verified cost basis, outcomes inside
the bound (rejected, never clipped), observed mean ≥0.05R materiality,
anytime p ≤ adjusted alpha. Result always carries
`claimAllowed: false, liveTradingAllowed: false`: promotion is a
paper champion swap subject to owner/G6, **not** an edge claim — the
frozen evidence bar (n=2,369, one trial over the 877 screen) still
governs claims.

Honest scale (constructed alternating patterns, α=0.05/877, bound 3R):
mean 0.2R/sd 0.8R crosses at n=433; mean 0.1R/sd 1R crosses at
n=2,379 — about the fixed-n evidence bar, i.e. anytime validity costs
little when an effect is real, and there is no shortcut around
collecting ~2.4k independent outcomes for a plausible 0.1R edge.
Bound choice matters and must be pre-registered: a loose bound slows
wealth growth; a tight bound rejects legitimate tail outcomes.

## 3. Paired ablation harness (`src/lib/ablation.ts`)

Before: ledger ablation compared BUY-cohort means over different
denominators per arm (gates-only trades more than gates+LLM), confounding
selection with veto quality (QUANT-07/10).

Estimand here: per-decision contribution difference (treatment −
control) in R over one declared cohort (e.g. all deterministic passers —
explicitly conditional, since AI votes only run there). NO_TRADE
contributes exactly 0R, so a veto scores +1R for a loss avoided and −1R
for a winner blocked, over the same denominator. Paired differences
feed the e-process; alpha splits over declared comparisons × external
multiplicity (pass registry tests). Unresolved arm values exclude the
row from that comparison and are counted, never imputed. NO_TRADE with
non-zero contribution, duplicate ids, undeclared arms and out-of-bound
contributions throw. Descriptive arm stats (including the old
mean-when-traded, labelled do-not-compare) are reported alongside.
`claimAllowed: false` always; `rejectsNull` is one input to the
evidence bar/Promote, not a claim. The harness cannot verify arms were
pre-registered — that belongs in the trial config at integration.

## Tests

`scripts/quant-sprint7.test.ts` (21 tests): hand-checked first e-process
factor, null stream, crossing-survives-losses, bound rejection; Promote
pass/prefix-at-crossing/fail-closed matrix/multiplicity/malformed;
registry chain round-trip + drop/edit/reorder/truncate/extra-key/version
tampering, memory idempotency, fake-Redis CAS conflict losing no trial,
ambiguous-write reconciliation, corrupt-value refusal, env-pair
selection; ablation paired estimand, attrition counting, alpha
splitting, malformed rows. Fixtures are constructed; nothing asserts a
strategy result.

## Integration checklist (coordinator / other slices — not done here)

1. Operator-only trial-registration route on `getTrialRegistryStore()`;
   surface `headHash` + count in status/evidence for external anchoring;
   include the encoded log in ledger backup/export.
2. Deprecate `evolutionCheck` in favour of `evaluatePromotion`; never
   wire the n≥50/net>0 rule.
3. Ledger evidence summary: feed resolved rows into `evaluateAblation`
   (contribution 0R for NO_TRADE arms) and label the legacy cohort
   means descriptive-only; pass registry multiplicity as `externalTests`.
4. Pre-register the first real trial (config incl. promote fields,
   ablation arms/comparisons, bound) **before** its window starts;
   until then every evaluation is research mode.
5. Owner blockers unchanged: Upstash/KV + `CRON_SECRET` +
   `OWNER_ETORO_SUB`, eToro scope narrowing/rotation, cost-schedule
   verification, legal REG-01/03/04. G2/G3 not passed, G4
   BLOCKED_PENDING_OBSERVATION.
