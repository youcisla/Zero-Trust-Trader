# UI review - make-interfaces-feel-better (npx ui-skills get make-interfaces-feel-better)

## Score: 7/10

| Principle | Verdict | Evidence |
| --- | --- | --- |
| 1. Concentric border radius (outer = inner + padding) | unverified | cards are `--r 10` with `--pad 20`: any nested rounded child at 10 would need to be 0, and the per-component check was not run |
| 2. Optical over geometric alignment | unverified | needs a rendered page |
| 3. Shadows for elevation, borders for structure | pass | the console keeps borders for structure and one shadow for floating layers |
| 4. Interruptible animations | pass | CSS transitions, no keyframes |
| 5. Split and stagger enter animations | N/A | no staged entrances exist, and the skill says not to stagger routine interactions |
| 6. Subtle exit animations | **gap** | the palette and inspector unmount instantly; exits are not softer than enters |
| 7. Contextual icon animations | N/A | icons are static, `currentColor` |
| 8. Typography details (tabular numbers, smoothing) | partial | `tabular-nums` added on tables this session; font smoothing not set |

## Fixes

1. Give the palette and inspector an exit transition (a 120 ms opacity fade on the scrim before unmount) - needs a small close-state delay, not a one-line CSS change.
2. Audit nested radii against the padding formula component by component.
3. Check the icon-adjacent button padding optically once a browser view is available.

## Reusable judgment

The polish system is already close: transitions are interruptible, borders carry structure, icons inherit colour. What is missing is the exit half of motion and the per-component radius arithmetic - both small, both requiring a rendered page to judge.
