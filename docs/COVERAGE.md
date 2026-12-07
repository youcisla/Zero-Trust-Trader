# Coverage: the floors, the numbers, and the terminal condition

A coverage chase has no natural end, so this file states the end: what is
enforced, what is measured, and the exact conditions under which a remaining
gap is accepted rather than fixed.

## Where the gates live

| Surface | Gate | Enforced by |
| --- | --- | --- |
| Python | aggregate 88% branch, plus 15 per-file floors (95%, 85 for `trials_total.py`, 90 for `forward_log.py`) | `.github/workflows/ci.yml`, the coverage step |
| Rust | total 93% lines, plus per-module floors: `main.rs` 90, `ledger.rs` 98, `health.rs` 98, `collector.rs` 95 | `tools/check_rust_coverage.py`, called by the `rust` CI job |
| Node (UI helpers) | no floor; measured for information | `node --test --experimental-test-coverage` |

## Measured on 2026-12-07

- **Python:** 1,741 tests, **92%** branch coverage.
- **Rust:** 90 tests, dashboard **95.93%** lines (`main.rs` 94.04, `ledger.rs`
  100, `health.rs` 100, `collector.rs` 99.65).
- **Node:** 43 fixtures, 100% of the helpers the suite extracts.

## The terminal condition

A file may stay below 100% only when **every** remaining miss falls in one of
these classes:

1. **A `__main__` guard** (`raise SystemExit(main())`) - reachable only by
   running the module as a script, which for these modules would drive a real
   terminal or rewrite real runtime state.
2. **A defensive branch demonstrated unreachable** - by construction or by the
   test that shows no input reaches it, recorded beside it.
3. **Platform-only code** - exercised by the other OS's CI job (Windows-only
   code on the Linux runner is measured on Windows, and vice versa).
4. **Code that needs a real browser, a socket upgrade, a live terminal or the
   external bridge** - none of which a hermetic test can provide.

Anything else is a regression: the per-file floor catches a drop, and a new
residual must be classified here before it is accepted.

## The residuals today, classified

Python (tracked files below 100%, from `coverage report --show-missing`):

| File | Missing | Class |
| --- | --- | --- |
| `report.py` | 239 | 1 - `__main__` |
| `run_funnel.py` | 701 | 1 - `__main__` |
| `status.py` | 286 | 1 - `__main__` |
| `tier1_universe.py` | 239 | 1 - `__main__` |
| `tier3_deep.py` | 404 | 1 - `__main__` |
| `backup_market_watch.py` | branch `21->23` | 2 - `WORK` always exists when importable, so the branch is a no-op |
| `report_funnel.py` | 117-119 | 2 - "winner absent" cannot happen: `verified_survivors` only returns symbols it found |
| `risk_budget.py` | 89-90 | 2 - the broker's account type cannot raise there; guarded anyway |

Rust `main.rs` (94.04%), classified from the gap map:

| Residual | Class |
| --- | --- |
| `main()` / `arg()` | 4 - binds a real port, reads argv, runs forever |
| non-Windows venv probe | 3 - covered by the Linux CI job |
| poisoned-mutex, metadata-failure, serialisation-failure arms | 2 - defensive dead branches |
| WebSocket failed-upgrade, send-failure, ping | 4 - needs a 15 s wait or precise socket death |
| 64-bit frame lengths, masked frames, ping opcodes | 2 - the server never produces them |

Every other tracked module is at 100% on the platform that runs it.

## Deliberately not done: the owner's decisions

These are not coverage gaps. Each would move measured numbers or change this
machine, and each needs the owner:

1. Switch ATR to Wilder's smoothing - re-baselines every stop, veto and trail
   step (the measured difference is in `docs/OPEN-HF-SURVEY.md` section 2).
2. A rolling long-run scale for the Tier 2 score - changes which candidates are
   tested.
3. A session calendar for shares - no session API in this MT5 build and no
   holiday source in the tree.
4. Register `HermesMT5ForwardLog` in Task Scheduler - `run_forward.cmd` is ready;
   changing the scheduler is a human step.
5. The real `mt5_mcp` bridge - `policy_check.py` is tested against a fake one.

## Reproducing any number here

```bash
python tools/run_tests.py
python -m coverage run --branch --source=. --omit="tests/*,tools/*,dashboard/*" -m unittest discover -s tests
python -m coverage report --include="*.py" --omit="tests/*,tools/*" --show-missing
cd dashboard && cargo llvm-cov --locked --summary-only
```
