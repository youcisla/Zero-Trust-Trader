# UI/UX Audit — Zero-Trust Dashboard

Audit of the dashboard surface as it stood before the transformation, with
severity, root cause, user impact and disposition. Evidence: baseline
screenshots and probe data in `docs/ui-review/baseline/`, per-lane rubric
scores in `docs/ui-review/*.md`, and the running aggregate in
`docs/ui-review/00-aggregate.md`.

## Scope and inventory

The dashboard is a single-file front end: `dashboard/web/index.html` (React 18 +
htm + ECharts, all vendored under `dashboard/web/vendor/`, no build step),
served by the Rust axum server in `dashboard/src/main.rs`, which embeds the HTML
with `include_str!`. It is local-only and read-only; the one write,
`POST /api/scan`, is token-guarded. Nothing in this audit changes the trading
engine, the snapshot contract or the security boundary.

Eight hash routes, plus legacy aliases and two static pages:

| Route | Key | Aliases |
| --- | --- | --- |
| Command | 1 | overview |
| Pipeline | 2 | flow |
| Research | 3 | |
| Universe | 4 | heatmap |
| Trials | 5 | |
| Account | 6 | performance |
| Desk | 7 | |
| Ops | 8 | |

Plus `/architecture` (static page) and `/api/report/latest`.

## Method

1. Read the repository, `dashboard/API.md`, `dashboard/DESIGN.md` and the
   existing UI tests.
2. Ran the release build locally and drove it with Playwright at 320, 390,
   768, 1024, 1440, 1920 and 2560 px.
3. Captured baseline screenshots of all eight routes at desktop, tablet and
   mobile widths and recorded computed styles, DOM boxes, console errors and
   failed requests (`docs/ui-review/baseline/audit.json`).
4. Scored the surface against 27 independent UI rubrics
   (`docs/ui-review/00-aggregate.md`), each one a separate lane file.
5. Fixed the root causes, then re-ran the same probe against the rebuilt app
   (`docs/ui-review/after/audit.json`).

## Findings

Severity: **S1** blocks reading or using the page, **S2** materially hurts
usability, **S3** inconsistency or polish.

### S1

| # | Finding | Root cause | Evidence |
| --- | --- | --- | --- |
| 1 | At 768px the topbar wrapped to 91px and the nav to 80px, stealing vertical space and breaking the shell's rhythm. | The topbar was a single flex row with no wrap strategy; the nav was a flat inline list. | baseline probe, `w768` rows |
| 2 | On phones, the research and trials tables were clipped off the right edge instead of scrolling. | Tables were laid out at full width inside cards with `overflow:hidden`. | baseline probe, `w390 research/trials` |
| 3 | The desk page's state-tab content was clipped at mobile widths. | Fixed-height tab container. | baseline probe, `w390 desk` |
| 4 | Navigating directly to `#/trials` while the first snapshot was in flight threw `Cannot read properties of null (reading 'research')` and blanked the page into the error boundary. | The page read `data.research` before `data` existed; only `d` was guarded. | reproduced against the final build; fixed and covered by a new test |

### S2

| # | Finding | Root cause | Evidence |
| --- | --- | --- | --- |
| 5 | The aggregate UI score was ~67.7/100 across 27 rubrics. | Structural gaps shared by several rubrics: colour-only data, unvirtualised lists, missing URL state, canvas charts without text alternatives, small targets. | `00-aggregate.md` |
| 6 | Light theme failed AA in several places: `--neon` text 4.14:1, amber/warn badges ~4.0:1, red badges ~4.27:1, the bell pill 4.14:1. | Badge text used the raw accent on a 10% wash of itself; light `--neon` was tuned for fills, not text. | contrast matrix, both themes |
| 7 | Charts stayed dark-themed in the light theme: axis labels were pale grey on white. | The canvas palette was a hardcoded object of dark-theme hex values; canvas cannot inherit CSS custom properties. | `C = {neon: "#3fb8a6", ...}` before the fix |
| 8 | The ECharts y-axis labels were clipped on the trials chart at phone widths. | A fixed 46px grid gutter regardless of label width. | `w390 trials` screenshot |
| 9 | Command-palette focus escaped the dialog on Tab despite `aria-modal="true"`. | No focus trap. | keyboard probe |
| 10 | Single-key shortcuts (`1`–`8`, `?`) had no off switch and no pointer route into the palette. | Only a bare document keydown handler. | WCAG 2.1.4 |
| 11 | Card header captions truncated the statistics they exist to convey (`… · Bonferroni t over 254 129 trials`). | `white-space:nowrap; text-overflow:ellipsis; max-width:60%`. | `span.note` clip entries |
| 12 | The system-state strip wrapped as a ragged inline row at ≤900px, separating labels from their values. | Flex wrap with no per-cell structure. | `w390 command` screenshot |

### S3

| # | Finding | Root cause |
| --- | --- | --- |
| 13 | Type sizes were fragmented (half-steps, mixed 10.5/11.5px), with no ascending scale. | Ad-hoc values accumulated per component. |
| 14 | The model id in a desk node ellipsized with no way to see the full text. | Missing `title`; narrow flex child. |
| 15 | Hour labels in the 24-column heatmap clipped at phone widths. | 24 columns cannot fit 14px labels in ~10px cells. |
| 16 | The pipeline graph's node buttons shrank to 49×21 at 320px. | The SVG scales with its width; viewBox geometry was below the 24px target minimum. |
| 17 | The heatmap `.cell` height rule leaked onto the state strip's `.cell`, clipping the strip at every width. | Unscoped class name shared by two components. |

## Non-findings (checked, no change needed)

- No horizontal page scroll at any width after the shell rebuild (0/56 runs).
- No console or page errors after the fixes (0/56 runs).
- No broken images, no failed requests.
- The `.sr-only` 1px clip and the ellipsized `.dmodel` are intentional; the
  hidden text is real and the model id keeps a `title` plus its full DOM text.

## Prioritized plan

The ordered work list lives in `UI_IMPROVEMENT_PLAN.md`; validation evidence
and residuals live in `UI_VALIDATION_REPORT.md`.
