# UI review - web-quality-audit (npx ui-skills get web-quality-audit)

## Score: 7/10 - source-inspected, not Lighthouse-measured

No browser or Lighthouse is available in this session, so this is the skill's
"source smoke test" path, not a rendered-page audit. Measured findings and code
hypotheses are kept apart below.

| Category | Verdict | Evidence |
| --- | --- | --- |
| Performance | unverified | no images or webfonts to optimise (0 KB font payload, embedded assets); the 1 Hz full-snapshot re-render is an INP risk that has never been traced |
| Accessibility | improved this session | <ul><li>skip link: **added** (`<a class="skip" href="#main">` plus `id="main"` on the landmark), the deduction three skills shared</li><li>focus visible: pass</li><li>keyboard: nodes handled; palette trap unverified</li><li>contrast: faint text fixed to 5.15:1</li><li>labels: search input unverified</li><li>lang: unverified</li></ul> |
| SEO | N/A | a loopback operator monitor has no search audience; the skill's SEO checks do not apply |
| Best practices | pass | local-only HTTP, no third-party scripts, no console errors in tests |
| Agentic browsing | N/A | not a public site |

## Fixes

1. Confirm `<html lang="en">` and a single `<h1>` per page.
2. Trace the 1 Hz render cost (Chrome DevTools performance trace) before claiming performance.
3. Label the search input.

## Limits

Everything in the Performance row is a hypothesis from code, not a measurement:
the skill itself insists runtime evidence localises source inspection, and this
session has no runtime. The audit is therefore partial by construction.
