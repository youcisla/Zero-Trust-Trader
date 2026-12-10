# UI review - beautiful-shadows (npx ui-skills get beautiful-shadows)

## Score: 8/10

The skill ships exact Tailwind arbitrary-value shadows; this project is plain CSS with one
shadow token, so the recipes were translated rather than copied.

| Rule | Verdict | Evidence |
| --- | --- | --- |
| Neutral, layered elevation (no coloured glow) | **fixed this session** | `--shadow` went from one blur to two layers: `0 1px 2px rgba(0,0,0,.3), 0 8px 24px rgba(0,0,0,.45)` |
| Shadows only for floating surfaces | pass | the palette, inspector and popovers; cards use borders |
| No default Tailwind scale | N/A | not a Tailwind project |
| Consistent elevation vocabulary | partial | one token serves every floating layer; a second, smaller step for popovers is the skill's suggestion |

## Fix

Add a `--shadow-sm` for popovers and tooltips so elevation has two steps instead of one.

## Reusable judgment

The console's flat, border-led aesthetic is the right default for a data surface; the only
place shadow earns its keep is true floating layers, and that one token is now layered
without introducing a coloured glow.
