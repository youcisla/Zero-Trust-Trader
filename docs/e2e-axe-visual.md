# Browser e2e / axe / visual harness — Sprint 7 proposal, implemented zero-dep

Closes the harness half of **TEST-02** ("no e2e / a11y / visual tests")
and gives **UX-24** (viewport 360–1920, screenshots UNVERIFIED) a
repeatable capture route. It does **not** by itself close either
finding: that needs runs against a Preview/local build, eyeballed
screenshots, and baselines blessed by a human (G5/G6 unchanged).

## Decision: no heavy dependency (for now)

| Option | Cost | What it buys |
|---|---|---|
| **This harness** — system Chromium over CDP, Node ≥22 built-ins (`fetch`/`WebSocket`) | 0 deps, 0 lockfile change, ~2 files | Navigation, rendered text/label assertions, keyboard walk, screenshots, console/page errors, axe-lite subset, optional real axe-core injection |
| Playwright + `@axe-core/playwright` | ~150 MB browser download, new devDeps, CI cache, binary artefacts (push tool rejects binaries) | Auto-waiting, traces, pixel-diff (`toHaveScreenshot`), cross-browser, mature selectors |
| Puppeteer | Similar download unless `puppeteer-core` + system Chrome | Nicer API than raw CDP, still no pixel diff/axe built in |

Recommendation: run this harness now (it works today, in this repo's
zero-dep test culture); adopt Playwright only when one of these bites —
pixel-diff tolerance needed, Firefox/WebKit coverage required, or CDP
flakiness appears in CI. The journey spec (`scripts/e2e-lib.mjs`)
ports 1:1 to Playwright tests if that day comes. Real **axe-core** is
the one upgrade worth taking sooner: it is a single JS file, injected
via `E2E_AXE_PATH` (or `node_modules/axe-core/axe.min.js` if the owner
approves adding it as a devDependency — coordinator/owner decision,
not done in this slice).

## Run it

```bash
npm run build && npm run start        # or: npm run dev
node scripts/e2e.mjs                  # localhost:3000, mobile+desktop
node scripts/e2e.mjs --all-viewports  # + 768 / 1920 (UX-24)
node scripts/e2e.mjs --base=https://<preview>.vercel.app   # guest only
node scripts/e2e.mjs --only=guest-login,guest-home
node scripts/e2e.mjs --update-baselines   # after eyeballing the shots
E2E_AXE_PATH=/path/to/axe.min.js node scripts/e2e.mjs     # real axe
```

Coordinator wiring (not in this slice's ownership): add
`"e2e": "node scripts/e2e.mjs"` to `package.json` scripts. Output goes
to `test-results/e2e/` (already gitignored): one PNG per
journey × viewport, `report.json`, `manifest.json`. Exit codes:
`0` pass, `1` failures, `2` skip/setup (no Chromium, unsafe base) —
a skip is never reported as a pass. Chromium is found via
`CHROME_PATH`, common system paths, or `/opt/meta-chromium/chrome`.

Safety, enforced in code and unit-tested (`scripts/e2e-sprint7.test.ts`):

- **Read-only.** No mutating step exists; nothing flips the kill-switch,
  posts a paper trade, or places an order.
- **No AI spend.** `/api/decision` and `/api/scan` are blocked inside
  the browser by default. `--allow-ai-endpoints` is refused off
  localhost. Consequence: the home dashboard's scan panel renders its
  unavailable state in default runs — that is the honest guest state
  under this policy, and the screenshot is labelled by journey id.
- **Non-local = guest only.** Fixture cookies and AI endpoints are
  refused against any non-local base (session-leak / Real-account risk).

## Journey states (screenshot spec)

Defined in `scripts/e2e-lib.mjs` (`JOURNEYS`); each is shot at
360×740 (×2 DPR) and 1280×800 by default, 768×1024 and 1920×1080 with
`--all-viewports`, reduced-motion emulated, animations frozen.

| State | Journeys | Gate |
|---|---|---|
| guest | `/`, `/markets`, `/decide/AAPL`, `/portfolio`, `/evidence`, `/risk`, `/login`, `/login?account=demo`, `/privacy`, `/terms`, `/mentions-legales` | runs anywhere read-only |
| expired-or-error | `/login?error=invalid_state`, `/login?error=etoro_denied` (raw code must not render) | runs anywhere |
| guest+api-error | `/` and `/markets` with every `/api/*` failed in-browser | runs anywhere |
| connected-real | `/portfolio?connected=1&account=real`, `/?connected=1&account=real` — must show "Real account · read-only" | fixture session only |
| connected-demo | `/portfolio?connected=1&account=demo` — must show "Demo account · optional" | fixture session only |
| connected-real+kill-switch-on | `/risk` with emergency stop ON | **manual only** |

Connected states need `E2E_COOKIES_FILE`: a JSON array of cookie
objects kept **outside the repo**, from a fixture/test eToro account —
never the owner's Real session, never in CI secrets as a live token if
that can be avoided, and only against localhost (enforced). Without
it those journeys print `SKIP` with the reason. The kill-switch-ON
shot is manual because producing it means mutating operator risk
state: do it on a local/fixture instance, screenshot `/risk` plus the
AppShell banner, attach to the PR, then turn it back off and verify.
Remaining connect-error codes (`token_exchange_failed`,
`id_token_invalid`, `id_token_missing`, `callback_failed`) share the
same banner component as the two photographed ones; add journeys if
their copy diverges. Loading/checking and empty-ledger states are
timing-dependent; the api-error journeys cover the deterministic
error surface, and a seeded-fixture ledger is the route to empty vs
populated evidence shots (future work, needs the durable store).

Every app-page journey asserts its canonical labels (Real/Demo/Paper/
"Not financial advice") in rendered text and rejects overclaims
(guaranteed profit, live trading on). The login journey also does a
12-Tab keyboard walk and records the focus trail in `report.json`.

## Axe: lite subset vs real axe-core

Default **axe-lite** checks rendered DOM for: `html-lang`,
`document-title`, single `h1`, heading order, duplicate ids,
`image-alt`, control accessible names, form labels, positive
`tabindex`, aria-hidden focusables, table captions. It does **not**
check colour contrast, target size, focus visibility, or most WCAG
rules — a green axe-lite run is evidence about that subset only, and
`report.json` records which mode ran. With `E2E_AXE_PATH` set, real
axe-core runs WCAG 2.0/2.1/2.2 A+AA tags and critical/serious
violations fail the run. Static source tests
(`a11y-labels-sprint5`, `a11y-sprint6`) remain the regression net for
copy/markup; this harness is the rendered complement, not a replace.

## Visual baselines

`--update-baselines` copies shots + a SHA-256/dimension manifest to
`test-results/e2e-baselines/`; later runs report
unchanged/changed/new/missing (`--fail-on-visual-change` to gate).
This is **byte equality, not a pixel diff**: any data, clock, or
font-rendering change flips the hash, so treat "changed" as "look at
it", and bless baselines only after eyeballing. Baselines are not
committed (binary files are rejected by the push tool; live data
makes committed shots stale on arrival) — the durable evidence is the
PR-attached screenshot set plus `report.json`. If pixel-diff with
tolerance/masking becomes a requirement, that is the Playwright
trigger above. Known flake sources: delayed Yahoo prices, news
headlines, fetched-at timestamps, the Three.js orb (reduced-motion +
animation freeze mitigate; mask/hide the canvas if it still churns).

## CI proposal (needs `workflows` permission — currently blocked)

When Next CI exists: build → start on localhost → run
`node scripts/e2e.mjs --all-viewports` with the runner's preinstalled
Chrome (`CHROME_PATH`), upload `test-results/e2e/` as an artefact,
fail on exit 1. Guest journeys only in CI; connected/manual states
stay local-fixture evidence. Until then this is a local/Preview gate
run by the implementing agent and re-run by the G5 reviewer.

## Verification status

Unit tests: `scripts/e2e-sprint7.test.ts` (in `npm test`). Browser
run: see the Sprint 7 slice report for the base actually exercised —
shots against a local build or Preview, or an explicit SKIP reason.
No screenshot in this slice is claimed as before/after evidence for
G0 until a human has eyeballed it.
