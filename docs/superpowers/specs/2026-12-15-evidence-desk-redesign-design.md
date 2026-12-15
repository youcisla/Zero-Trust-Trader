# Evidence Desk — full UI/UX redesign

Date: 2026-12-15
Status: approved design (direction A), pending implementation plan
Effective model: claude-sonnet-4[1m] (session runtime; Muse/Astra unavailable here)

## Intent

The owner rejected the current UI/UX in full: the guided "journey" layer, colour system, visuals, copy, AI-sounding text, alignment, and overall craft. The product is a serious evidence-first trading terminal; the current UI reads like an onboarding wizard stacked on a dashboard.

This redesign replaces the interface layer end to end with one coherent direction: **Evidence Desk**. Every screen answers one question in a fixed order: verdict → why → evidence → what would change it. No guided journey, no motivational hero copy, no decorative 3D.

## Goals

- Remove the journey framing (JourneyBar, AuthJourney steps/checklists, "before/after auth" walkthrough panels) and replace it with persistent operational status in the chrome and plain inline states on pages.
- Establish a distinct, coherent visual identity: new palette, type pairing, spacing grid, alignment rules, surface hierarchy, icon rules, motion rules.
- Restructure every page around the fixed answer order; improve scanability and density without becoming a Bloomberg clone.
- Rewrite all UI copy with the humanizer pass: plain verbs, no AI clichés, no marketing voice, exact safety labels preserved.
- Fix alignment, spacing, hierarchy and responsive behaviour across all pages.
- Keep every safety rule and account label exact and visible.

## Non-goals

- No backend, API route, data-shape, auth, or trading-logic changes. UI-only refactor.
- No new runtime dependencies, no chart library change (TradingView Lightweight Charts stays), no framework migration.
- No new product features, no live trading, no order entry, no removal of read-only guarantees.
- No new binary assets; icons from `lucide-react`, graphics inline SVG/CSS only.

## Anti-goals

- Looks like the old calm-teal slate dashboard with a fresh coat of paint.
- Onboarding/wizard metaphors, progress steppers, checklists, streak language, gamification.
- Marketing hero ("Explore BTCUSD" CTAs), exclamation marks, emoji, gradients, glows, decorative motion.
- Dense terminal so harsh that first-run comprehension or accessibility suffers.

## Constraints and invariants

- Hard rules in `AGENTS.md` stay: "Real account · read-only" default, "Demo account · optional" only when chosen, "Paper trading · no real orders", "Not financial advice. You can lose money." visible; failed Real read never silently replaced by Demo; fail-closed states (`not_run` = NO_TRADE, unknown fundamentals fail, zero headlines fail, missing fields render "—").
- Real eToro access stays read-only. No live broker order endpoint or UI.
- WCAG 2.2 AA: 4.5:1 text contrast, 3:1 control/focus boundaries, visible focus, 44px targets, reduced-motion respected, keyboard paths intact.
- No secrets, no environment changes. No commits/branches/PR without owner instruction.
- Tests in `scripts/*.test.ts` include structural assertions on UI files (e.g. `ui-sprint7.test.ts`, `auth-sprint7.test.ts`, `a11y-labels-sprint5.test.ts`, `baseline-ui.test.ts`). Tests that guard safety/account labels must be preserved and mapped to the new components. Tests that only pin removed journey structure are updated to pin the replacement status surfaces; safety semantics are never weakened.
- Shared export `validatedConnectionAccount` is used by AppShell, PortfolioClient, RiskClient, LoginPortal, PortfolioPanel. Move it from `JourneyBar.tsx` to a `src/lib/connection-account.ts` module (pure, already tested behaviour) and update imports rather than deleting the logic.

## Approaches considered

- **A. Evidence desk (chosen):** purpose-built terminal skeleton (left rail nav, top status strip, bottom mobile nav) plus a fixed verdict/why/evidence order on each page. Denser than now, calmer than a terminal, polished by alignment and typographic hierarchy.
- **B. Terminal-first:** Bloomberg-style density with every panel compact and visible. Rejected: hurts first-run comprehension and accessibility; larger risk of overwhelming the safety labels.
- **C. Editorial brief:** magazine-like typographic answers with annotated prose. Rejected: reads well but loses live-terminal utility the product needs.

Owner chose A. The journey layer is deleted, not restyled.

## Design

### 1. Visual identity

**Palette.** Replace the blue-tinted slate + teal scheme with an ink-and-paper system and one accent clearly distinct from semantic up/down:

- Neutrals: warm graphite, low chroma. Dark is the primary theme (trader default), light is an equal-quality toggle. Surfaces: background, surface, surface-raised, sunken, with border/border-strong. No gradients or glows.
- Accent: **cobalt** (`oklch` blue, distinct hue from semantic green/red and from info blue by lightness/chroma). Accent marks focus, selected nav item, primary action, links. One accent only.
- Semantic colours: up/down/warn/info reserved strictly for meaning, never decoration. Chart series palette re-derived from the same family, muted.
- All pairs verified against WCAG AA in both themes before merge; ratios recorded in the design-system doc.

**Typography.** Replace Inter with **IBM Plex Sans** (UI) and **IBM Plex Mono** (numbers, tickers, timestamps, code-like data) via `next/font/google`, self-hosted by Next. Distinct scale: display 32–44, page title 28–32, section title 18–20, body 14–15, caption 12, data 13–14 mono. Tabular figures everywhere numbers can tick. Uppercase eyebrows used sparingly, sentence case preferred. Headings `text-wrap: balance`, body `pretty`.

**Spacing and alignment.** 4px base scale. Page max-width 1320px; gutters 16/24/32 by breakpoint. One shared `PageHeader` and `SectionHeader` so every page title baseline, breadcrumb/meta position, and section rhythm align. Cards use one radius scale and one padding rule; tables align numbers right, labels left. No pixel nudges; no mixed button heights.

**Surfaces and elevation.** Flatter than now. Separation by surface step + 1px border; shadow only on overlays/popovers. Cards only where a real grouping exists — not every block wrapped in a card.

**Motion.** 150–180ms state transitions only (hover, focus, expand, theme). No entrance animations, no 3D orb, no animated decoration. `prefers-reduced-motion` removes transforms.

### 2. Shell and navigation

- **Desktop ≥1024px:** left rail 224px fixed, wordmark top, six destinations in plain order with labels and 20px icons (Today, Markets, Decide, Portfolio, Track record, Safety), theme toggle and account state at the bottom. Content column starts on the same baseline for every page.
- **Top status strip:** persistent slim bar above content: current account mode ("Real account · read-only" / "Demo account · optional" / "Not connected"), data freshness, and the paper-trading notice. Replaces JourneyBar. Mobile collapses it to a single readable row that must never truncate the account label.
- **Mobile <1024px:** bottom nav with five primary destinations (Today, Markets, Decide, Portfolio, Safety); Track record reachable from Today and Safety. Current active state uses accent, not colour alone (weight/indicator too).
- Remove: `JourneyBar.tsx` UI and `AuthJourney.tsx` journey components (`JourneySteps`, `BeforeAuthPanel`, `AfterAuthChecklist`, `CanCannot` rewritten as plain scope/consent lists on Login and Portfolio). Keep and improve `AuthReceiptPanel` semantics as the connection status panel where tests rely on it.
- Remove `UniverseOrb` from the UI (three.js dependency stays in `package.json` only if another consumer needs it; otherwise flag for removal separately — do not expand this task to dependency pruning). Replace dashboard orb with a compact universe coverage stat block.

### 3. Page architecture

Every page uses `PageHeader` (title, one-line plain description, optional right-side primary state/meta) and sections in verdict-first order.

- **Today (`/`):** triage workspace, not a hero. Order: (1) status answer line — what you can and cannot do now, with account + safety labels; (2) Needs attention (actionable items/errors, absent when empty); (3) Your accounts snapshot (Real/Demo view rules unchanged, read-only); (4) Market pulse — `HeroChart` with one instrument switcher and a compact breadth/universe stat; (5) Latest decisions summary linking to Decide. Remove marketing headline and "Explore BTCUSD".
- **Markets (`/markets`):** searchable universe with a clean table (symbol, name, price, change, verdict availability), aligned numeric columns, filter/empty/loading states. Selected-symbol actions lead to Decide. No decorative panels.
- **Decide (`/decide/[symbol]`):** the Evidence Desk flagship. Order: verdict badge + symbol + price → "Why" (agent votes, strategy scores, deterministic rationale) → Risk veto state (explicit block reason when vetoed) → Evidence (fundamentals, news, chart) → "What would change this" (gaps, unknowns, fail-closed reasons). Paper ticket action clearly separate from evidence; no real order controls.
- **Portfolio (`/portfolio`):** account state first (connected, Real read-only default, Demo optional toggle unchanged, errors explicit), then positions table, connection status panel, plain scope explanation. No checklist journey.
- **Track record (`/evidence`):** trial ledger and stats in plain language with aligned tables and definitions; preserve any existing evidence content/components, restyled.
- **Safety (`/risk`):** gates, kill switch, limits, activity log — sober, scannable, grouped by what protects the user.
- **Login (`/login`):** single-purpose portal: what connecting does, exact scopes, what the app can and cannot do, error banner styled consistently, one primary action. No journey steps.
- Legal pages (`/mentions-legales`, `/privacy`, `/terms`): typography and spacing inherit the new system; content untouched.

### 4. Component system

Extend `src/components/ui/` minimally with shared primitives used by all pages: `PageHeader`, `SectionHeader`, `Stat`, `StatusPill`, `DataTable` (or table styles), and strengthen existing `button`, `badge`, `card`, `states` to the new tokens. Keep `cn` utility. No large abstraction layer; page-specific panels remain in their existing feature components.

Icons: `lucide-react` only, 16–20px, consistent stroke; no emoji, no icon-in-circle decoration unless it conveys state.

### 5. Copy

Every touched string gets the humanizer pass (vendored skill). Plain verbs and nouns, sentence case, no "journey", "unlock", "seamless", "empower", "supercharge", staged openers, forced triads, or one-line closers. Errors state what happened and the next step. Exact account labels and the disclaimer stay verbatim and visible.

### 6. Implementation shape (for the plan stage)

Slices, non-overlapping files where parallelized, coordinated integration:

1. Foundation: tokens in `globals.css`, fonts in `layout.tsx`, UI primitives, connection-account helper move.
2. Shell + auth surfaces: `AppShell`, status strip, mobile nav, `LoginPortal`, remove journey components, update dependent imports.
3. Pages: Dashboard, Markets, Decide, Portfolio, Evidence, Risk (disjoint file sets).
4. Copy + visual QA pass: humanizer review, alignment checks, both themes, breakpoints, reduced motion, keyboard, contrast measurements.
5. Verification: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, dev-server visual pass (desktop + mobile, dark + light), smoke where safe. Update structural tests to pin replacement surfaces without weakening safety assertions.

## Builder-check decisions

- **Today decisions summary:** no endpoint returns recent decisions (`/api/ledger` is summary-only, `/api/decision` creates a decision). The section uses the existing status/scan/evidence summary data already fetched; no new backend endpoint.
- **Decide evidence:** shows existing decision payload only (gates, reasons, AI votes, trace, news counts, chosen strategy breakdown). No fundamentals or per-symbol score API additions.
- **Markets columns:** use existing universe fields only: price, 1M return (`ret1mPct`), 12M return (`ret12mPct`), momentum (`momentumPct`), and availability from `available`/`error`. No daily-change or verdict column is invented; missing values render "—".

## Open decisions

None blocking. Implementation-level choices (exact oklch values, component prop names, breakpoints fitting existing Tailwind setup) are the builder's call within the constraints above.
