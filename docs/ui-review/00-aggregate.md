# Aggregate UI score and residual ledger

Updated after the parallel sub-agent round (create-design-md, oklch-skill,
web-design-guidelines, wcag-audit-patterns). Per-lane detail lives in each
lane file; this page keeps the running aggregate and the disposition of every
recurring deduction.

## Running aggregate

23 lanes were scored before this round with a mean of about 68/100. This round
added:

| Lane | Score |
| --- | --- |
| create-design-md | 64 |
| oklch-skill | 49 |
| web-design-guidelines | 74 |
| wcag-audit-patterns | 78 |
| **Running mean (27 lanes)** | **~67.7** |

The aggregate is well below 90. That is not a rounding problem: several
independent rubrics score the same structural gaps (colour-only data,
unvirtualised lists, missing URL state, canvas charts without text
alternatives), so a 90 aggregate would require a redesign, not a patch round.

## Residual ledger

Every deduction that appears in two or more lanes, with its disposition.

### Fixed in the shell/layout round (guarded by the 45/45 node suite)

| Deduction | Lanes | Fix |
| --- | --- | --- |
| Palette focus trap | wcag F8 | Tab and Shift+Tab cycle inside the dialog |
| Bare-key shortcuts had no off switch | wcag F4, 2.1.4 | palette item toggles single-key shortcuts; Ctrl/Cmd+K always works; a visible Search button opens the palette without a key |
| Light `--neon` text failed AA | oklch, wcag | `#0e8c7e` -> `#0a7268` (5.8:1 on white) |
| Red/cyan badges on their washes ~3.8–3.9:1 | wcag F5 | badge/pill text uses the `--*-ink` tier (dark `--red-ink`, light `--amber-ink #7a4c07`) |
| Charts stayed dark-themed in light mode | oklch, web-design-guidelines | chart palette reads live tokens; verified dark `#7c8794` / light `#616a74` axis |
| Tablet topbar wrapped, nav stacked | web-design-guidelines | Grid shell, drawer below 1024, 46–48px bar |
| Mobile tables clipped instead of scrolling | web-design-guidelines | card tables scroll and are keyboard focusable |
| Card captions truncated their statistics | obsessive-detail lanes | captions wrap |
| Heat hour labels clipped on phones | wcag | hidden ≤640; each cell keeps its aria-label |
| Graph node targets <24px at 320 | wcag 2.5.8 | 520px minimum graph scale with a scroll region |
| Trials blanked on first paint | (browser probe) | `data &&` guards plus a regression test |
| Canvas charts had no text alternative | wcag F3 | every option passes a factual `desc`; ECharts aria writes it into the container's `aria-label` |
| View state not in the URL | web-design-guidelines, navigation 55 | `#/trials?…` / `#/desk?…` params with defaults omitted; router strips the query |

Earlier fixes (listed in the table below) remain.

### Fixed in the prior review (guarded by the node suite)

| Deduction | Lanes | Fix |
| --- | --- | --- |
| `role="img"` pruned the pipeline nodes from the a11y tree | web-design-guidelines, wcag | `role="group"` on the flow SVG |
| Per-second live region flooded screen readers | wcag F1, accessibility | `role="status"` removed from the strip; `sr-only` status announces connection changes only; dot `aria-hidden` |
| Palette input had no focus indicator | web-design-guidelines, wcag F7 | `.pinput:focus-visible` ring restored |
| Search input downgraded the focus ring | wcag F7 | `.srch:focus` keeps an outline |
| No `color-scheme` | web-design-guidelines, oklch | `color-scheme` declared per theme |
| Light `--faint` failed AA (3.47:1) | oklch, wcag F5, create-design-md | `#7b858f` -> `#616a74` (5.08:1 on bg) |
| Light `.log` text was invisible (1.12:1) | oklch | explicit light-on-dark text colour on the pinned dark panel |
| Drawer dialog never took or returned focus | wcag F9, web-design-guidelines | focus on open, Escape closes, focus returns to the trigger |
| Tablist had no panels or arrow keys | wcag F10, web-design-guidelines | `tabpanel` + `aria-controls` + roving tabindex + Arrow/Home/End |
| Tiles and heat cells were hover-only | wcag F2, web-design-guidelines | `role="img"` + `aria-label` carrying the same data |
| Search inputs lacked `name`/`autocomplete`/`spellcheck` | web-design-guidelines | added on all three inputs |

### Open and actionable (no user input needed)

- 260 universe tiles and the heat grid are not virtualised; the cadence chart
  option is rebuilt every second (performance 76).
- Desk CLS is 0.44 at first snapshot arrival (target ≤0.1); the reflow is the
  obs grid growing when live data replaces placeholders.
- Rendered light `th` contrast is fine (5.07:1); the naive parser's 1.53 was a
  `color(srgb …)` parsing bug, not a defect.

### Closed since the last update

- Palette focus trap: Tab now cycles inside the dialog.
- Bare-key shortcut off switch: the palette carries it, and a Search button
  gives the same dialog a pointer route.
- Light `--neon`: `#0a7268`, 5.8:1 on white.
- Badge/bell contrast: ink tier on every wash.
- Charts follow the theme: verified from the live ECharts instance.
- Target-size spacing at 320: graph holds a 520px scale.
- Reflow at 320 and 390: 0 horizontal scroll across 56 route×width runs.
- Chart text alternatives: factual `desc` per option, verified in the live DOM.
- URL view state: trials filters and desk tab/selection round-trip through the
  hash query; the router strips it before route matching.

### Not actionable in this environment

- Screen-reader behaviour, text-spacing at 200% zoom and INP field data: these
  need assistive technology, zoom tooling and real traffic. Static and
  browser-probe evidence is recorded in `docs/UI_VALIDATION_REPORT.md`; the
  AT claims are not made.
- The remaining unreachable defensive branches reported by the coverage
  swarms are dead by proof (unreachable inputs), so deleting them buys nothing.

### Owner decisions

- Whether a 90 aggregate is the right bar for this console at all: the
  independent rubrics disagree with each other by 30+ points on the same page
  (rams 62 vs wcag 78 vs web guidelines 74), so the aggregate is sensitive to
  which skills are counted.
- Whether to accept the structural redesign items above (URL state,
  virtualisation, chart alternatives) in scope.

## Verification

`node --test dashboard/tests/ui.test.cjs` -> 45 pass, 0 fail, after every fix
in the table above. The suite includes "the page is valid JavaScript before
anything else is true", so each edit is syntax-checked as well as behaviour-
checked on the extracted helpers.

Browser evidence: `docs/ui-review/after/audit.json` (56 route×width runs, 0
horizontal scroll, 0 console errors, 0 page errors, 0 undersized targets) and
the screenshots beside it. Deliverable documents: `docs/UI_UX_AUDIT.md`,
`docs/DESIGN_SYSTEM.md`, `docs/UI_IMPROVEMENT_PLAN.md`,
`docs/UI_VALIDATION_REPORT.md`.
