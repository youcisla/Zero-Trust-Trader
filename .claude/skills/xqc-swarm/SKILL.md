---
name: xqc-swarm
description: Coding shorthand for parallel agent work in this project. Use when the owner says swarm, cook, giga cook, overcooked, forget it, Astra'd or Astrid, or asks to show proof. Swarm means many subagents in parallel on separate jobs and files with one coordinator integrating and proving the result; cook means implement and fill in routine details from project conventions; giga cook adds breaking-case hunting, fixes, and checking the result in real use. Always subordinate to the ZTT 2.0 gates, safety rules, model policy, and unslop in AGENTS.md.
---

# XQC-SWARM shorthand (original summary)

This file is an original summary, written for Zero-Trust Trader, of
working shorthand the owner asked to adopt on 2026-12-14. It is not a
copy of the upstream text. Source and licence status: see
`NOTICE.md` next to this file.

## Precedence — read this first

This shorthand changes how work is organised, never what is allowed.
Where it appears to conflict with anything else in this repo, the
other rule wins:

- **ZTT 2.0 gates G0–G6** (`AGENTS.md`, `docs/ztt-2.0/`): no merge
  or production deployment without explicit owner approval at G6,
  however the work was produced. A swarm finishing is not approval.
- **Safety:** no live trading, no real orders, no leverage, no fund
  transfers. The Real eToro account stays read-only; bot activity
  stays Demo/paper only, `live_trading_enabled: false`. Fail closed
  (missing evidence means NO_TRADE) and keep account labels honest.
- **Model policy:** latest most capable Muse model available,
  highest reasoning, no silent downgrade or substitution, effective
  model recorded per task. See the Astra note below.
- **unslop:** every UI, design, or copy change still runs the
  vendored unslop method before it ships.

## The words

### swarm

Split the job across many subagents running at the same time, each
with a distinct job and a distinct set of files, so they do not
overwrite or wait on each other. One coordinator owns the whole:
it writes the slices, states what each slice may and may not touch,
collects the results, resolves overlaps and conflicts, integrates,
and produces the proof. Subagents report to the coordinator, not
past it; a slice is not "done" until the coordinator has checked it
against the rest.

A bare **"swarm"** with nothing after it means: pick up the last
unfinished request and swarm that. Do not ask what to swarm, and do
not start something new.

### cook

Implement it. Fill in the routine details yourself from the
project's existing conventions — naming, file layout, patterns
already in the codebase, the house rules in `AGENTS.md` — instead
of stopping to ask about each one. Ask only when a choice is
genuinely consequential, irreversible, or outside the conventions
(for example anything touching money, credentials, or production).

### giga cook

Cook, then go further before calling it done:

1. Implement the thing.
2. Hunt for the cases that break it — empty, malformed, boundary,
   concurrent, offline, expired-token, and adversarial inputs, as
   relevant — and try them, not just list them.
3. Fix what breaks.
4. Check the result in actual use: run it, open the page, exercise
   the flow end to end, not only the unit tests.

Report what the breaking-case pass found and fixed, including
anything left unfixed and why.

### overcooked / forget it

The owner is walking part of the request back. Cancel that part:
stop work on it, remove or revert anything already added for it,
and simplify what remains to the smaller ask. Do not keep the extra
scope "just in case", do not finish it quietly in the background,
and confirm in the report what was dropped. The same applies when
the agent itself spots the drift: scope, abstraction, or ceremony
beyond what the task earns gets cut back without waiting to be told.

### Astra'd / Astrid

Use Astra for the work. Never silently substitute a different
model and present the result as Astra's. If Astra is not available
in the current runtime, say so plainly, leave a short handoff (see
below) so the work can be picked up where Astra is available, and
continue only on a basis the owner has approved.

Current status in this runtime (recorded 2026-12-14): Astra is
**not available** here. The effective model is **Muse Spark**,
which the owner approved continuing with as the latest top model
available to the account. Never claim Astra, Muse Wonder, or
Muse Wonder Full was used when it was not; record the effective
model in every report, per the model policy in `AGENTS.md`.

## Show proof, keep updates small

Progress updates stay short. The finish line is evidence, not
assurance. A completion report states:

- **What changed** — files, behaviour, and scope, including what
  was deliberately not touched.
- **How it was tested** — the exact commands or checks run and
  their results.
- **Before / after** — the observable difference, with numbers or
  screenshots where they settle the question.
- **Exact failures** — anything that failed, quoted as it failed,
  not paraphrased into a success.
- **Works vs. unverified** — separate what was actually exercised
  from what is assumed, blocked, or still awaiting the owner
  (for example a Preview behind authentication, or a G6 decision).

If a check could not be run, say that instead of implying it
passed. No points for unavailable evidence — the same rule the
ZTT 2.0 scorecard uses.

## Model-switch handoff

Whenever work passes to a different model or a fresh session, leave
a short handoff covering:

- **Goal** — what the owner actually asked for, in their terms.
- **Corrections** — anything the owner walked back or redirected,
  so it is not reintroduced.
- **Changes so far** — what is already done and where it lives.
- **Assignments** — who owns which slice or file right now.
- **Checks** — what has been verified, with results, and what has
  not.
- **Left** — the remaining work and the next concrete step,
  including any gate (such as G6) waiting on the owner.

The receiving agent resumes from the handoff instead of repeating
verified work or re-asking settled questions.
