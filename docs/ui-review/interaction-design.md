# UI review - interaction-design (npx ui-skills get interaction-design)

## Score: 7/10 - motion is purposeful and sparse; the feedback layer was thin and is now added

| Principle | Verdict | Evidence |
| --- | --- | --- |
| Purposeful motion (feedback / orientation / focus / continuity) | pass, sparse | no decorative animation; ECharts is `animation:false`; keyboard actions are instant |
| Timing guidelines (100-150ms micro-feedback) | fixed this session | `button,a{transition:...120ms ease}` and `button:active{transform:scale(.98)}` added with named properties, reducing to none under `prefers-reduced-motion` |
| Easing tokens | partial | `ease` is used; the skill's `--ease-out` / `--spring` tokens are not defined |
| Loading states | pass by substitution | the monitor shows honest stale/unknown states instead of skeletons - the right pattern for a file-tailing UI |
| Hover and focus states | focus pass; hover now transitions | `:focus-visible` (:56) existed; hover had no transition before this fix |

## Findings

1. Easing curves are not centralised as tokens (`--ease-out`, `--ease-in`, `--spring`); one curve is used everywhere.
2. Page/route transitions are absent - acceptable for a monitor, where continuity matters less than freshness.
3. Press feedback existed on nothing before this session's fix.

## Reusable judgment

For an operator console the correct motion budget is nearly zero; the skill's timing table matters only for the few controls that answer a click, and those now do, at 120 ms, with reduced-motion honoured.
