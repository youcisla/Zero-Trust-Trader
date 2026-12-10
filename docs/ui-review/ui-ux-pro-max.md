# UI review - ui-ux-pro-max (npx ui-skills get ui-ux-pro-max)

## Score: 6/10

The skill's searchable dataset (`scripts/search.py`) is not installed in this tree, so its
priority table was applied directly - it is the part a reviewer can use without the tool.

| Pri | Category | Verdict | Evidence |
| --- | --- | --- | --- |
| 1 | Accessibility (critical) | partial | names, landmarks, focus ring pass; skip link missing |
| 2 | Touch & interaction (critical) | fixed this session | `.pill{min-height:24px}` meets WCAG 2.2's 24x24; 44x44 is not achievable at this density |
| 3 | Performance | unverified | no images to optimise; CLS not measured |
| 4 | Style selection | partial | SVG icons everywhere except text glyphs used as icons (`◔` bell, `◑`) |
| 5 | Layout & responsive | pass | no horizontal scroll, viewport meta, fluid grid |
| 6 | Typography & colour | fail on size, pass on tokens | body text is 11-13px (the skill says never < 12px body); semantic tokens exist; hex literals remain in the chart constant |
| 7 | Animation | pass | one duration for micro-feedback, reduced-motion honoured, no layout animation |
| 8 | Forms & feedback | unverified | one search input |
| 9 | Navigation | pass | labelled 8-page nav, hash deep links, keyboard shortcuts |
| 10 | Charts & data | pass | legends and tooltips present, colour never alone |

## Fixes

1. Raise the smallest type step from 11px to 12px (the skill's hard floor).
2. Replace the text-glyph icons with SVG.
3. Remove the hex literals from the chart constant by reading the CSS variables once at boot.

## Limits

`scripts/search.py` was unavailable, so no dataset query was run and no persisted output
was produced - the skill's own rule is not to persist unverified search output.
