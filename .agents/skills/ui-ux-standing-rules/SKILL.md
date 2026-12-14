---
name: ui-ux-standing-rules
description: Standing UI/UX rules for Zero-Trust Trader. Use on every UI, design, animation or UX change, together with unslop and humanizer.
---

# UI/UX standing rules (original summary)

This is an original summary written for this repo. It is not a copy
of any upstream skill text. Sources, pinned commits, licences and
conflict resolutions live in `docs/ui-ux-rules.md`. These rules are
subordinate to the hard safety rules and release gates in
`AGENTS.md`, to unslop for visuals and to humanizer for copy. Where
sources disagree, the stricter rule wins.

## Before building

- Audit the existing screen first. Keep what works. Redesign only
  what the task earns.
- For a new surface, pin down the user's goal, context, pain point
  and happy path before drawing. For a fix the owner specified,
  proceed.
- Removal test for every element: what information, state, action
  or hierarchy does it carry? If removing it improves clarity,
  remove it. Default to subtraction.

## Hierarchy and polish

- One primary action per view. Secondary actions look secondary.
- Spacing on a consistent scale, aligned edges, optical fixes where
  the grid looks wrong. Type hierarchy a stranger can scan.
- Existing design tokens, fonts and colours win over generated
  palettes. Colour encodes meaning (gain, loss, state), not mood.
- No decorative stacking: glow plus gradient plus glass plus
  shadow plus particles is slop, however polished each layer is.
- Every control has hover, focus-visible, active, disabled and
  pending states. Every panel has loading, empty, error and stale
  states that say what happened and what to do next.

## Accessibility floor (WCAG 2.2 AA)

- Contrast passes AA in both themes. Meaning never rides on colour
  alone.
- Full keyboard path, visible focus, logical order, skip links
  where the shell needs them.
- Targets at least 44px tall for primary and recovery actions.
- Labels, roles and live regions a screen reader can follow.
  Errors announce themselves and offer recovery.
- `prefers-reduced-motion` removes non-essential motion. Text
  scales without breaking layout at narrow widths.

## Motion

- Motion explains a state change or it does not ship. Entry
  ease-out, short (roughly 150-300ms for UI), interruptible.
- No motion theatre, no looping decoration, no animation that
  delays reading a number or pressing the recovery action.
- Pending states are visible. A spinner is not a status message.

## Heuristics check (Nielsen's 10, in practice)

1. System status is visible: connected or not, fresh or stale,
   pending or done, never guessed.
2. Words match the user's world. Account labels mean what they say.
3. The user can always go back, cancel, disconnect or dismiss.
4. Same action, same label, same place, everywhere.
5. Prevent the error before explaining it. Confirm only where the
   action is hard to undo.
6. Recognition over recall: show the chosen account, symbol and
   return page instead of making the user remember them.
7. Shortcuts for experts never hide the plain path.
8. Minimalist screens: every extra element competes with the
   evidence.
9. Errors in plain language, with a recovery action that works.
10. Help is contextual and short, at the point of need.

## AI surfaces

- AI output is labelled, sourced where it makes a claim, and kept
  at suggest level. A human confirms before anything consequential.
- Consent is granular: what is requested, what is not used, how to
  revoke. Failure is disclosed, never papered over with a guess.
- No habit loops, streaks or nudges toward trading. Ever.

## Finish

- Run unslop on the visuals and humanizer on the copy.
- Verify keyboard, narrow viewport, both themes, reduced motion,
  and the error and empty states, not just the happy path.
- Report what was checked, what changed, and what is unverified.
