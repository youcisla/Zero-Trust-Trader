# UI review - better-ui (npx ui-skills get better-ui)

## Score: 7/10

| Rule | Verdict | Evidence |
| --- | --- | --- |
| Outer radius = inner radius + padding | unverified | cards use `--r 10` with `--pad 20`; the nested-radius arithmetic was not checked per component |
| Optical alignment | unverified | needs a rendered view |
| Shadows for elevation, borders for structure | pass | borders carry structure, one shadow for floating layers |
| Outline images | N/A | no content images |
| Hover effects only on hover-capable pointers | **fixed this session** | the 120 ms control transition is now inside `@media (hover: hover)` so a touch tap cannot latch it |
| Contain scroll inside overlays | unverified | the palette and inspector drawer were not checked for `overscroll-behavior: contain` |
| Match icon stroke to text weight | partial | SVGs use strokeWidth 1.8 beside 11-14px text - plausible, not measured |
| One SVG recoloured per state | pass | nav icons `stroke="currentColor"` (:3030-3031) |

## Fixes

1. `overscroll-behavior: contain` on the command palette and the inspector drawer.
2. Audit nested radii against the padding formula.
3. Confirm icon stroke widths per text weight.

## Reusable judgment

The surface system is already sane (borders for structure, one elevation shadow, currentColor icons). The remaining items are the ones that need a rendered page, which this session cannot give.
