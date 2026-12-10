# UI review - baseline-ui (npx ui-skills get baseline-ui)

## Score: 7/10

The skill is written for a Tailwind/React stack; the console is plain CSS with
htm, so framework rules that do not apply are marked N/A and the rest are judged.

| Rule | Verdict | Evidence |
| --- | --- | --- |
| Accessible primitives for keyboard/focus behaviour | partial | the flow node has role/tabIndex/keydown (:1565-1568); the Ctrl-K palette's focus trap is unverified |
| `aria-label` on icon-only buttons | pass | topbar (:3006-3015), inspector close (:1690) |
| Errors next to the action | pass | scan errors sit in the progress area; alerts in the topbar |
| Respect safe-area insets for fixed elements | unverified | not checked |
| Never animate unless requested / compositor props only / <=200ms | pass | ECharts static; 120 ms transitions on small controls |
| Pause looping animations off-screen | N/A | no looping animation |
| `prefers-reduced-motion` | pass | added this session |
| `text-balance` headings, `text-pretty` body | fixed this session | `h1,h2,h3{text-wrap:balance}` and `text-wrap:pretty` on prose |
| `tabular-nums` for data | pass by construction | mono face is fixed-width |
| Fixed z-index scale | unverified | not checked |
| No gradients / no glow as primary affordance / one accent per view | pass | palette uses flat tokens, one accent per meaning |
| Empty states with one next action | pass | "no scan progress recorded on this tree yet", "run with --rebuild first" |
| Tailwind-specific rules (h-dvh, cn, motion/react, tw-animate-css, size-*) | N/A | not a Tailwind project |

## Fixes

1. Verify and, if missing, add a focus trap, Escape and focus restore to the Ctrl-K palette.
2. Confirm a fixed z-index scale rather than ad-hoc values.
3. Check `safe-area-inset` handling for the topbar on narrow viewports.

## Reusable judgment

After this pass the console satisfies every stack-neutral rule the skill states except the three that need a browser or a DOM check.
