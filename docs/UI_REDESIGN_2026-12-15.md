# Evidence Desk UI redesign — 2026-12-15

Design spec: `docs/superpowers/specs/2026-12-15-evidence-desk-redesign-design.md`
Plan: `docs/superpowers/plans/2026-12-15-evidence-desk-redesign.md`
Effective model: claude-sonnet-4[1m]

## What changed

- Removed the guided journey layer: `JourneyBar.tsx` deleted, `JourneySteps` / `BeforeAuthPanel` / `AfterAuthChecklist` removed, checklists replaced by plain connection status and scope lists. `validatedConnectionAccount` moved to `src/lib/connection-account.ts`.
- New shell (`AppShell.tsx`): fixed left rail on desktop (Today, Markets, Decide, Portfolio, Track record, Safety), persistent `StatusStrip` with account mode, paper status, warnings and full-status disclosure, mobile bottom nav with safe-area insets.
- New primitives in `src/components/ui/`: `PageHeader`, `SectionHeader`, `Stat`, `StatusPill`; shared `table.data-table` styles.
- Pages rebuilt verdict-first: Today triage, Markets catalogue table, Decide verdict → Why → Risk veto → Evidence → What would change this → Paper ticket, Portfolio account state, Track record, Safety, Login portal, legal pages.
- Copy pass: removed marketing hero and journey phrasing; exact account labels and disclaimers kept.

## Visual identity

- **Fonts:** IBM Plex Sans (UI) and IBM Plex Mono (numbers/data) replace Inter; loaded via `next/font/google` in `src/app/layout.tsx`.
- **Palette:** warm graphite neutrals (hue 80/85), cobalt accent (hue 255), semantic up/down/warn/info kept for meaning only. Dark is the primary theme; light is a full toggle partner.
- **Surfaces:** flat cards (no shadow), separation by surface step + hairline border; shadow reserved for overlays/status disclosure.
- **Radius:** 0.5rem base scale.
- **Motion:** existing 150–180ms state transitions only; reduced-motion block unchanged; decorative UniverseOrb removed from Today (component files left for a separate dependency-pruning decision).

### Measured WCAG contrast (computed from token oklch values)

| Pair | Light | Dark |
|---|---|---|
| foreground on background | 17.19 | 16.29 |
| muted-foreground on background | 8.58 | 7.49 |
| foreground on card | 18.47 | 15.44 |
| muted-foreground on card | 9.22 | 7.10 |
| accent on background | 6.97 | 8.68 |
| accent on card | 7.49 | 8.22 |
| primary-foreground on primary | 15.55 | 15.31 |
| destructive on background | 6.73 | 8.08 |
| up on card | 6.74 | 10.04 |
| down on card | 6.63 | 7.99 |
| warn on card | 8.65 | 10.74 |
| info on card | 6.37 | 9.63 |
| input boundary on card (control, ≥3:1) | 3.95 | 3.44 |
| ring on background | 7.93 | 8.68 |

`border-strong` is decorative only (2.0:1); interactive boundaries use `--input` / `--ring`.

## Verification

- `npm test`: 585/585 pass (includes new `scripts/evidence-desk.test.ts` and updated structural pins in `a11y-labels-sprint5.test.ts`, `auth-sprint7.test.ts` with safety semantics preserved).
- `npm run typecheck`: pass.
- `npm run build`: pass (Next 16.5.1).
- `npm run lint`: blocked by pre-existing `eslint.config.mjs` defect — the custom rules block references `react-hooks/*` without registering `eslint-plugin-react-hooks`, so ESLint 9 exits before linting any file. Config edit is blocked by the config-protection hook; reported, not bypassed.
- Browser visual pass (`next dev`, pane viewport ~800px plus 390×844 mobile emulation, light and dark): Today, Markets, Decide/BTC-USD, Portfolio, Track record, Safety, Login checked. Fixed during pass: button text colour dropped by tailwind-merge (black on black), body font falling back instead of IBM Plex, Today "Right now" card squeezed text on mobile.
- Not verified: logged-in Real/Demo eToro states (needs live session), full 1440px capture, every responsive breakpoint, screen-reader run. No live trading or broker orders touched.

## Notes for next pass

- Legacy `docs/DESIGN_SYSTEM.md` and `docs/UI_VALIDATION_REPORT.md` describe the old Python/dashboard laboratory, not this Next.js app; left untouched.
- `UniverseOrb` / `three` dependency is unused by the UI now; removal is a separate decision.
- Mobile top status strip wraps to two rows when "Full status" is present; functional, could be tightened later.
