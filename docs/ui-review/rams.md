# UI review - rams (npx ui-skills get rams)

## Score: 62/100

Unverified rows are counted as failures (the skill's conservative reading). Evidence is from index.html at this commit.

| Check | WCAG | Verdict | Evidence |
| --- | --- | --- | --- |
| Images without alt | 1.1.1 | pass | no `<img>` in the app; all icons are inline SVG |
| Icon-only buttons | 4.1.2 | pass | topbar buttons carry `aria-label` (:3006-3015), inspector close `aria-label="close"` (:1690) |
| Form inputs without labels | 1.3.1 | **unverified -> fail** | the search input `.srch` (:288) has no checked label |
| Non-semantic click handlers | 2.1.1 | **unverified -> fail** | the flow node is correct (`role`, `tabIndex`, `onKeyDown`, :1565-1568); the remaining `<div/span onClick>` have not been enumerated |
| Missing link destination | 2.1.1 | **unverified -> fail** | not checked |
| Focus outline removed | 2.4.7 | pass | `:focus-visible` ring (:56); `.srch` replaces the outline with a border colour (:288) |
| Missing keyboard handlers | 2.1.1 | partial | node handled; others unverified |
| Color-only information | 1.4.1 | pass | badges carry words (PASS/FAIL/WINNER), not colour alone |
| Touch target too small | 2.5.8 | **unverified -> fail** | 11px pills may be under 24px |
| Heading hierarchy | 1.3.1 | **unverified -> fail** | h2/h3 exist; an h1 page heading was not confirmed |
| Positive tabIndex | 2.4.3 | pass | none |
| Role without required attributes | 4.1.2 | pass | `role="button"` has `tabIndex="0"` |

Seven of twelve rows pass or hold; five are unverified and counted against.

## Fixes, critical first

1. Label the search input (`<label class="sr-only">` or `aria-label`).
2. Enumerate every remaining `onClick` on a non-interactive tag and convert it to a button or add role/tabIndex/keydown.
3. Ensure one `<h1>` per page and no skipped levels.
4. Raise touch targets to at least 24x24 CSS px (44 recommended).
5. Verify every `<a>` has an href.

## Limits

Rows 3, 4, 5, 9 and 10 need a DOM dump or a browser; the node fixture suite cannot settle them. The 0-100 score is a heuristic review, not the hosted Rams engine (365 scored rules).

---
Local skill: heuristic checks. The full engine runs at https://www.rams.ai
