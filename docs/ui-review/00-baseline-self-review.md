# UI review - baseline (provisional, self-review)

> **Not the UI skills' output.** Eight reviewer agents covering sixteen UI
> skills were dispatched, but their findings have never been delivered into the
> session. This file is the coordinator's own baseline so the next round has a
> number to compare against. Replace it when the lanes report.

## Score: 73 / 100

| # | Criterion | /10 | Deduction |
| --- | --- | --- | --- |
| 1 | First-glance clarity and hierarchy | 8 | verdict strip is good; deep pages bury the answer below the fold |
| 2 | Density and scannability | 8 | consistent cards/tables; a few walls of key-value text |
| 3 | Typography | 7 | one mono family everywhere, many 11 px labels, no optical hierarchy |
| 4 | Colour and contrast (WCAG AA) | 6 | faint grey `#6c7782` on `#0e1116` is borderline; amber-on-dark needs checking |
| 5 | Spacing, layout, responsiveness | 8 | viewport-fitting grid; no horizontal scroll by design |
| 6 | Accessibility beyond colour | 7 | measured: a `:focus-visible` ring (index.html:56), a labelled nav (`aria-label="pages"`, :3027) and a `<main>` landmark (:3072) exist; still missing a skip link, and aria-live / icon-button labels / non-button `onClick` are unverified |
| 7 | Motion and microinteractions | 6 | little feedback motion; `prefers-reduced-motion` unverified |
| 8 | State honesty (empty/unknown/stale/error) | 9 | the strongest area: null never renders as zero, stale is amber, blind is not flat |
| 9 | Consistency and design-system coherence | 8 | real CSS tokens, one accent per meaning |
| 10 | Craft / anti-slop | 8 | deliberate console aesthetic, no gradient soup or emoji headers |

## Findings that are safe to fix (highest impact first)

1. **Accessibility (criterion 6, the largest loss).**
   - Add a skip link and `<main>` landmark; ensure one `<h1>` per page.
   - Convert `<div/span onClick>` controls to `<button>` (or add `role`,
     `tabIndex=0` and Enter/Space handlers).
   - Icon-only buttons need `aria-label`; decorative glyphs `aria-hidden`.
   - The verdict strip and alerts want `aria-live="polite"` with
     `aria-atomic`, throttled so a 1 Hz snapshot does not spam a screen reader.
   - Verify a visible `:focus-visible` ring on every interactive element.
2. **Contrast (criterion 4).** Measure every text/background pair actually
   used; raise the faint colour until AA (4.5:1 body, 3:1 large) holds.
3. **Typography (criterion 3).** Introduce a two-step scale and reserve the
   mono face for numbers and identifiers.
4. **Motion (criterion 7).** Respect `prefers-reduced-motion`; add a short
   transition on route change and on the scan button's running state.

## Deferred

- Browser-driven review (Playwright + axe) is not installed here; the node
  fixture suite (43/43) covers the extracted helpers only.
- Re-scoring waits for the eight dispatched lanes to report.
