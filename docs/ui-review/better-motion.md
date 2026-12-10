# UI review - better-motion (npx ui-skills get better-motion)

## Score: 8/10

| Rule | Verdict | Evidence |
| --- | --- | --- |
| Less motion; exact values | **fixed this session** | the press scale is now the exact `0.96` (was `0.98`) |
| High-frequency motion <=150ms on opacity/background | pass | 120 ms, named properties only |
| Static cue beside every animated state | pass | focus ring, colour, label text all persist |
| Transitions, not keyframes, for interactive state | pass | no keyframes at all |
| Reduced motion | pass | global media rule added earlier |
| Duration follows size | N/A | only micro-feedback exists; there are no menus/drawers that animate |
| Ease-out and no spring on colour | partial | `ease` is used where the skill prefers a cubic-bezier(0.2,0,0,1) stand-in |
| Scale shrinks as the element grows | N/A | only buttons scale |
| Hover gating | pass | inside `@media (hover: hover)` |

## Fixes

1. Define one easing token, `--ease-out: cubic-bezier(0.2,0,0,1)`, and use it for the control transitions instead of `ease`.

## Reusable judgment

The console's motion budget is already the correct one for a high-frequency operator surface (nearly none), and the single interaction that exists now uses the exact prescribed values. The remaining gap is a token, not a behaviour.
