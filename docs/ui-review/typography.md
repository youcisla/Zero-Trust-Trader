# UI review - web-typography (skill loaded in the main thread)

## Score: 5/10 (band 5-6: readable, but measure control and zoom resilience unproven)

The skill's Quick Diagnostic, ten rows, applied to the console:

| Row | Verdict | Evidence |
| --- | --- | --- |
| Body text 16px+ | fail for text, pass for data | the console runs dense: many 11px labels and a mono face throughout |
| Line length under 75ch | unverified | card values are clipped by width, prose blocks have no `max-width` in `ch` |
| Line height 1.4+ for body | unverified | dense table/card line heights were not measured |
| Clear contrast between type levels | partial | size and colour carry hierarchy; one family does all the work |
| Tested at actual sizes on real screens | yes | it is the operator's daily surface |
| Font payload under 200KB | pass | no web font: system and monospace stacks only, payload 0 |
| Fallback fonts specified | pass | every stack ends in a generic family |
| Works at 200% zoom | unverified, at risk | the layout is a viewport-fitting grid, which is exactly what breaks at 200% |
| Headings without orphaned words | unverified | no `text-wrap: balance` seen |
| Links visually distinct | pass | nav links are underlined-context items with icons; inline links use the accent |

Five rows are satisfied or partial, so **5/10**.

## Fixes, cheapest first

1. **Zoom first**: test the app at 200% browser zoom on `#/command` and `#/pipeline`; the no-horizontal-scroll grid is the most likely failure (accessibility-critical for low vision).
2. `text-wrap: balance` on card and page headings.
3. Reserve the mono face for numbers and identifiers; give prose labels the sans stack.
4. A `max-width: 65ch` on any free-text block (notes, desk output).
5. Raise the smallest label size (11px is below comfortable at typical monitor distance).

## Reusable judgment

The typographic choices are coherent for a data console (mono, tabular, no webfont cost) and weakest exactly where a console usually is: tiny labels and a layout that bets on one viewport size.
