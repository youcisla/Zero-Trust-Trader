# FORWARD-0001 - pre-registered forward test

**Machine-readable spec:** [`FORWARD-0001.json`](FORWARD-0001.json) - the frozen
parameters, the power analysis and the decision rules.
**Spec hash (sha256, 32 hex):** `125fa1756ca463e40594541fbe4a631a`
**Verify:** `python tools/forward_check.py`

This is the forward-evidence protocol the 2026-12-04 audit asks for
(`docs/audit-2026-12-04.md`, N4 and Phase 4) and the one the last review said a
professional would start before adding anything else. It is written *before* the
first signal, which is the only thing that makes it evidence.

---

## The question

> Does the Tier 3 shortlist have positive net mean R on bars it has never seen?

One question, one primary metric (mean R per closed shadow trade, after the
spread), one test. Everything else is descriptive.

## Why the shortlist, and not only the survivors

The final gate is the thing being demonstrated, so the instinct is to forward-test
only survivors. That test cannot be powered: at the current cumulative bar
(≈5.18 over 221,546 trials) the expected number of survivors is approximately
zero, so "n = 1,613" would be a promise with no arrival rate behind it. The
shortlist - the candidates Tier 3 actually deep-tests, with a proposed side -
arrives at about five per scan, and it is still selected (the best of the matrix),
so it is the right thing to ask first: *does the selection have any forward edge
at all?* If it does, a survivor-level test is the next pre-registration. If it
does not, the families are retired and the gate never mattered.

Survivors are still recorded, descriptively. No claim is made from them until
their own sample reaches the same `n_min`.

## The frozen spec

Everything that can change a verdict is in `FORWARD-0001.json` and hashed:
timeframe, session matrix, family parameters, ATR definition and stop multiple,
horizon, session close, exit configuration, permutation count, seed, correlation
cap, shortlist size, cost-model version, universe rule, entry rule, overlap rule,
primary metric, alpha, power, `n_min`, duration, SLOs and the retirement rule.

The hash rule, stated so anyone can recompute it: sha256 of
`strategy_spec.canonical(spec)` with the `spec_hash` field removed, first 32 hex.
`python tools/forward_check.py` does exactly that and also refuses a spec that is
missing a required field or an empty retirement rule.

## Sample size

Measured, not assumed: the pooled sample standard deviation of R over 1,339
Donchian shadow trades on EURUSD, XAUUSD and BTCUSD is **σ = 1.615** (2026-12-07,
the live exit policy, spread charged). With a minimum edge worth detecting of
**μ = 0.10 R**, one-sided α = 0.05:

| Power | Trades needed |
| --- | --- |
| 80% | **1,613** |
| 90% | 2,234 |

At the shortlist's upper bound of five candidates per scan and 48 in-window
scans, 1,613 trades is about a week; at 50 eligible trades a day it is about a
month. **Maximum duration: 90 days**, which is a stop, not a target.

## The shadow protocol

No order is placed, ever. For each Tier 3 candidate with a proposed side the
protocol records a hypothetical fill and follows it with the supervisor's own
exit rules:

- **entry**: the quote at signal time - ask for a long, bid for a short - as
  the deep test published it;
- **stop**: entry ∓ 1.5 × ATR14 at the signal bar;
- **exit**: `position_manager.next_stop` (trail, break-even), the 17:00 UTC
  session close, or the 32-bar horizon - the live policy, not a fixed target;
- **overlap**: at most one open shadow trade per symbol. A second signal on a
  busy symbol is not a second observation, so it is not recorded as one.

Each event is one line of `docs/forward/signals-0001.jsonl` with the fields in the
spec. `record` appends an `open` event carrying the signal time, the entry bar
timestamp the scan evaluated, scan id, symbol, family, side, entry, spread, stop,
risk, ATR, z, t, permutation p, the corrected bar and cumulative trials at the
time. `settle` later appends a `close` event under the same `signal_id` with the
exit time, reason, price and R. No account number, server name, ticket or order
id - none of those exist in a shadow.

## Monitoring and decision

- **One interim look**, at `n_min / 2`, for futility only: stop if the one-sided
  95% upper bound on mean R is below zero. No efficacy claim is made there.
- **One final test** at `n_min`: a one-sided t test of mean R > 0 at α = 0.05.
  No peeking between looks.
- **Success** requires the lower 95% bound above zero, the realized cost surface
  inside the model, and no unresolved severity-1 incident. Even then it promotes
  only to a pre-registered survivor-level test; any execution decision still
  needs the human `APPROVED` and the bridge consent.
- **Retirement**: a failed primary test retires the strategy search, keeps the
  machinery as the demonstrator, and publishes the negative result. No parameter
  sweep on the same record afterwards. A 90-day limit with too few trades is
  *undetermined*, never a promotion.

## Before the first signal

1. **External timestamp.** The signed tag `forward-0001` (SSH/ED25519) covers the
   commit that publishes this spec, and `FORWARD-0001.json.ots` is an
   OpenTimestamps proof of the file (three calendar attestations, pending Bitcoin
   confirmation - upgrade it with `ots upgrade` later).
2. The spec must stay committed and tagged; the tag is the start line.

The logger exists: `forward_log.py record` appends an open event per candidate and
`settle` closes it with the supervisor exit policy (tests in
`tests/test_forward_log*.py`). The log is live - `python forward_log.py status`
prints the current record.

## Verifying the pre-registration

```bash
git -c gpg.ssh.allowedSignersFile=docs/forward/allowed_signers tag -v forward-0001
```

This prints a good SSH signature for the key published in
`docs/forward/allowed_signers` (ED25519, fingerprint
`SHA256:hW1LGX8+dMUBmI+NeIp8bQar8KAEmLvO+2typV5hS5w`). A good signature proves
the tag was made by that key, not *when* it was published - that needs the
remote ref history or the OTS proof, and the OTS proof is a calendar
attestation until it is upgraded to the Bitcoin one. Confirm the fingerprint
through a channel you trust before trusting the key.

## Running it

`run_forward.cmd` records the newest scan artifact and settles whatever has
finished. Settlement takes `funnel.lock` and refuses while a scan owns the
terminal, so the two never read bars at once.

Registering it is a human step - it changes this machine's scheduler, which this
tree never does as a side effect. From the execution directory:

```powershell
schtasks /create /tn HermesMT5ForwardLog /sc minute /mo 15 /tr "<this tree>\run_forward.cmd"
```

Until that task exists, signals accumulate only when someone runs
`python forward_log.py record` by hand.

## Limits, stated

- σ comes from three symbols, one family (Donchian), one day of bars. A wider
  sample would change `n_min`, which is why it is declared here rather than
  discovered later.
- Shadow fills are hypothetical: the entry is the recorded quote (ask for a
  long, bid for a short), not a fill. This is why the cost model is part of the
  decision rule.
- The shortlist is not the survivor set. A positive result here says the
  selection has forward edge, not that the final gate does.
- Overlapping signals are only partly removed by the one-per-symbol rule; the
  final analysis should report the stationary-bootstrap interval beside the
  parametric one.

## Known deviations, recorded not repaired (2026-12-07)

An independent review of this protocol found the following. None changes the
frozen `FORWARD-0001.json`, and none is repaired quietly: a change to any of
them is a prospective amendment the owner must authorize, and old rows must stay
distinguishable from new ones.

1. **Settlement timing.** `settle` starts at the bar after `bar_t`, but the entry
   quote is sampled by the analysis that runs after that bar closed. A stop can
   be credited to movement inside a bar that was already forming when the quote
   was taken.
2. **`signal_utc` is the artifact write time**, not the quote time - the quote's
   own timestamp is not recorded anywhere in the artifact.
3. **`exit_utc` is the settlement-processing time**, not the exit bar's time, so
   holding periods cannot be reconstructed from the log.
4. **Independence.** The final one-sided t test assumes independent trades;
   correlated symbols and repeated scans of the same symbols only partly satisfy
   that, so the nominal interval is optimistic. A dependence-aware diagnostic
   belongs beside it, never instead of it.
5. **Power input.** `n_min = 1613` uses sigma from three symbols, one family and
   one day (`statistics.sigma_source`).
6. **The 17:00 UTC session close is a weekday clock rule**, not an exchange
   calendar: no holidays and no early closes.
7. **Retrospective admission.** A candidate skipped because its symbol had an
   open shadow trade can be recorded later from the same artifact once that
   trade closes. There is no persisted per-candidate decision, and `exit_utc`
   cannot establish historical non-overlap because it is processing time.
8. **Capture completeness.** The recorder reads only the latest
   `tier3_results.json`: a scan overwritten between runs is lost, and nothing
   records which scans were captured, so the denominator is not durable.
9. **The analysis is not yet defined.** How settled events are extracted from
   the mixed open/close log, how censored trades at the 90-day cutoff are
   treated, the exact rounding of the half-sample look, and the
   dependence-aware diagnostics all have to be specified and reviewed before
   the registered test is computed. `tools/bootstrap_ci.py` cannot read the
   mixed log as it stands.
10. **Fill realism.** A stop fills at the stop price even when a bar gaps
    through it, and commission, swap and slippage are zero in the frozen cost
    model. The realized-cost condition in the success rule cannot be
    established without demo fills (TCA); absent fills are *unknown*, not zero
    slippage.
11. **Provenance.** The published tag `forward-0001` (`170fa73`) points at
    `8d44d122` and carries this file's hash, but two superseded draft tag
    objects exist locally, so which signed tag is the authoritative record is
    the owner's call. Its signature and the OTS proof were verified on the
    original machine only.
12. **Settlement counts bars, not wall-clock time.** A trade ends on a bar whose
    close passes the session time, but an instrument whose own market shut
    earlier (a European share at ~16:30 UTC) never produces such a bar, and the
    32-bar horizon stops advancing while the market is closed - so its shadow
    trade can stay open for a day or more after the session. Observed live on
    2026-12-07: one trade still open at 18:25 UTC. Fixing it changes how R is
    measured for the affected trades, so it is an amendment, not an edit.

The mixed open/close log also cannot be fed straight to
`tools/bootstrap_ci.py`, which expects one object per line with an `R`: a
settled-events extraction has to be defined and pre-registered before that
diagnostic runs.
