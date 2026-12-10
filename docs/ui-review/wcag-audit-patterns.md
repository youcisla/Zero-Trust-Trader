# Lane: wcag-audit-patterns (wshobson)

Run by a real sub-agent in parallel with three other lanes. Static WCAG 2.2 AA
audit of `dashboard/web/index.html`.

**Overall (static): ~78/100**

| Principle | Score |
| --- | --- |
| Perceivable | 78 |
| Operable | 80 |
| Understandable | 97 |
| Robust | 58 |

No blocker: no keyboard trap, every control named, page language and title
present, skip link and landmarks in place. AA conformance cannot be claimed
yet.

**Highest-severity findings**
- F1 - `CmdStrip` is `role="status"` (atomic polite) and re-renders the engine
  age every second: a screen reader never stops announcing it.
- F2 - gate cells, heat grid, tiles and pips encode information by colour only,
  with details in hover-only `title`s.
- F3 - ECharts canvases have no accessible name or text alternative.
- F4 - bare-key shortcuts (`1`-`8`, `?`) have no off switch.
- F5 - light `--faint` 3.75:1; `.badge.info` ~3.9:1; `.badge.bad` ~3.8:1.
- F8/F9 - palette is `aria-modal` without a focus trap; drawer never takes or
  returns focus.
- F10 - tablist without tabpanels or roving tabindex.

**Fixes applied:** the command strip lost its per-second live region (a
`sr-only` status now announces connection changes only, and the dot is
`aria-hidden`); `.pinput` regained a `:focus-visible` ring; `.srch:focus` no
longer removes the outline; `color-scheme` is declared per theme; the light
`.log` panel now sets an explicit light-on-dark text colour. Guarded by the
43/43 node suite.
