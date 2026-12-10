# UI review - better-layout (npx ui-skills get better-layout)

## Score: 7/10

| Rule | Verdict | Evidence |
| --- | --- | --- |
| Group with space, not lines | partial | the console is border-led by design; the skill allows lines where space alone cannot carry structure, and a data console is that case - but card padding could carry more of the grouping |
| Controls distinct from content | pass | pills and buttons have borders/backgrounds |
| Align to shared edges | pass | a single content grid, aligned cards |
| Logical properties where things mirror | **unverified, likely fail** | physical left/right is used throughout; an RTL mirror was never attempted |
| Order by importance | pass | verdict first, nav in reading order |
| One primary action per view | pass | the scan control |
| Hint at hidden content | pass | truncated values carry `title` (keyboard-reachable) |
| Borderless controls clearance | unverified | not measured |
| Inset buttons from edges | pass | controls sit inside the page margin |
| Content bleeds, controls float | unverified | not measured with `viewport-fit=cover` |
| Hold structure until it breaks | pass in spirit | fluid grid, no fixed px container |
| Plan for growth and clipping | **unverified, likely fail** | no pseudo-localization or long-string test was ever run |

## Fixes

1. Mirror test: set `dir="rtl"` in a scratch copy and look for broken layout; convert the offending physical properties to logical ones as they are found.
2. Pseudo-localization run (German-length strings) on the nav and card titles.
3. Measure borderless-control clearance.

## Why nothing was applied

Every fix here needs a rendered page or an RTL/long-string harness, neither of which this session has; a blind swap of physical to logical properties across 3,000 lines would be an unverified mass edit. Documented, not applied - the same disposition as container-lines, with the opposite reason (not "do not want", but "cannot verify").
