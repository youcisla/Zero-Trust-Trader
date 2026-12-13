# UI design rule — unslop, always

Every UI, design or copy change in this project runs the **unslop**
method before it ships: audit first, direction second, then fix pass by
pass. No exceptions for "small" screens — small screens get small
refinements, not a skipped audit.

unslop was created by Damir Sokolovsky ([@heydamir](https://x.com/heydamir))
and is licensed CC BY 4.0. Source, credit and install instructions:
https://github.com/heydamir/unslop — keep this credit wherever the
method is used or adapted.

## Vendored in this repo (2026-12-13)

The skill is vendored at `.agents/skills/unslop/` (Codex/Antigravity)
and `.claude/skills/unslop/` (Claude Code), matching this repo's
existing mirrored skills layout. Pinned upstream commit:
`896748a3220f50b16070b065941d9abba9e9b4f3` (`skills/unslop` in
https://github.com/heydamir/unslop). Each copy carries a `NOTICE.md`
with the CC BY 4.0 credit to Damir Sokolovsky and the pinned commit.

Included: `SKILL.md`, `agents/openai.yaml`, and the markdown files
under `references/` — text instructions only, inspected file by file
before copying. Excluded deliberately: upstream `scripts/*.mjs`
(executable code; the optional live-site snapshot and story-video
features need them from upstream, reviewed there before any use) and
`references/refs/*.webp` (binary example images). No upstream script
was run here.

History, honestly: an earlier cloned copy of the upstream repo failed
this workspace's execution-risk check, so its files were not vendored
or run at that time and the method was applied from the documented
README instead. The owner then explicitly approved vendoring after
that disclosure, and the markdown payload above was vendored.

To update: re-fetch `skills/unslop` from upstream at a new pinned
commit, inspect every file, copy the markdown/yaml payload over both
vendored copies, update the pinned commit in both `NOTICE.md` files,
`README.md` and this file, and keep the exclusions unless the owner
approves otherwise after review. Alternative official routes remain:
Claude Code plugin (`claude plugin marketplace add heydamir/unslop`,
then `claude plugin install unslop@heydamir --scope project`) or the
Codex skill installer; the vendored copies are what this repo uses.

## The method, as applied here

1. **Audit.** List every sign of slop with where it lives: purple
   gradients, glows, emoji labels, shouty copy, uneven spacing,
   rainbow data colours, motion that encodes nothing, AI clichés
   (brain/sparkle icons, Free/Premium tiers), overclaims ("real-time",
   "every market"), repeated disclaimers that drown page-specific copy.
2. **Direction.** Character from the product, not a template: a serious,
   evidence-first trading terminal. Plain language. One or two moments
   carry the colour (gain/loss, category coverage); everything else is
   neutral. Signature detail: every claim shows its evidence or says
   "not proven".
3. **Passes, in order:** spacing, colour, icons, copy, type, layout,
   details, visuals, motion. Each pass is small and reviewable.
4. **Verify.** Accessibility, responsive layout, reduced-motion and
   no-WebGL fallbacks, TradingView charts and the Three.js orb keep
   working; mode labels match the real state (see AGENTS.md hard rules).

## Audit record — 2026-12-13

Verdict: already mostly unslopped (design tokens, tabular numerals,
Lucide icons, reduced-motion handling, plain copy; no gradients, glows
or emoji labels). Slop found and fixed in the same change:

- **Copy/direction (high):** Demo was the default account everywhere.
  Now the Real account is the default on connection, read-only, and
  Demo is an optional toggle, labelled "Demo account · optional".
  Paper trading is labelled in plain words: "Paper trading · no real
  orders". The repeated "DEMO · PAPER ONLY" badge (wrong when viewing
  Real) is gone; one header badge names the viewed account, the footer
  carries the disclaimer once.
- **Colour/visuals:** Universe Orb categories desaturated (violet/pink/
  fuchsia dropped for a slate/blue/teal/amber sequence); purple
  `--chart-4` token replaced with slate/blue; warn colour reserved for
  kill-switch/stale/error, not neutral read-only facts.
- **Motion:** the orb's idle rotation and pulse encoded nothing and
  were removed; it redraws only for category highlight. Reduced-motion
  and save-data still skip the Three.js chunk entirely.
- **Icons:** Brain/Sparkles AI clichés replaced (ListChecks, ArrowRight);
  Markets/Evidence nav icons now Globe/FileCheck2.
- **Copy clichés/overclaims:** "DeepSeek (Free) + Jev (Premium)" →
  "DeepSeek vote + Jev vote"; "real-time news" → "news with sources";
  "every market / search everything" → "search the catalogue" with the
  real count; "is the bot actually any good?" → "Recorded decisions".
- **Type/details:** page headings semibold with tight tracking instead
  of flat bold; equity figure the same size on Overview and Portfolio;
  login card radius/shadow aligned with other cards; "Why it changed"
  renamed "What this does not prove", because that is what it says.

Kept as-is, deliberately: token system, tabular numerals,
skeleton/empty/error states, "nothing invented while disconnected"
empty states, kill-switch prominence, TradingView charts, orb fallback.
