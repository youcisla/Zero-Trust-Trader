# ADR 0001 — One null seed, and runs identified by content

- **Status:** accepted (2026-12-04)
- **Context:** audit finding N1/N2 (`docs/audit-2026-12-04.md`)

## Decision

1. `tier3_deep.py --seed` accepts only `19`. Other values exit non-zero; they are
   never clamped.
2. A ledger row carries `spec_hash` (the verdict-bearing parameters) and
   `data_hash` (the Tier 2 artifact applied to), both computed by
   `strategy_spec.py`.
3. `trials_total.total()` groups rows by `scan_id + spec_hash + data_hash` when
   the hashes are present, and per `scan_id` merges with
   `max(bare, sum(hashed))`.

## Why

On one saved candidate at 1,000 permutations: seed 19 gives `p=0.060`, seed 25
gives `p=0.042`. Same bars, same trades, same statistic. A free seed is
uncounted multiple testing, and an optimizing caller finds it.

Run identity had the mirror problem: `scan_id` is caller-supplied, so a reused
id with different parameters counted once. Counting is what the Bonferroni bar
pays for, so the identity must be content-addressed.

## Consequences

- Seed experiments now require a new, counted run identity, which is the point.
- Rows written before this ADR have no hashes and count exactly as before.
- A crashed scan's `FAILED` row and its completed row for the same `scan_id`
  merge to one trial rather than two.
- Deriving the seed from data content (audit N1, step 2) would change every
  verdict and is deferred to a gate epoch: re-baseline once, count the
  re-evaluation, never rewrite `LEGACY_TRIALS`.
