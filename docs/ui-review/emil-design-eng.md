# UI review - emil-design-eng (npx ui-skills get emil-design-eng)

## Score: 6/10 - the motion decisions are mostly unverified in code

The skill reviews interaction polish with a before/after table. What I could verify from
index.html in this session:

| Before | After | Why |
| --- | --- | --- |
| no `prefers-reduced-motion` rule found | `@media (prefers-reduced-motion: reduce){ *{animation:none;transition:none} }` | non-essential motion must be optional |
| `:focus-visible` exists (:56) but no `:active` press feedback was seen | `button:active{transform:scale(.97)}` | controls must feel they heard the press |
| ECharts is `animation: false` | keep | charts that update at 1 Hz must not animate - correct already |
| transitions not inventoried | specify exact properties (`transition: transform 200ms`, never `all`) | `all` is the common default mistake |

What is right already: keyboard-initiated actions (nav `1-8`, `?`, `Ctrl-K`) have no
animation to slow them down, which is the skill's strongest rule, and the chart is
deliberately static.

## Findings

1. Reduced motion is not handled - the one confirmed gap.
2. Press and hover states on buttons were not verified; the skill treats their absence as
   a defect.
3. Transition properties were not inventoried; if `all` is used anywhere it must be named.

## Reusable judgment

The console's motion philosophy is already the right one (static charts, instant
keys). The remaining work is small and mechanical: reduced-motion media rule,
`:active` press scale, and named transition properties.
