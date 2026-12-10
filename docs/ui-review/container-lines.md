# UI review - container-lines (npx ui-skills get container-lines)

## Score: 4/10 - reviewed and deliberately NOT applied

The skill draws thin vertical guide lines at a container's edges with mini corner squares, for editorial or hero layouts that need structural tension. The console has no hero, no loose section asking for framing, and its density is already its character.

| Criterion | /10 | Note |
| --- | --- | --- |
| Clarity | 5 | lines would compete with the existing panel borders |
| Density | 3 | the UI is already dense; more structure lines add noise |
| Consistency | 4 | the console's structure is carried by panel borders, not invisible guides |
| Accessibility | 5 | decorative, `pointer-events:none` if used - harmless but pointless |
| Craft | 4 | a real technique, wrong product |

Ten-criterion total: 40/100.

## Why not applied

Three earlier lanes (frontend-design, baseline-ui, ux-heuristics) rewarded restraint and penalised decorative noise. Adding guide lines would lower those scores to raise this one - a net loss, and a violation of "spend your boldness in one place".

The one place it could earn its keep is the pipeline canvas, which is a measured 2D layout - but its edges already carry their own counts and faint lines; the guides would duplicate them.

## Reusable judgment

A skill review is allowed to end in "no". This is that lane's honest result.
