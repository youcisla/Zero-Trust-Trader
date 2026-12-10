# Lane: web-design-guidelines (vercel-labs)

Run by a real sub-agent in parallel with three other lanes, against the pinned
Vercel snapshot (commit `434b7f9`, SHA-256 verified).

**Overall: 74/100**

| Criterion | Score |
| --- | --- |
| Accessibility | 66 |
| Focus states | 72 |
| Forms | 79 |
| Animation | 88 |
| Typography | 87 |
| Content handling | 82 |
| Images | 92 |
| Performance | 76 |
| Navigation & state | 55 |
| Touch & interaction | 70 |
| Safe areas & layout | 78 |
| Dark mode & theming | 60 |
| Locale & i18n | 60 |
| Hydration safety | 92 |
| Hover & interactive states | 85 |
| Content & copy | 80 |
| Anti-patterns | 68 |

**Highest-severity findings**
- `index.html:1569` - `role="img"` on the interactive pipeline SVG prunes the
  nine keyboard-focusable nodes from the accessibility tree.
- `index.html:1722` - inspector drawer is a dialog with no focus move, no
  focus return and no Escape handler.
- `index.html:2033` - tablist without panels, `aria-controls` or arrow keys.
- `index.html:2288` - universe tiles carry their value only in a `title` on a
  non-focusable div.
- `index.html:263` - `.pinput { outline: none }` with no replacement.

**Fix applied:** `role="img"` -> `role="group"` on the pipeline SVG (one token,
restores every node to AT). Guarded by the 43/43 node suite.
