# UI review - interface-design (npx ui-skills get interface-design)

## Score: 7/10 - the intent is systemic; the type scale is not

Applying the skill's own sequence to the console:

## Intent (as the product states it)

- **Who:** the owner-operator of a trading engine, at a desk, checking whether the
  system is alive, what it decided, and what it holds.
- **Verb:** verify - not explore, not configure.
- **Feel:** cold, dense, honest - a trading floor, not a notebook. The console's
  mono face, dark ground and one-accent-per-meaning palette follow that intent
  consistently, which is what the skill asks for first.

## Domain exploration (short)

- **Domain words:** gate, bar, trials, stand-down, consent, survivor, tail, stale.
- **Colour world:** terminal green, amber warning lamps, red tape, the gray of a
  quiet room. The palette is faithful to it.
- **Signature:** the nine-stage pipeline canvas with live per-edge counts - it
  could not exist for another product. That is the strongest craft element here.
- **Defaults avoided:** no gradient hero, no card soup, no emoji headers.

## Findings

1. **No type ratio.** One mono family, many 11px labels: the scale is mush at the
   low end (the skill's own 14px-base 1.25 example: 11 / 14 / 16 / 18 / 22 / 28).
2. **Focal point per view.** `#/command` has one (the verdict strip); on the data
   pages several cards compete equally - the skill's "parking lot" case.
3. **Token names describe values, not a world** (`--neon`, `--amber`): the same
   finding as better-colors.
4. Weight and opacity are used well (labels demoted, values prominent) - one of
   the skill's strongest requirements is already met.

## Fixes

1. Define a real type scale from a 14px base at 1.25 and move every label onto it.
2. Name the one focal element per page and make it win (size or surrounding space).
3. Rename accent tokens by role, keep hue names as primitives only.

## Limits

The skill's "render it when you can" step needs an inline rendering tool; this
session has none, so the review is code- and token-based, as the skill permits.
