# UI review - better-colors (npx ui-skills get better-colors)

## Score: 7/10 - the system is disciplined; three token findings

The skill's rule is "never report a contrast value you did not measure", so the
contrast table below is mostly `Not verified` on purpose.

## Measured pairs

| Pair | Value | Verdict |
| --- | --- | --- |
| faint text `#6c7782` on page `#0e1116` | **4.13:1** | failed AA - fixed this session to `#7c8794` (**5.15:1**) |
| faint text `#7c8794` on card `#151b23` | 4.78:1 | passes AA |
| every other text/background pair | Not verified | needs a browser or the rendered DOM |

## Findings (the skill's "before you finish" patterns)

1. **Hex literals in code where tokens exist.** The chart constant object in
   index.html (around :1267) repeats colours as hex (`neon`, `cyan`, `red`, ...)
   alongside the CSS custom properties. A chart cannot read CSS variables, so
   this needs a declared bridge (read the computed style once), not a second copy.
2. **Semantic names carrying a hue.** `cyan`, `magenta`, `amber`, `red` name
   values, not jobs. The skill wants primitives named by hue and *semantic*
   tokens (`--color-warn`, `--color-bad`) as the only tier components use.
3. **Text on alpha.** The drawdown axis label is `rgba(255,77,94,.65)` - contrast
   depends on what is behind it; use a solid token or measure the rendered pair.

Passing: "one colour, one meaning" looks disciplined (one accent per state), and
the contrast fix I applied changed lightness only, which is the channel that
responds.

## Limits

Dark and light themes both exist; whether they switch by `prefers-color-scheme`
or a class is not verified. No palette ramp is generated here - the project's
hex notation is kept, as the skill requires.
