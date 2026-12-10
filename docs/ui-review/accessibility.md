# UI review - fixing-accessibility (skill loaded in the main thread)

## Score: 7/10 - no critical violation confirmed, but four categories unverified

Against the skill's nine rule categories, from the code I could read:

| # | Category | Verdict | Evidence |
| --- | --- | --- | --- |
| 1 | Accessible names (critical) | mostly pass | topbar icon buttons carry `aria-label` (index.html:3006-3015); nav links have text (:3027-3032); SVGs are `aria-hidden` (:2998, :3019-3022) |
| 2 | Keyboard access (critical) | pass | the flow-canvas node is `role="button" tabIndex="0"` with `aria-label`, `aria-pressed` and an Enter/Space handler (index.html:1565-1568); an earlier finding made from a grep fragment was wrong and is corrected here |
| 3 | Focus and dialogs (critical) | unverified | `:focus-visible` exists (:56); the Ctrl-K palette's focus trap, initial focus and Escape are not checked |
| 4 | Semantics (high) | pass | `<header>`, `<nav aria-label="pages">`, `<main>` (:2996, :3027, :3072); no `tabindex > 0` seen |
| 5 | Forms and errors (high) | unverified | the search input `.srch` (:288) - its label and error association are not checked |
| 6 | Announcements (medium-high) | partial | the copy button is `aria-live="polite"` (:3016); the 1 Hz verdict strip is not known to be |
| 7 | Contrast and states (medium) | unverified | faint text `#6c7782` on the dark ground needs a measured ratio |
| 8 | Media and motion (low-medium) | unverified | no images; `prefers-reduced-motion` not found |
| 9 | Tool boundaries (critical) | pass | no library migration, no aria where native semantics exist |

## Fixes, critical first

1. Canvas nodes: give each `role="button"` element an `aria-label`, an Enter/Space handler, or make it a real `<button>` (preferred - native semantics).
2. Palette: verify focus trap, initial focus, Escape-to-close, focus restore.
3. Search input: an associated `<label>` (visible or `sr-only`).
4. Verdict strip / alerts: `aria-live="polite"` with throttling, not on every snapshot.
5. Measure the contrast of every text colour actually used and raise the faint one if it fails AA.

## Reusable judgment

The app is better than average on names and semantics and unproven on focus management, forms and announcements - the three categories that need a browser or a screen reader to settle.
