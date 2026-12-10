# UI Improvement Plan

Persistent checklist for the dashboard transformation. Work resumes from the
first unchecked item after any interruption. Server workflow and reproduction
steps are in `UI_VALIDATION_REPORT.md`.

Status legend: [x] done and verified · [~] done, residual documented · [ ] open

## Phase 0 — Discovery and baseline

- [x] Map the stack: single-file React 18 + htm + ECharts front end, Rust axum
      server embedding it, local-only, read-only.
- [x] Enumerate all routes, aliases and static pages.
- [x] Launch the release build locally.
- [x] Baseline screenshots of 8 routes × 3 viewports.
- [x] Probe computed styles, DOM boxes, console, network.
- [x] Score 27 UI rubrics into `docs/ui-review/`.

## Phase 1 — Design system

- [x] Consolidate one ascending type scale (`--t0`…`--t7`).
- [x] Semantic colour tokens with ink/line/wash triples.
- [x] 4/8 spacing scale; radii; breakpoints; focus token.
- [x] Light and dark themes re-point the same names.
- [x] Compact density re-points air only, never type size.
- [x] Chart palette reads live tokens (theme-aware).
- [x] Test: every font size is a token; the six semantic colours declared once.

## Phase 2 — Layout architecture

- [x] CSS Grid app shell: persistent sidebar + main.
- [x] Sidebar 248px, sticky 100vh, grouped nav (Monitor/Evaluate/Operate).
- [x] Off-canvas drawer below 1024px: scrim, focus trap, Escape, scroll lock,
      route-change close, `aria-expanded`/`aria-controls`.
- [x] Topbar 48px (46px phones): breadcrumbs, page identity, search, bell,
      engine pills, timezone; utilities moved into the rail.
- [x] Real `<h1>` + subtitle per route.
- [x] Content max-width and ultrawide gutters.
- [x] Sticky-topbar scroll padding for hash targets.
- [x] Kill glassmorphism; flat rail, solid topbar.

## Phase 3 — Surfaces

- [x] Command, Pipeline, Research, Universe, Trials, Account, Desk, Ops
      checked at 7 widths.
- [x] State strip rebuilt as a matrix at ≤900 (label above value).
- [x] Table overflow made an explicit card scroll region at ≤760, keyboard
      focusable.
- [x] Card captions wrap instead of truncating.
- [x] Heat tiles and pipeline nodes keep accessible names.
- [x] Phone page header stacks title over subtitle.
- [x] Flow graph holds a 520px minimum scale at phone widths.
- [x] Heat hour labels hidden at ≤640 (cells keep aria-labels).

## Phase 4 — Components and interaction

- [x] Buttons, chips, inputs, selects, search, tabs, cards, dialogs, drawers,
      tables, pagination, badges, pills, heat tiles, charts.
- [x] Focus-visible ring everywhere; inputs keep an outline on focus.
- [x] Command palette: Tab trap, Escape, arrow keys, Enter.
- [x] Command palette reachable by pointer; single-key shortcut off switch.
- [x] Reduced-motion support.
- [x] Press/hover feedback with named-property transitions only.

## Phase 5 — Accessibility

- [x] Contrast matrix in both themes, all pairs ≥ AA (computed at runtime with
      alpha compositing).
- [x] Keyboard paths, focus management, dialog semantics, tabs pattern.
- [x] `color-scheme` per theme.
- [x] Target sizes ≥24×24 at every width.
- [x] Colour never alone.
- [x] Canvas charts carry a text alternative: each option passes a factual
      `desc` written into the container's `aria-label` by ECharts' aria module.
- [~] Screen-reader behaviour: semantics verified statically, but no assistive
      technology was available in this environment to claim a manual test.

## Phase 6 — Responsive

- [x] 320, 390, 768, 1024, 1440, 1920, 2560 verified: 0 horizontal scroll,
      0 overflow, 0 small targets.
- [x] Tablet topbar no wrap; mobile drawer sheet.

## Phase 7 — Engineering quality

- [x] Removed `.pill.ghost` dead rules and the scratch `debug.html`.
- [x] Scoped the leaked `.cell` rule.
- [x] Fixed the first-paint null crash on Trials with a guard and a regression
      test.
- [x] Chart colours de-hardcoded.
- [x] View state encoded in the URL hash: trials filters/paging and desk
      tab/selection round-trip; defaults omitted; router strips the query.
- [x] 45/45 tests pass.

## Phase 8 — Performance

- [x] LCP measured: 0.56–0.70s local (target ≤2.5s).
- [x] CLS measured: 0.003 Trials, 0.08 Command, 0.44 Desk on first snapshot
      arrival.
- [~] CLS Desk residual documented; no INP field data is available in this
      environment.
- [x] No unnecessary network requests; the snapshot is the only poll.

## Phase 9 — Visual verification

- [x] Final full audit on the release build: 56/56 runs clean.
- [x] Screenshots in `docs/ui-review/after/shots/` and `shots-v3/`.
- [x] Both themes screenshot-checked.
- [x] Light/dark chart option read back from the live ECharts instance.

## Phase 10 — Deliverables

- [x] `UI_UX_AUDIT.md`
- [x] `DESIGN_SYSTEM.md`
- [x] `UI_IMPROVEMENT_PLAN.md`
- [x] `UI_VALIDATION_REPORT.md`
- [x] Aggregate ledger updated (`docs/ui-review/00-aggregate.md`)
- [x] Final report

## Residuals (not closed in this round)

- The 260 universe tiles and the heat grid are not virtualised.
- Desk CLS 0.44 on first snapshot arrival.
- Overall rubric aggregate remains ~67.7/100 from the 27 lanes, re-scaled by
  the fixes but not re-scored lane by lane; several lanes ask for structural
  redesign (the three items above) rather than patches.
- Screen-reader and assistive-technology verification not performed.
