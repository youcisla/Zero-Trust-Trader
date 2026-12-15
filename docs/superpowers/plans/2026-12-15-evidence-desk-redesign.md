# Evidence Desk Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the entire Zero-Trust Trader UI with the Evidence Desk direction: no journey layer, new ink/cobalt identity, IBM Plex type, verdict-first pages, plain copy.

**Architecture:** UI-only refactor. New theme tokens and fonts in the root layer, a small set of shared primitives under `src/components/ui/`, a new AppShell with left rail + persistent status strip, and page clients rewritten in verdict → why → evidence → what-changes order. `validatedConnectionAccount` moves to `src/lib/connection-account.ts`. All API/data behaviour is untouched.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind CSS v4, shadcn-style primitives, lucide-react, TradingView Lightweight Charts, node:test structural tests.

**Spec:** `docs/superpowers/specs/2026-12-15-evidence-desk-redesign-design.md`

## Global Constraints

- "Real account · read-only" default; "Demo account · optional" only when Demo chosen; "Paper trading · no real orders" and "Not financial advice. You can lose money." exact and visible.
- No live trading, no broker order UI, Real read-only; failed Real read never silently replaced by Demo.
- Fail closed: missing AI keys = `not_run` = NO_TRADE; unknown fundamentals fail; zero headlines fail; missing values render "—" (never 0).
- UI-only: no API route, `src/lib` business logic (other than moving `validatedConnectionAccount`), auth, or trading changes. No new dependencies.
- WCAG 2.2 AA: text 4.5:1, controls/focus 3:1, visible focus ring, 44px targets, reduced-motion, keyboard paths.
- No binaries, no gradients/glows, no emoji, no decorative motion, lucide icons only.
- Vendored `unslop` and `humanizer` rules apply to every UI/copy change.
- Branch: create `feat/evidence-desk` from `main`; commit slices locally; never push, merge, or deploy without explicit owner approval (G6).
- Effective model record for this task: claude-sonnet-4[1m].
- Do not weaken any `scripts/*.test.ts` safety assertion; structural pins for removed journey components move to their replacement surfaces with the same semantics.

## Review Focus

- Missing/unknown market data renders "—", never 0 or 0%: test per rewritten panel (Dashboard, Markets, Decide, Portfolio).
- Account state truth: disconnected, Real, Demo, mismatched toggle, expired session must never show the wrong account label: StatusStrip + LoginPortal/Portfolio status tests.
- Risk veto and NO_TRADE reasons remain visible and unmissable on Decide and Today: structural assertions on DecideClient/Dashboard.
- Keyboard/mobile: skip link, rail/bottom nav current state, focus rings, 44px targets, safe-area bottom nav: shell tests + manual browser pass at 375px and 1440px.
- Contrast in both themes for every token pair used for text/controls: token test values + measured ratios recorded in DESIGN_SYSTEM.md.

---

### Task 1: Foundation — tokens, fonts, primitives, connection helper

**Files:**
- Modify: `src/app/globals.css`, `src/app/layout.tsx`, `src/components/ui/button.tsx`, `src/components/ui/badge.tsx`, `src/components/ui/card.tsx`, `src/components/ui/states.tsx`
- Create: `src/components/ui/page-header.tsx`, `src/components/ui/section-header.tsx`, `src/components/ui/stat.tsx`, `src/components/ui/status-pill.tsx`, `src/lib/connection-account.ts`, `scripts/evidence-desk.test.ts`

**Interfaces:**
- `validatedConnectionAccount(status: { connected?: boolean; connection_account?: string | null; account?: string | null }): Account | null` — moved verbatim from `src/components/JourneyBar.tsx`.
- `PageHeader({ title: string; description?: ReactNode; meta?: ReactNode; actions?: ReactNode; className?: string })` — renders `<header>` with `<h1>` (text-2xl sm:text-3xl font-semibold tracking-tight) and right-aligned meta/actions that stack below on mobile.
- `SectionHeader({ id?: string; title: string; description?: ReactNode; meta?: ReactNode; action?: ReactNode })` — renders section heading `h2` (text-base sm:text-lg font-semibold) with optional eyebrow/meta; keeps `id` for `aria-labelledby`.
- `Stat({ label: string; value: ReactNode; hint?: ReactNode; tone?: "neutral" | "up" | "down" | "warn"; mono?: boolean })` — label first in DOM (existing a11y test), mono tabular value by default.
- `StatusPill({ tone?: "neutral" | "accent" | "up" | "down" | "warn" | "info"; children: ReactNode; className?: string })`.

- [ ] **Step 1: Write the failing test** in `scripts/evidence-desk.test.ts`:
  - token test: `src/app/globals.css` defines dark/light `--accent` with hue `255` (cobalt), neutral backgrounds hue `80`/`85`, no `175` teal accent remains; both themes define `--background`, `--foreground`, `--surface`, `--surface-raised`, `--border-strong`, `--accent`.
  - font test: `src/app/layout.tsx` imports `IBM_Plex_Sans` and `IBM_Plex_Mono` from `next/font/google`, exposes `--font-plex-sans` and `--font-plex-mono`; `globals.css` maps `--font-sans`/`--font-mono` to them; no `Inter` import.
  - helper test: `validatedConnectionAccount` imported from `src/lib/connection-account.ts` returns real/demo/null for connected/disconnected/mismatched inputs.
  - primitive smoke test: the four new `ui/` files exist and export the named functions.
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --experimental-strip-types scripts/evidence-desk.test.ts` (or `npm test -- scripts/evidence-desk.test.ts` as configured)
Expected: FAIL (tokens/fonts/primitives missing).

- [ ] **Step 3: Implement tokens and fonts**
  - Dark (primary): `--background: oklch(0.135 0.008 80)`, `--foreground: oklch(0.93 0.006 85)`, `--card`/`--surface: oklch(0.175 0.008 80)`, `--surface-raised: oklch(0.215 0.009 80)`, `--surface-sunken: oklch(0.105 0.006 80)`, `--primary: oklch(0.93 0.006 85)`, `--secondary`/`--muted: oklch(0.22 0.009 80)`, `--accent: oklch(0.74 0.13 255)`, `--ring: oklch(0.74 0.13 255)`, `--border: oklch(0.27 0.009 80)`, `--border-strong: oklch(0.40 0.01 80)`. Keep existing muted-foreground, up, down, warn, info, destructive values; re-derive chart-1..6 hues around cobalt/sand/up/violet/down/warm-neutral.
  - Light: `--background: oklch(0.975 0.005 85)`, `--foreground: oklch(0.19 0.012 80)`, `--card`/`--surface: oklch(1 0 0)`, `--primary: oklch(0.24 0.02 80)`, `--secondary`/`--muted: oklch(0.945 0.006 85)`, `--accent: oklch(0.45 0.12 255)`, `--ring: oklch(0.42 0.12 255)`, `--border: oklch(0.885 0.006 85)`, `--border-strong: oklch(0.78 0.008 85)`. Update accent-foreground for contrast and keep up/down/warn/info.
  - Replace radius usage with one scale (`--radius: 0.5rem`; sm/md/lg derived) and flatten `--card-shadow` to none/1px hairline; shadow only on `--raised-shadow` for overlays.
  - `layout.tsx`: load `IBM_Plex_Sans({ subsets: ["latin"], weight: ["400","500","600","700"], variable: "--font-plex-sans" })` and `IBM_Plex_Mono({ subsets: ["latin"], weight: ["400","500","600"], variable: "--font-plex-mono" })`; apply both variables on `<body>`; update `themeColor` to new background values.
  - Add `table.data-table` base styles in `globals.css`: full width, 14px, header cell left/right alignment helpers, tabular numerals, row border-bottom `--border`, right-aligned `.num` cells.
- [ ] **Step 4: Move helper and create primitives**
  - Create `src/lib/connection-account.ts` with the exact function body moved from `JourneyBar.tsx` (import `Account` type from `./account`). Update imports in `AppShell.tsx`, `PortfolioClient.tsx`, `RiskClient.tsx`, `LoginPortal.tsx`, `PortfolioPanel.tsx` to the new module; re-export nothing from `JourneyBar.tsx`.
  - Build the four primitives per Interfaces. Update `button`, `badge`, `card`, `states` class names to new radius/tokens; keep all size floors (≥44px) and focus rings unchanged in behaviour.
- [ ] **Step 5: Run test + existing UI tests**

Run: `node --test --experimental-strip-types scripts/evidence-desk.test.ts scripts/a11y-labels-sprint5.test.ts scripts/baseline-ui.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git checkout -b feat/evidence-desk
git add src/app/globals.css src/app/layout.tsx src/components/ui src/lib/connection-account.ts scripts/evidence-desk.test.ts
git commit -m "feat(ui): Evidence Desk tokens, fonts and primitives"
```

---

### Task 2: Shell, status strip, remove journey layer, auth surfaces

**Files:**
- Modify: `src/components/AppShell.tsx`, `src/components/LoginPortal.tsx`, `src/components/AuthJourney.tsx`, `src/app/(app)/portfolio/PortfolioClient.tsx`, `src/app/(app)/risk/RiskClient.tsx`, `src/components/PortfolioPanel.tsx`, `scripts/auth-sprint7.test.ts`, `scripts/evidence-desk.test.ts`
- Delete: `src/components/JourneyBar.tsx`, `JourneySteps`/`BeforeAuthPanel`/`AfterAuthChecklist`/`CanCannot` exports from `AuthJourney.tsx` (replace with `ScopeList` inside LoginPortal/Portfolio as plain list)
- Create: `src/components/StatusStrip.tsx`

**Interfaces:**
- `StatusStrip(): JSX.Element` — consumes the same auth/status queries as AppShell; renders account label from `authReceipt` (`Real account · read-only` / `Demo account · optional` / `Not connected`), data freshness, and "Paper trading · no real orders". Never truncates the account label at 375px.
- `AppShell` desktop (≥1024px): fixed left rail 224px with wordmark, destinations Today `/`, Markets `/markets`, Decide `/decide`, Portfolio `/portfolio`, Track record `/evidence`, Safety `/risk`; theme toggle and account state at bottom. Content column `lg:pl-56`. Mobile bottom nav keeps five primary destinations with safe-area insets and active indicator (accent + weight/underline, not colour alone). Skip link, landmarks, `aria-current="page"` preserved.
- `AuthReceiptPanel` keeps its existing props/behaviour and remains on LoginPortal; journey checklist panels replaced by plain connection status + scope list.

- [ ] **Step 1: Add failing tests** in `scripts/evidence-desk.test.ts`:
  - no file under `src/` imports `JourneyBar`, `JourneySteps`, `BeforeAuthPanel`, `AfterAuthChecklist`, or `UniverseOrb` (except `UniverseOrb` own files);
  - `JourneyBar.tsx` does not exist;
  - `AppShell.tsx` imports `StatusStrip` and renders it, contains left-rail destinations Today/Markets/Decide/Portfolio/Track record/Safety;
  - `StatusStrip.tsx` contains exact labels `Real account · read-only`, `Demo account · optional`, `Paper trading · no real orders`;
  - `LoginPortal.tsx` still renders `<AuthReceiptPanel` and contains exact scope honesty strings.
  - Update `scripts/auth-sprint7.test.ts` source pins (lines ~170–173) to read `AuthJourney.tsx` for `validatedConnectionAccount(status)`, `receipt.state === "expired"`, `Session ended — reconnect`; move `firstRunChecklist(authoritative` pin to the new connection status surface that still renders checklist session item, or delete that single pin only if the checklist UI is removed while keeping pure-function tests in `src/lib/auth-journey.ts` untouched.
- [ ] **Step 2: Run test to verify it fails.**

- [ ] **Step 3: Implement StatusStrip + AppShell**
  - Build `StatusStrip` from existing status/session hooks used in `AppShell`; place at top of content column, sticky, 1px bottom border, max content width aligned with page container.
  - Rewrite `AppShell` layout to the rail spec; replace old top header/logo bar and JourneyBar usage. Keep theme toggle script/handler, mobile nav items, footer legal links + disclaimer visible in content column and sidebar bottom.
  - Remove journey imports and markup from `PortfolioClient` (use plain connection status + scope list), `PortfolioPanel`, `RiskClient` (helper import path only), `Dashboard` (next task removes `BeforeAuthPanel`).
- [ ] **Step 4: Slim AuthJourney**
  - Delete `JourneySteps`, `BeforeAuthPanel`, `AfterAuthChecklist`; replace `CanCannot` usage with a plain `ScopeList` markup in LoginPortal (same scope/ability facts, plain headings "Can" / "Cannot" or list without hero icons). Keep `CONSENT_SCOPE`, `AuthReceiptPanel`, and any pure helpers imported by tests.
  - Delete `JourneyBar.tsx` after helper move.
- [ ] **Step 5: Run tests** — `node --test --experimental-strip-types scripts/evidence-desk.test.ts scripts/auth-sprint7.test.ts scripts/a11y-labels-sprint5.test.ts scripts/ui-sprint7.test.ts scripts/signin-scope-humanizer.test.ts`. Expected PASS.
- [ ] **Step 6: Commit** — `git add ... && git commit -m "feat(ui): rail shell, status strip, remove journey layer"`.

---

### Task 3: Today (Dashboard)

**Files:**
- Modify: `src/components/Dashboard.tsx`, `src/components/HeroChart.tsx` (style only), `scripts/evidence-desk.test.ts`

**Interfaces:**
- Dashboard sections in order, with `PageHeader title="Today"` and `SectionHeader` ids:
  1. Answer strip (`home-answer`): one plain line on current capability with account mode + paper notice;
  2. Needs attention (`home-attention`): errors/actionable items only, absent when empty;
  3. Accounts snapshot: Real/Demo view rules, `AccountToggle` unchanged semantics;
  4. Market pulse: `HeroChart` + compact universe breadth stat (`available/unavailable/scanned`);
  5. Latest decisions summary linking to Decide.
- Remove marketing `<h1>`/hero CTA block and `UniverseOrb` + `BeforeAuthPanel` usage.

- [ ] **Step 1: Add failing tests** in `scripts/evidence-desk.test.ts`: `Dashboard.tsx` renders `PageHeader`, has sections in order `home-answer`, `home-attention`, accounts, market, decisions; does not contain `Explore BTCUSD`, `UniverseOrb`, `BeforeAuthPanel`, or `text-4xl font-semibold` marketing hero; unknown/missing counts render "—" not `0` (static assertion on helper/format usage).
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Rewrite Dashboard** to the order above using `PageHeader`/`SectionHeader`/`Stat`/`Card` selectively; preserve all existing queries, error handling, retry buttons, loading skeletons (use `LoadingState`/`Skeleton`), freshness stamps, account labels, and `HeroChart`. Any missing numeric value uses existing `format.ts` dash helper or "—".
- [ ] **Step 4: Run tests** — new test + `scripts/ui-sprint7.test.ts` + `scripts/baseline-ui.test.ts`. Expected PASS.
- [ ] **Step 5: Commit** — `feat(ui): rebuild Today as triage desk`.

---

### Task 4: Markets and Decide

**Files:**
- Modify: `src/components/UniverseBrowser.tsx` (table styling/copy), `src/app/(app)/markets/MarketsClient.tsx`, `src/app/(app)/decide/[symbol]/DecideClient.tsx`, `src/components/AiPanel.tsx`, `src/components/StrategyChooser.tsx`, `src/components/EvidencePanel.tsx`, `src/components/NewsFeed.tsx`, `src/components/PaperTicket.tsx`, `scripts/evidence-desk.test.ts`

**Interfaces:**
- Markets: `PageHeader title="Markets"`; search input + sort select using shared focus rings; `table.data-table` with right-aligned numeric columns; clean empty/loading/error states naming next action; row action links to Decide. Preserve `UniverseBrowser` accessibility (sr-only caption, all categories tabbable, arrow-key behavior, sort focus ring).
- Decide (`DecideClient`): order verdict badge + symbol + price → "Why" (agent votes, strategy scores, deterministic rationale) → Risk veto panel (explicit block reason; veto visible) → Evidence (fundamentals, news, chart) → "What would change this" (gaps/unknowns/fail-closed reasons). PaperTicket separated under a clearly labelled "Paper ticket" area; no real order controls.

- [ ] **Step 1: Add failing tests** in `scripts/evidence-desk.test.ts`: MarketsClient/UniverseBrowser contain `PageHeader`/`data-table`; DecideClient source section order matches verdict→why→veto→evidence→what-changes; labels "Risk veto", "Not financial advice. You can lose money.", "Paper trading · no real orders" present; missing data uses "—".
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Implement Markets** restyle/restructure; keep data logic/filters/sorting/accessibility.
- [ ] **Step 4: Implement Decide** reorder and restyle; keep fail-closed wording and veto logic visible; restyle child panels with new tokens/typography; no behaviour changes.
- [ ] **Step 5: Run tests** — new test + `scripts/a11y-sprint6.test.ts`, `scripts/ui-sprint7.test.ts`, `scripts/a11y-labels-sprint5.test.ts`, `scripts/evidence-bar.test.ts`. Expected PASS.
- [ ] **Step 6: Commit** — `feat(ui): evidence-first Markets and Decide`.

---

### Task 5: Portfolio, Track record, Safety

**Files:**
- Modify: `src/app/(app)/portfolio/PortfolioClient.tsx`, `src/app/(app)/evidence/EvidenceClient.tsx`, `src/app/(app)/risk/RiskClient.tsx`, `src/components/PortfolioPanel.tsx`, `src/components/RiskActivity.tsx`, `src/components/AccountToggle.tsx`, `src/components/EvidencePanel.tsx` (only if shared), `scripts/evidence-desk.test.ts`

**Interfaces:**
- Portfolio: `PageHeader title="Portfolio"`; account state first (connected/Demo/Real/mismatch/errors explicit), positions table, connection status panel with scope list, no checklist.
- Evidence: `PageHeader title="Track record"`; stats + trial ledger tables restyled via `Stat`/`data-table`, plain-language definitions, preserve all data/verdict content.
- Risk: `PageHeader title="Safety"`; groups for gates, kill switch (names every state + veto), limits, activity; kill-switch state remains visible app-wide (status strip/shell retains current visible kill-switch indicator).

- [ ] **Step 1: Add failing tests** in `scripts/evidence-desk.test.ts`: each client renders `PageHeader` with correct title; PortfolioClient free of checklist journey markers; RiskClient contains kill-switch states/veto wording; exact labels preserved; no silent Demo fallback introduced.
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Implement Portfolio** restructure + restyle; keep AccountToggle semantics and error handling exact.
- [ ] **Step 4: Implement Evidence and Risk** restructure + restyle; keep content and safety wording intact.
- [ ] **Step 5: Run tests** — new test + `scripts/ui-sprint7.test.ts`, `scripts/risk-sprint5/6/7.test.ts`, `scripts/auth-diagnostics-multitab.test.ts`. Expected PASS.
- [ ] **Step 6: Commit** — `feat(ui): rebuild Portfolio, Track record and Safety`.

---

### Task 6: Login and legal pages

**Files:**
- Modify: `src/components/LoginPortal.tsx`, `src/app/login/ConnectErrorBanner.tsx`, `src/app/(app)/mentions-legales/page.tsx`, `src/app/(app)/privacy/page.tsx`, `src/app/(app)/terms/page.tsx`, `scripts/evidence-desk.test.ts`

**Interfaces:**
- LoginPortal: standalone portal, one purpose; `PageHeader`-equivalent centered heading, "What connecting does" + exact scope list, "Can / Cannot" plain lists, error banner with working retry on every failure path (existing `ConnectErrorBanner` semantics), single primary action. Remove journey stepper remnants.
- Legal pages: wrap existing content in shared `PageHeader` + prose spacing typography; content unchanged.

- [ ] **Step 1: Add failing tests** in `scripts/evidence-desk.test.ts`: LoginPortal has no `JourneySteps`/stepper classes; exact scope honesty strings remain; legal pages use shared header/typography wrapper and keep existing legal text.
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Implement LoginPortal restyle/restructure** and legal wrappers.
- [ ] **Step 4: Run tests** — new + `scripts/signin-scope-humanizer.test.ts`, `scripts/a11y-labels-sprint5.test.ts`, `scripts/baseline-ui.test.ts`, `scripts/auth-sprint7.test.ts`. Expected PASS.
- [ ] **Step 5: Commit** — `feat(ui): Evidence Desk login and legal pages`.

---

### Task 7: Copy pass, visual QA, docs, full verification

**Files:**
- Modify: any user-facing strings touched in tasks 1–6; `docs/DESIGN_SYSTEM.md`; `docs/UI_UX_AUDIT.md` or new `docs/UI_REDESIGN_2026-12-15.md`; `docs/UI_VALIDATION_REPORT.md`; `scripts/evidence-desk.test.ts`

- [ ] **Step 1: Humanizer pass** over all changed user-facing copy using vendored `humanizer` skill: remove AI clichés, forced triads, staged openers, one-line closers, marketing voice; confirm exact legal/account labels and scope honesty unchanged.
- [ ] **Step 2: Unslop pass** using vendored `unslop`: audit all pages for gradients/glows/emoji/overclaims/rainbow data/motion encoding nothing/uneven spacing; fix.
- [ ] **Step 3: Visual verification** — start dev server (`npm run dev`), verify with browser tool at 1440px and 375px, dark and light: Today, Markets, Decide/BTC-USD, Portfolio, Track record, Safety, Login, one legal page; check alignment, hierarchy, focus rings, contrast, no overflow/truncated labels, reduced-motion path. Record screenshot/contrast evidence in docs. Report any page not verifiable (e.g. logged-in eToro state) honestly.
- [ ] **Step 4: Update docs** — `docs/DESIGN_SYSTEM.md` with new palette/type/spacing/motion and measured contrast ratios; add redesign record + validation results; link spec/plan.
- [ ] **Step 5: Full verification**

Run: `npm test && npm run typecheck && npm run lint && npm run build`
Expected: all PASS.

- [ ] **Step 6: Commit** — `docs(ui): Evidence Desk copy, visual QA and design system`.

---

## Self-review notes

- Spec coverage: identity (Task 1), shell/status strip/remove journey (Task 2), Today (3), Markets/Decide (4), Portfolio/Evidence/Risk (5), Login/legal (6), copy/unslop/QA/docs/verification (7).
- Type consistency: `validatedConnectionAccount`, `PageHeader`, `SectionHeader`, `Stat`, `StatusPill`, `StatusStrip` signatures defined once in Tasks 1–2 and reused.
- Review-focus tests are attached to the owning tasks.
