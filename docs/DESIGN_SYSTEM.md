# Design System

The Zero-Trust Dashboard's design system lives entirely in
`dashboard/web/index.html`: tokens in `:root`, components as CSS classes and
small React functions. There is no build step and no CSS framework, so this
document and the token block are the contract.

## Principles

1. **Data first.** Every element either carries a number, a state or a way to
   reach one. Decoration has to justify itself against that.
2. **One meaning per colour.** An accent is a category, not a mood; a status
   colour always means the same thing.
3. **Colour never alone.** Every state that has a colour also has a word, a
   shape or an accessible label.
4. **Air, not type size.** The compact density switch re-points spacing tokens
   only; type never shrinks below the scale.
5. **Unmeasured is neutral.** Unknown/absent states are grey. Only a measured
   refusal is red.

## Tokens

All tokens are CSS custom properties on `:root`, with a light-theme
re-definition under `:root[data-theme="light"]` and a density re-point under
`:root[data-density="compact"]`.

### Colour

| Token | Dark | Meaning |
| --- | --- | --- |
| `--bg` | `#0a0c0e` | page background |
| `--surface` | `#101317` | card/panel surface |
| `--surface2` | `#14181d` | raised surface (toolbars, hover) |
| `--surface3` | `#191e24` | control surface (chips, selects) |
| `--line` | `#242b32` | default border |
| `--line2` | `var(--line)` | stronger border |
| `--ink` | `#e6eaee` | primary text |
| `--dim` | `#a3adb8` | secondary text |
| `--faint` | `#7c8794` | tertiary text, captions |
| `--neon` | `#3fb8a6` | primary accent / positive |
| `--cyan` | `#3b82f6` | informational accent |
| `--magenta` | `#c264d6` | winner accent |
| `--amber` | `#e6a545` | warning |
| `--red` | `#e5484d` | danger / refusal |
| `--unknown` | `var(--faint)` | unmeasured state |
| `--focus` | `#3fb8a6` | focus ring |

Each accent that carries text has three roles: the base `--x` (fills, lines,
marks), `--x-dim` (a 9–12% wash for its background), and `--x-ink` /
`--x-line` (text on that wash, and its border). Badges and pills use the ink
pair, never the base colour on its own wash.

Semantic aliases keep older component names working:
`--good: var(--neon)`, `--warn: var(--amber)`, `--bad: var(--red)`,
`--accent: var(--cyan)`.

Light theme re-points the same names (e.g. `--neon:#0a7268`, `--faint:#616a74`)
so a component never knows which theme it is in.

### Type

| Token | Size | Use |
| --- | --- | --- |
| `--t0` | 11px | micro-labels, captions, badge text |
| `--t1` | 12px | table meta, hints |
| `--t2` | 13px | secondary body, table cells |
| `--t3` | 14px | body (the default) |
| `--t4` | 16px | emphasis |
| `--t5` | 20px | section headings |
| `--t6` | 24px | page title at ≥760px |
| `--t7` | 32px | display |

The scale ascends strictly; the test suite enforces that every `font-size` is a
token. Two families: `--font-ui` for prose and `--font-mono` for numbers,
ids and code. Financial values always use tabular numerals
(`font-variant-numeric: tabular-nums`), and tables set it globally.

### Spacing and shape

- `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 24, `--s6` 32, `--s7` 48 (4/8 scale).
- Layout air: `--pad` 20, `--gap` 16, `--row` 11, `--radius` 8.
- Radii: `--r` 8 (cards/panels), `--r-sm` 6 (controls), full-round 99px for pills.
- `--nav-w` 248px, `--content-max` 1680px.
- `--shadow` is the only elevation for overlays; cards use a border, not a shadow.

### Breakpoints

| Width | Behaviour |
| --- | --- |
| ≤1279 | page gutters 24px |
| ≤1180 | 4- and 3-column grids collapse to 2; 2:1 splits stack |
| ≤1023 | the sidebar becomes an off-canvas drawer |
| ≤900 | state strip becomes a matrix; 2-column grids stack; drawer becomes a bottom sheet |
| ≤760 | topbar compresses; tables scroll inside cards; page title drops to `--t5` |
| ≤640 | single column; heat hour labels hidden; flow graph holds 520px and scrolls |
| ≥1920 | wider page gutters for ultrawide |

## Components

Each is one class family plus, where stateful, one small function.

- **Shell** — `.app` (CSS Grid: rail + main), `.sidebar`, `.navlist`,
  `.navgroup`, `.side-head`, `.side-foot`, `.side-link`, `.side-utils`,
  `.ubtn`, `.conn`, `.topbar`, `.crumbs`, `.sechead`, `.pagewrap`, `.page`.
- **Card** — `.card` > `header` (h2 + `.note` caption) + `.body`/`.flush`.
  Captions wrap; they are never truncated.
- **State strip** — `.cmdstrip .cell` (label above value, a status dot on the
  first cell). A matrix on phones.
- **Controls** — `.btn`/`.copy`, `.chip` (+ `.on`), `.srch`, `select`, `.pager`.
- **Badges/pills** — `.badge` (`pass`, `warn`, `bad`, `info`), `.pill`
  (`live`, `down`, `bell`, `tz`), `.tag`.
- **Tables** — plain `<table>` inside `.card`; numeric columns `.num`; the
  card table is a keyboard-scrollable region below 760px.
- **Overlays** — `.palette`/`.scrim`/`.pinput`/`.pitem`, `.drawer`,
  `.inspector`, `.navscrim`. Every overlay traps Tab, closes on Escape and
  returns focus to its trigger.
- **Data marks** — `.heat .cell` (aria-labelled tiles), `.tile`, `.bar`,
  `.gauge`, the pipeline SVG (`role="group"`), ECharts canvas charts.
- **States** — `.empty`, `.center-state`, `.empty-note`, error boundary.

## Layout conventions

- The shell is a CSS Grid, not positioned hacks: `grid-template-columns:
  var(--nav-w) minmax(0,1fr)` above 1024, one column below.
- The topbar is sticky and 46–48px at every width. Utilities live in the rail,
  not the topbar.
- Content is capped at `--content-max` and centred; the page never relies on
  `overflow-x: hidden` to hide a layout bug (it is set as a final guard only).
- Every scroll region is either intentional and labelled (table scroll, log
  pane) or a bug.
- `html { scroll-padding-top: 64px }` keeps hash targets clear of the sticky bar.

## Charts

ECharts options are built from `C`, a Proxy over `chartColors()`, which reads
the live tokens with `getComputedStyle` and caches per theme. Area fills use
`withAlpha(token, a)` rather than hardcoded rgba. This is why the charts follow
light/dark without re-instantiation. `baseOption()` sets a `containLabel`
grid so axis labels are never clipped, and axis/test labels come from the same
`timeAxis` helper. Every option also passes a factual `desc`; ECharts' aria
module writes it into the chart container's `aria-label`, which is the chart's
text alternative (a canvas has no DOM text of its own).

## URL view state

Filters, tabs and selection ride in the hash query — `#/trials?q=…&verdict=…`
and `#/desk?tab=…&sel=…` — so a view survives reload and can be linked. The
router strips the query before route matching (legacy aliases and unknown
routes keep working); the page that owns the state syncs it through
`replaceState`, which never fires `hashchange`, so there is no loop. Default
values are omitted from the URL.

## Motion

- Hover/press feedback only: 120ms named-property transitions on
  `color`, `background-color`, `border-color`, `opacity`; a 0.96 press scale.
- `prefers-reduced-motion: reduce` removes all animation and transition.
- No motion on live financial values; the flow "pulse" is the only looping
  animation and is disabled under reduced motion.

## Accessibility rules

- WCAG 2.2 AA: every text pair ≥4.5:1 (≥3:1 for large), verified with a
  runtime compositing probe in both themes.
- Visible focus: `:focus-visible { outline: 2px solid var(--focus) }`.
- Interactive controls are ≥24×24 CSS px, verified by the browser probe.
- Dialogs: `role="dialog"`, `aria-modal`, focus in, Tab trap, Escape, focus return.
- Tabs follow the WAI-ARIA pattern (tablist/tab/tabpanel, roving tabindex,
  Arrow/Home/End).
- Colour is never the only carrier: status words, `aria-label`, `role="img"`
  with data labels, and `sr-only` live regions accompany colour.
- Single-key shortcuts have an off switch (in the palette); modifier
  shortcuts stay available.

## Do and don't

- Do use `--x-ink` on `--x-dim`; don't put `--x` text on a wash of itself.
- Do wrap captions; don't ellipsize a statistic.
- Do use the scale; don't add a one-off 13.5px.
- Do keep unknown grey; don't paint absence red.
- Do scope component classes (`.heat .cell`); don't reuse a generic class
  across unrelated components.
- Do reserve state for real state; don't add decorative pulses.
