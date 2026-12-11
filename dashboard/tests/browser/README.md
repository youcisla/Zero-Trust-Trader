# Browser verification harness (durable)

The dashboard's visual/UX evidence must be reproducible from the repository, not
from an agent session's temp directory. These scripts were promoted from session
tooling on 2026-12-10.

## Requirements

- Python 3.12+ with Playwright: `pip install playwright` then `playwright install chromium`.
- The release server running: from `dashboard/`,
  `cargo build --release --locked --target-dir target3` then
  `$env:ZTT_ROOT=<repo>; .\target3\release\zero-trust-dashboard.exe --port 8793`.

## Scripts

| Script | What it does | Output |
|---|---|---|
| `audit_viewports.py <base-url>` | Drives 8 routes × 7 widths (320…2560); records horizontal scroll, overflowing/clipped elements, sub-24px targets, sub-11px text, scroll containers, console and page errors | `docs/ui-review/after/audit.json` + screenshots in `docs/ui-review/after/shots/` |
| `contrast_probe.py <base-url>` | Composites each text element over its real background chain (alpha-aware) in dark and light themes; flags AA failures | stdout matrix |

## Evidence convention

Any UI claim in `docs/UI_VALIDATION_REPORT.md` or the quality rubric (criterion
FP-01/FP-02/FP-03) must cite an output of one of these scripts with its date, e.g.
`audit_viewports.py 2026-12-10: 56/56 rows, 0 horizontal scroll`. Ad-hoc session
scripts are no longer acceptable evidence for scorecard criteria.
