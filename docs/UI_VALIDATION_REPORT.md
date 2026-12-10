# UI Validation Report

Before/after evidence, measurements and unresolved limitations for the
dashboard transformation. This is a **local laboratory** measurement on the
Windows development machine, not field data.

## How to reproduce

```powershell
# from the repository root
cargo build --release --locked --target-dir target3   # inside dashboard/
$env:ZTT_ROOT=(Get-Location).Path
.\dashboard\target3\release\zero-trust-dashboard.exe --port 8793
# http://localhost:8793

node --test dashboard/tests/ui.test.cjs
```

The browser probe (`ztt_audit2.py` in the session temp dir) drives Playwright
over 8 routes × 7 widths and writes `docs/ui-review/after/audit.json` plus
screenshots to `docs/ui-review/after/shots/`.

## Test results

| Suite | Before | After |
| --- | --- | --- |
| `node --test dashboard/tests/ui.test.cjs` | 43 pass | **45 pass, 0 fail** |

The two tests added after the baseline are regression guards for defects found
by the browser probe: a route must render with `data = null` (every snapshot
field read in Trials is guarded by `data &&`), and the router must strip the
hash query so view state (`#/trials?verdict=WINNER`) routes correctly while
the pages that own the state sync it.

## Responsive / layout probe

8 routes × 7 widths (320, 390, 768, 1024, 1440, 1920, 2560) = 56 runs.

| Metric | Baseline | Final |
| --- | --- | --- |
| Horizontal page scroll | several widths | **0 / 56** |
| Console errors | 0 | **0** |
| Page errors | 0 (the Trials crash was intermittent on first paint) | **0** |
| Overflowing elements | present | **0** |
| Text below 11px | present | **0** |
| Targets below 24×24 | graph nodes at 320 | **0** |
| Topbar height | 91px at 768 | **46px ≤768, 48px above** |
| Sidebar | 80px wrapped nav | **248px ≥1024, off-canvas below** |
| Page title (`h1`) | absent (no real h1) | **20px phone / 24px+ above** |

Remaining clip entries in the final probe, both intentional:

- `span.sr-only` (134×1) at every width: the visually-hidden technique.
- `span.dmodel` at 1024/1440: the model id ellipsizes, keeps its full DOM text
  and gains a `title`.

## Contrast

Runtime probe that composites each element's text over its real background
chain (alpha included), in both themes, across all routes.

| Theme | Pairs checked | Failures |
| --- | --- | --- |
| Dark | 28 | **0** (lowest 4.88) |
| Light | 28 | **0** (lowest 4.51; `th` 5.07) |

Fixed this round:

| Pair | Before | After |
| --- | --- | --- |
| Light `--neon` text | 4.14:1 | **5.80:1** (`#0a7268` on white) |
| Light amber badge / bell | ~4.00–4.14:1 | **≥4.5:1** (`--amber-ink #7a4c07`) |
| Dark red badge | 4.27:1 | **≥4.5:1** (`--red-ink`) |
| Light table header | verified 5.07:1 | unchanged |

A naive parser reported light `th` at 1.53:1; that was a probe bug (Chrome
serializes `color-mix()` as `color(srgb …)` with 0–1 components). The
corrected parser confirms 5.07:1.

## Performance (local lab, desktop 1440×900, Chromium)

| Route | LCP | CLS | Long-task total (load) | TBT |
| --- | --- | --- | --- | --- |
| Command | 0.58s | 0.081 | 501ms | 301ms |
| Trials | 0.56s | 0.003 | 453ms | 303ms |
| Desk | 0.70s | **0.441** | 152ms | 102ms |

- LCP target (≤2.5s) is met with a large margin.
- CLS target (≤0.1) is met on Trials and Command. **Desk misses it**: the single
  shift at ~615ms is the first snapshot arriving and reflowing the card stack
  (the observatory grid grows ~83px, pushing two cards and the footer). This is
  a one-time data-arrival reflow, not an ongoing jitter. Attempting to reserve
  its exact height before data arrives would hardcode a layout guess; it is
  left as a documented residual instead.
- INP is not reported: measuring it needs field interaction data, and this
  environment has no field traffic. Long tasks at load are the main-thread cost
  of React + ECharts boot, not interaction latency.

## Themes

Chart options read back from the live ECharts instance:

| Theme | Axis label | Text | Equity line |
| --- | --- | --- | --- |
| Dark | `#7c8794` | `#a3adb8` | `#3fb8a6` |
| Light | `#616a74` | `#4a545e` | `#0a7268` |

## Accessibility

Verified with the browser probe and static checks:

- Contrast (above), both themes.
- Target size ≥24×24 at all widths.
- Focus-visible ring on every control; dialog focus trap, Escape and focus
  return; tablist keyboard pattern; skip link.
- Semantic structure: one `<h1>` per route, labelled nav, `role="group"` on the
  interactive pipeline SVG, `role="img"` with data labels on tiles/heat cells,
  `role="status"` announcements limited to connection state.
- `color-scheme` per theme; reduced-motion honoured.

**Not verified:** actual screen-reader output (NVDA/VoiceOver) and text
spacing/reflow at 200% zoom. No assistive technology is available in this
environment, and claiming those passes without running them would be false.

## Aggregate rubric position

27 independent rubrics scored the original surface at a mean of ~67.7/100
(`docs/ui-review/00-aggregate.md`). This round fixed the recurring deductions
those rubrics named (colour-only data, contrast, target size, focus
management, shortcut switch, chart theming, first-paint crash). The aggregate
has not been re-scored lane by lane, and three structural requests remain open
by design: URL view state, list virtualisation and chart text alternatives.
Those are redesigns, not patches, and are recorded as the owner decision in
the ledger.

## Unresolved limitations

1. Desk CLS 0.44 on first snapshot arrival.
2. No virtualisation for large tile/heat grids (260 tiles render fine today).
3. Screen-reader and zoom reflow not manually verified.
4. INP has no field measurement here.

Closed in the residual round (verified against the rebuilt release server):

- **Chart text alternatives.** Every ECharts option passes a factual `desc`
  and ECharts' aria module writes it into the chart container's `aria-label`,
  read back live as *"equity curve, 87 observations"* and *"cumulative trials
  over time, 400 ledger rows…"*.
- **URL-encoded view state.** `#/trials?q=…&verdict=…&page=…&size=…` and
  `#/desk?tab=…&sel=…` survive reload, update on every filter/tab/selection
  change, omit default values, clamp out-of-range pages, and the router strips
  the query so legacy aliases (`#/flow`) and unknown routes keep working.
