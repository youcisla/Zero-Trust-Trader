# UI review - refactoring-ui (skill loaded in the main thread)

## Score: 5/10 (three to four of the eight diagnostic rows satisfied)

| Diagnostic row | Verdict | Evidence |
| --- | --- | --- |
| Hierarchy reads when squinting | partial | the verdict strip and page titles carry; many cards share weight |
| Works in grayscale | mostly | severity is colour-coded (badges), but size/weight also differ |
| Enough white space | fail | dense by design (and a compact toggle) - group gaps are tight |
| Labels de-emphasised vs values | pass | small uppercase labels, values prominent |
| Spacing follows a scale | pass | CSS custom properties and a small set of gaps |
| Text width constrained | fail for prose | no `ch` measure on notes / desk output |
| Sufficient contrast | unverified | faint grey is the risk; needs measurement |
| Shadows appropriate for elevation | partial | borders carry depth; the palette and drawer could use a shadow step |

Four rows pass or mostly pass, hence **5/10** (band <=5: arbitrary spacing, colour doing hierarchy's work, or failing contrast is close).

## Fixes, in the skill's own order

1. Space before detail: one gap scale (4/8/16/24/32) applied to card padding and section separation.
2. Constrain prose to ~65ch.
3. Measure and fix the faint-text contrast.
4. Give the floating layers (palette, inspector drawer) a real shadow so elevation reads without colour.
5. De-emphasise secondary card content one more step so the primary number wins the blur test.

## Reusable judgment

The console already follows the skill's two strongest habits - de-emphasised labels and a constrained palette - and is weakest on the two it treats as negotiable: white space and measure.
