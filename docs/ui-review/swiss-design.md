# UI review - swiss-design (npx ui-skills get swiss-design)

## Score: 6/10

The skill's six principles, judged for a dense operator console (not a marketing page):

| Principle | Verdict | Evidence |
| --- | --- | --- |
| 1. Grid first (12-col, 8px unit) | partial | a 4/8/12/16/24/32/48 spacing scale exists; no explicit 12-column grid |
| 2. Mobile first | unverified | responsive and fluid, but 320px behaviour was never measured |
| 3. Whitespace is structure | conflict | the console is deliberately dense; density is the operator's choice, and the compact toggle doubles down on it |
| 4. Opacity, not hue, for hierarchy | mostly pass | hierarchy runs through `--ink/--dim/--faint` greys; hue is reserved for state, which is the legitimate exception |
| 5. One accent | partial | one accent per meaning (semantic), not one per project - correct for a data surface |
| 6. Narrow columns | pass | prose is capped at 65ch |

The typographic details section is where this skill is most useful and most checkable: ellipsis character, curly quotes, `tabular-nums`, `text-wrap: balance`, non-breaking spaces between value and unit.

## Applied

- `table{font-variant-numeric:tabular-nums}` - digits align in columns even outside the mono face. Verified against the 43/43 node suite.

## Fixes

1. Replace `...` with `…` and straight quotes with curly ones in user-facing copy (needs a grep pass).
2. Non-breaking spaces between numbers and units (`10 MB`, `5 R`).
3. Measure the 320px viewport before claiming mobile-first.

## Rejected

Adding IBM Plex Sans as a webfont: this dashboard is offline-first and vendors assets deliberately; the system sans stack stays.
