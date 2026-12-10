# UI review - frontend-design (npx ui-skills get frontend-design)

## Score: 8/10 - a real identity; three of the skill's "tells" are present but genre-justified

## The subject, grounded

A zero-trust trading console for one operator: verify the engine is alive, read
its verdict, know what it holds. The world is a trading floor and a terminal -
not a SaaS marketing page.

## Distinctive choices (what is not templated)

- The **pipeline canvas** with per-edge counts and a click-to-inspect drawer is a
  signature element that could not belong to another product.
- The **verdict strip** carries the answer above the fold on every page.
- **Honest empty/unknown states** ("no engine state", amber staleness) are part
  of the visual language rather than afterthoughts.
- Restraint: one accent per meaning, no gradients, no emoji headings.

## The skill's tells that are present

1. **Monospace for small data labels** - but this is a terminal; mono *is* the
   subject, not a default borrowed from a template.
2. **ALL-CAPS labels** - a convention of instrument panels; acceptable, though
   sentence case would be more legible at 11px.
3. **Middle-dot meta strings** (`· gate · 1000 perms`) - a real default habit;
   the same information reads better as separate labelled fields.

It does *not* fall into the cream/serif/terracotta cluster, the acid-green-on-black
cluster, or the identical-rounded-cards kit - it has its own structure.

## Fixes

1. Replace the middle-dot meta strings with labelled pairs or a small definition list.
2. Try sentence case for the smallest labels; keep caps only for table headers.
3. Give the type scale a real ratio (shared with interface-design's finding).

## Limits

The skill's render-and-look step needs an inline rendering tool, which this
session has none of; the review is therefore code-based, as it permits.
