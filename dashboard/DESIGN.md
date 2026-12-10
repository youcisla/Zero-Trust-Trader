---
version: alpha
name: Zero-Trust Console
description: Operator console for the Zero-Trust Trader engine - dark-first, monospace numerics, one accent per meaning.
colors:
  bg: "#0a0c0e"
  surface: "#101317"
  surface2: "#14181d"
  surface3: "#191e24"
  line: "#242b32"
  ink: "#e6eaee"
  dim: "#a3adb8"
  faint: "#7c8794"
  neon: "#3fb8a6"
  neon-dim: rgba(63,184,166,.12)
  neon-ink: "#c8ffe8"
  neon-line: "#155a44"
  cyan: "#3b82f6"
  cyan-dim: rgba(59,130,246,.12)
  magenta: "#c264d6"
  magenta-dim: rgba(194,100,214,.12)
  amber: "#e6a545"
  amber-dim: rgba(230,165,69,.12)
  amber-ink: "#ffe6c2"
  amber-line: "#5a4218"
  red: "#e5484d"
  red-dim: rgba(229,72,77,.12)
  red-ink: "#ffd9dd"
  red-line: "#5c2026"
  good: "{colors.neon}"
  warn: "{colors.amber}"
  bad: "{colors.red}"
  accent: "{colors.cyan}"
  unknown: "{colors.faint}"
  focus: "{colors.neon}"
typography:
  ui:
    fontFamily: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif
  mono:
    fontFamily: ui-monospace, "SF Mono", "Cascadia Mono", "Segoe UI Mono", Menlo, Consolas, monospace
  body:
    fontFamily: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif
    fontSize: 13px
    lineHeight: 1.5
  t0:
    fontSize: 12px
  t1:
    fontSize: 12px
  t2:
    fontSize: 13px
  t3:
    fontSize: 14px
  t4:
    fontSize: 15px
  t5:
    fontSize: 18px
  t6:
    fontSize: 22px
  t7:
    fontSize: 28px
rounded:
  sm: 7px
  base: 10px
spacing:
  s1: 4px
  s2: 8px
  s3: 12px
  s4: 16px
  s5: 24px
  s6: 32px
  s7: 48px
  pad: 20px
  gap: 16px
  row: 11px
  chip-y: 3px
  chip-x: 9px
---

## Overview

The Zero-Trust Console is the operator surface for a single-person trading engine. The engine never knows the page exists: everything on screen is read from files the engine already writes, and the one action the page can take starts a scan, never an order. The design direction is a dense terminal-adjacent console - dark by default for long sessions, light for glances, monospace for anything numeric, restraint over decoration. One accent carries one meaning, and a value that was not measured is shown as a distinct neutral state rather than as a zero or a failure.

## Colors

Two tiers. **Primitives** are named by hue (`neon`, `cyan`, `magenta`, `amber`, `red`) over a near-black surface ramp. **Semantic aliases** (`good`, `warn`, `bad`, `accent`, `unknown`, `focus`) are what a component consumes; `accent` is cyan while `focus` is the teal `neon`, so they are not interchangeable.

Status colour comes in three parts: a hue, a low-alpha wash of it (`*-dim`), and a text/line pair (`*-ink` with `*-line`) meant for text and borders on that wash.

Colour is never the only carrier of a state - pair it with a word, a label or a dot. An unmeasured state is `unknown` (the neutral `faint`), never red; only a measured refusal is red. Light mode re-points the same names instead of adding new ones, so no component branches on theme.

## Themes

The frontmatter records the default dark theme. Light mode re-points these values under the same names:

| Token | Light |
| --- | --- |
| bg | #f5f6f7 |
| surface | #ffffff |
| surface2 | #f0f2f4 |
| surface3 | #e9ecef |
| line | #dce0e4 |
| ink | #15191d |
| dim | #4a545e |
| faint | #7b858f |
| neon | #0e8c7e |
| neon-dim | rgba(14,140,126,.10) |
| neon-ink | #0e8c7e |
| neon-line | rgba(14,140,126,.10) |
| cyan | #2563eb |
| cyan-dim | rgba(37,99,235,.10) |
| magenta | #83379a |
| magenta-dim | rgba(131,55,154,.09) |
| amber | #9a6210 |
| amber-dim | rgba(154,98,16,.10) |
| amber-ink | #9a6210 |
| amber-line | rgba(154,98,16,.10) |
| red | #c0272d |
| red-dim | rgba(192,39,45,.09) |
| red-ink | #c0272d |
| red-line | rgba(192,39,45,.09) |
| focus | #0e8c7e |

The aliases `good`, `warn`, `bad`, `accent` and `unknown` are references, so they follow their primitive automatically. In light mode the ink/line trio collapses onto the hue and its wash (`ink` equals the hue, `line` equals the wash); the table lists the resolved values.

Density is a second re-point that changes air only:

| Token | Default | Compact |
| --- | --- | --- |
| pad | 20px | 12px |
| gap | 16px | 9px |
| row | 11px | 6px |
| radius | 10px | 8px |

## Typography

Two system faces and no webfont: `ui` for prose, `mono` for numbers, identifiers and table data. Nothing is fetched at runtime, so the stacks resolve to whatever the operating system ships.

The scale is eight steps from 12px to 28px (`t0`-`t7`) plus the 13px/1.5 body default. `t0` and `t1` share 12px: the small end is a floor, not a ratio. Uppercase micro-labels carry extra tracking (`.05em` at 12px, up to `.1em` for command-strip keys), and every numeric column uses tabular figures so digits align even outside `mono`.

Long-form prose is capped at 65ch so a note never runs the full width of a dense table.

## Layout

The shell is one centred column capped at 1420px, with page padding `pad` and section gaps `gap`. Cards compose into 2-, 3- and 4-column grids plus 2:1 and 1:2 splits, with breakpoints at 1180px, 900px and 640px.

Spacing is a 4px-based scale (`s1`-`s7`). The density switch re-points the air tokens only - type size never changes with density. Sticky chrome is accounted for: anchor targets get 96px of scroll padding so a skip link never lands under the topbar.

## Elevation & Depth

Depth comes from the surface ramp and a hairline, not from shadow: `surface` on `bg`, `surface2` on `surface`, `surface3` on `surface2`, each separated by a 1px `line` border. Shadows are reserved for overlays and status glows. The inspector drawer uses the one shadow token, `0 1px 2px rgba(0,0,0,.3), 0 8px 24px rgba(0,0,0,.45)`; the command palette uses a deeper one-off, `0 24px 64px rgba(0,0,0,.55)`. A live dot glows with an 8px blur of its own hue. Cards never lift.

## Shapes

Radius is a two-step scale: `sm` 7px for controls and focus rings, `base` 10px for cards, panels and the palette. Pills, chips and badges are fully round (99px); small inline controls use 4-6px and flow nodes use 9px. Compact re-points the palette radius to 8px while the card radius stays at 10px.

## Motion

Buttons and links answer hover at 120ms, restricted to colour, background-color, border-color and opacity; a pressed button scales to .96. Looping motion is reserved for status: the live dot pulses at 2s, the scan stage at 1.1s, and a hot flow edge dashes at 1.1s. Charts never animate. Every transition and animation above is dropped under `prefers-reduced-motion: reduce`.

## Accessibility

Every interactive element keeps the focus ring: 2px `focus`, 2px offset, `sm` radius. Never remove it without an equal replacement.

The page keeps a skip link that is visible only on focus, landmarks (`header`, `nav`, `main`), labelled navigation, `aria-label` on icon-only controls, and `aria-hidden` on decorative SVGs.

`faint` is the floor for secondary text, not decoration: it measures 5.36:1 on the dark ground and 5.10:1 on `surface`. Do not ship text below 4.5:1.

## Do's and Don'ts

- Do consume the semantic aliases (`good`, `warn`, `bad`, `accent`, `unknown`, `focus`) instead of a raw hue.
- Don't transition `all`; name the properties.
- Don't use colour as the only carrier of a state.
- Don't render an unmeasured value in red; an unknown state is neutral.
- Don't change type size for density; density changes air.
- Don't animate a chart.
- Don't add a webfont or a runtime asset; the page ships offline from `web/vendor`.
