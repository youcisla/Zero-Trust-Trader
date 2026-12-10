# UI review - ux-heuristics (skill loaded in the main thread, not an agent)

## Score: 7/10 (band 6-8: several failed diagnostic rows)

Quick Diagnostic, applied to the Zero-Trust Console:

| Question | Verdict | Severity |
| --- | --- | --- |
| Tell what site/page this is immediately? | pass: topbar, title, nav highlight | - |
| Is the main action obvious? | partial: clear on `#/command`, ambiguous elsewhere | 2 |
| Is the navigation clear? | pass: 8 labelled pages, `1-8`, `?`, `Ctrl-K` | - |
| Can I find the search? | partial: only via the palette | 1 |
| Does the system show what is happening? | pass: stages, amber staleness, scan outcome, engine age | - |
| Are error messages helpful? | pass: alerts carry the cause, FAILED names the stage | - |
| Can users undo or go back? | partial: a running scan cannot be cancelled | 2 |
| Does it work without hover? | partial: card notes live in `title=` | 1 |
| Are all interactive elements labelled? | unverified: nav and the close button are; the rest needs the a11y lane | 2 (assumed) |
| Anything that makes me think "huh"? | partial: `bar`, `z_crit`, `margin`, `stand down` are jargon | 1 |

10 - 2 - 2 - 1 - 1 - 1 = **7**.

## Fixes to reach 10/10

1. `aria-label` on every icon-only control (the a11y lane owns the list).
2. A cancel path for a running scan - a real feature, and it must not bypass the funnel lock.
3. A visible search affordance or a `Ctrl-K` hint in the topbar.
4. Render card `note` text inline instead of hover-only.
5. A one-line glossary tooltip for `bar`, `z_crit`, `margin`, `stand down`.

## Reusable judgment

Strong where monitors usually fail (status honesty, error causes); weak where operator
surfaces usually fail (control labelling, cancel, discoverability). Fixes 1-2 are worth
more than 3-5.
