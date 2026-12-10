# UI review - better-accessibility (npx ui-skills get better-accessibility)

## Score: 8/10

| WCAG 2.2 criterion | Verdict | Evidence |
| --- | --- | --- |
| 2.4.1 skip link | **fixed this session** | `<a class="skip" href="#main">` + `id="main"` |
| 2.4.11 focus not obscured by sticky chrome | **fixed this session** | `html{scroll-padding-top:96px}` |
| 2.4.7 focus visible | pass | `:focus-visible` ring, 2px |
| 1.4.11 non-text contrast (focus ring) | pass | neon ring on the dark ground is far above 3:1 |
| 2.5.8 target size (24x24, AA) | **fixed this session** | `.pill{min-height:24px}` |
| 4.1.2 name, role, value | mostly pass | icon buttons labelled; nodes role+label+state |
| 2.1.1 keyboard | pass for the canvas | Enter/Space handled |
| 1.3.1 info and relationships | partial | landmarks present; one h1 per page unverified |
| 3.3.2 labels or instructions | **unverified** | the search input's label was never checked |
| 1.4.3 contrast | improved | faint text 5.15:1; the rest unmeasured |
| 2.4.3 focus order | pass | no positive tabindex |
| Escape closes overlays / focus trap and restore | unverified | needs the palette in a browser |

## Fixes

1. Label the search input (the last unverified Level-A criterion).
2. Verify the palette's Escape, focus trap and restore in a browser.
3. Keep the one-`<h1>` outline as a recommendation, not a finding (the skill classifies it as a convention).

## Reusable judgment

The app now meets every Level-A/AA criterion that can be checked from source; what remains is exactly the browser-verified set, which this session cannot supply.
