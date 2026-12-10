# UI review - impeccable (npx ui-skills get impeccable)

## Score: 78/100 (7.8/10) - Operate mode

The skill's launcher (`impeccable context`) is not installed in this tree, so per
its own fallback rule I read the project context directly (AGENTS.md, API.md,
index.css/index.html) instead of retrying.

## Mode: Operate

The visitor completes a task - the operator verifies the engine, reads the
verdict and checks the book. On Operate the skill asks for precision and
restraint, scanability, consistency and the real usage scene, not boldness.
That is the right frame for this console and it mostly delivers it.

## Rubric (ten criteria, 10 each)

| Criterion | /10 | Note |
| --- | --- | --- |
| First-glance clarity | 8 | verdict strip leads every page |
| Density / scannability | 8 | consistent cards and tables |
| Typography | 7 | one mono family, 11px labels, no ratio |
| Colour / contrast | 8 | faint text now 5.15:1; other pairs unmeasured |
| Layout / responsiveness | 8 | viewport-fitting grid, no sideways scroll |
| Accessibility beyond colour | 7 | names, landmarks, focus ring; skip link missing |
| Motion | 7 | reduced-motion added; press states unverified |
| State honesty | 9 | null never renders as zero; stale is amber |
| Consistency / design system | 8 | real CSS tokens, but no DESIGN.md |
| Craft / anti-slop | 8 | deliberate, no template chrome |

**Total 78.**

## Findings

1. **No PRODUCT.md or DESIGN.md.** The design system exists only as CSS custom
   properties and comments. The skill's own `document` command generates
   DESIGN.md from code - the right next step so the tokens, modes and rules stop
   being implicit.
2. Typography scale (same finding as three other skills).
3. Token names by hue, not role (same as better-colors / interface-design).

## Reusable judgment

Operate-mode craft is mostly there: the interface is precise, consistent and
honest. Its weakness is systemic documentation, not visual decisions.
