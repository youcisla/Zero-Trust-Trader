# Vendored skill — unslop

This directory is a vendored copy of the **unslop** skill by
Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed
**CC BY 4.0**. Source: https://github.com/heydamir/unslop
Pinned upstream commit: `896748a3220f50b16070b065941d9abba9e9b4f3`
(path `skills/unslop` in that repo). Keep this credit in any copy
or adaptation, per the licence.

Vendored 2026-12-13 after the owner's explicit approval following
an execution-risk disclosure (an earlier cloned copy had failed this
workspace's execution-risk check and was not vendored or run).

Included: `SKILL.md`, `agents/openai.yaml`, and the markdown files
under `references/` — text instructions only.

Excluded deliberately:
- `scripts/*.mjs` (`snapshot.mjs`, `story.mjs`, `story-path.mjs`) —
  executable code, not vendored and never run here. The optional
  live-site snapshot and story-video features in `SKILL.md` need
  those scripts from upstream; review them there before any use.
- `references/refs/*.webp` — binary example images, not vendored
  (also not pushable through this repo's GitHub push tool).

To update: re-fetch `skills/unslop` from upstream at a new pinned
commit, inspect every file, copy the markdown/yaml payload over this
directory, update the pinned commit above and in `docs/unslop.md`,
and keep the exclusions unless the owner approves otherwise after
review.
