# Browser audit - Playwright against the live dashboard (localhost:8788)

Playwright (Python, chromium) was already installed on this machine; this is the
first rendered-page evidence in the whole review.

## Results

| Check | Result |
| --- | --- |
| `<html lang>` | `en` - pass |
| `<h1>` on the command page | **[] - none** (finding: no page has a level-one heading) |
| Skip link in the served page | none - **the running binary predates this session's fixes** |
| Ctrl-K palette opens | yes, and focus lands inside it (`INPUT.pinput`, `focusInside: true`) - pass |
| Escape closes it | yes - pass |
| Focus restored to the trigger on close | no: it lands on `BODY` (minor, 2.4.3-ish) |
| Rendered contrast failures | 11 distinct pairs reported, of which 3 are script artefacts (see below) |

## Contrast, measured in the rendered page

The dominant real failure is the faint text `rgb(108,119,130)` (`#6c7782`):

| Pair | Ratio | Verdict |
| --- | --- | --- |
| faint on page `#0a0c0e` | **4.29** | fails AA (4.5) |
| faint on surface `#101317` | **4.08** | fails AA |
| faint on surface2 `#14181d` | **3.90** | fails AA |

This confirms from the browser what I computed by hand (4.13). The source already
carries the fix (`#7c8794`, 5.15:1) - the served page is stale because the
dashboard binary embeds `index.html` at build time and was last built before the
change.

## Script limitation, stated

Three reported pairs (bell, badge pass, badge info) show foreground equal to
background at ratio 1. They are artefacts: the probe takes the nearest
non-transparent background colour without compositing its alpha, so a 12% tint
reads as a solid fill. They are not defects.

## Findings

1. **No `<h1>` anywhere** - a document-outline defect (the topbar brand is not a
   heading). Fix: a visually hidden `h1` per page carrying the route name.
2. **Focus is not restored** to the trigger when the palette closes.
3. The faint-text failures are already fixed in source; a rebuild is needed to
   serve them.
