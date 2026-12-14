# Copy rule: humanizer, on every UI update

Every UI update runs the **humanizer** pass over the copy it touches,
and any new user-facing text is checked before it ships (owner
instruction, 2026-12-14). Humanizer rewrites AI-sounding English so
it reads like a person wrote it, without changing what it says. It
checks 26 patterns drawn from Wikipedia's Signs of AI writing:
not-X-but-Y contrasts, one-line closers, staged openers, forced
triads, dashes used as the universal connector, inflated claims,
sales language, stock AI words, bold labels and filler.

Humanizer is by Siqi Chen ([@blader](https://github.com/blader)) and
is licensed MIT. Source: https://github.com/blader/humanizer. Keep
the credit wherever the method is used or adapted.

## Vendored in this repo (2026-12-14)

The skill is vendored at `.agents/skills/humanizer/` and
`.claude/skills/humanizer/`, matching the mirrored layout unslop
uses. Pinned upstream commit:
`a7d8ee075f06e624024beac0d4485b179a5e16ab` (skill version 5.0.0).
Each copy carries `SKILL.md`, the MIT `LICENSE` text and a
`NOTICE.md` with the credit and pinned commit. Markdown only. No
upstream script, plugin manifest or tooling was vendored or run.

To update: re-fetch `SKILL.md` and `LICENSE` from upstream at a new
pinned commit, inspect both files, copy them over both vendored
copies, and update the pinned commit in both `NOTICE.md` files and
here.

## How it applies here

Humanizer sits under the hard rules in `AGENTS.md`, not over them.
Where copy and safety pull in different directions, safety wins:

- Account labels stay exact: "Real account · read-only" by default,
  "Demo account · optional" only when Demo is chosen, and "Paper
  trading · no real orders" for bot suggestions.
- "Not financial advice. You can lose money." stays visible and
  unchanged. No profit or guaranteed-win claim is softened into
  existence, and no risk warning is edited away for tone.
- Facts, numbers, dates, names, scope names, legal conditions and
  the strength of a conclusion are preserved. Legal pages
  (privacy, terms, mentions légales) get punctuation-level edits at
  most, and only where the meaning is untouched.
- Page titles keep the established "Page — Zero-Trust Trader"
  separator. That dash is notation, not a clause join.
- Plain words beat clever ones. If a sentence needs a dash to hold
  two clauses together, it usually wants a full stop instead.

unslop still governs the visual side. Humanizer governs the words.
The wider UI/UX rule set is in `docs/ui-ux-rules.md`.

## Coverage: 2026-12-14 pass

Reader: a non-technical person deciding whether to connect eToro
and whether a paper suggestion means anything. Voice: plain,
evidence-first, no sales language.

Reviewed in full, meaning every user-facing string in the file was
read against the 26 patterns. Edited means at least one string
changed. Reviewed with no edit means the copy already read plainly
or the only candidates were protected labels, titles or legal text.

| Surface | Files | Result |
|---|---|---|
| Sign-in | `src/app/login/page.tsx`, `src/app/login/ConnectErrorBanner.tsx`, `src/components/LoginPortal.tsx`, `src/components/AuthJourney.tsx`, `src/components/connect-errors.ts`, `src/lib/auth-journey.ts` | Edited. Headline and intro rewritten, dash-joined clauses split, permission line now states the exact registered scopes requested, including email/profile and both portfolios. New unfinished-sign-in and retry copy written to the same standard. |
| Overview | `src/app/(app)/page.tsx`, `src/components/Dashboard.tsx`, `src/components/JourneyBar.tsx`, `src/components/AppShell.tsx` | Edited. Connected banners and exception lines split into plain sentences. The "what changed / what needs attention / next step" structure stays, because those are the literal sections on the page. |
| Markets | `src/app/(app)/markets/*`, `src/components/UniverseBrowser.tsx`, `src/components/StrategyChooser.tsx`, `src/components/UniverseOrb.tsx`, `src/components/UniverseOrbScene.tsx` | Edited in UniverseBrowser, StrategyChooser and MarketsClient. Orb copy is mostly counts and labels, reviewed with no edit. |
| Decide | `src/app/(app)/decide/[symbol]/*`, `src/components/AiPanel.tsx`, `src/components/HeroChart.tsx`, `src/components/NewsFeed.tsx`, `src/components/PaperTicket.tsx` | Edited in DecideClient, AiPanel and PaperTicket. Chart and news copy reviewed with no edit; it is labels, counts and source names. |
| Portfolio | `src/app/(app)/portfolio/*`, `src/components/PortfolioPanel.tsx`, `src/components/AccountToggle.tsx` | Edited in PortfolioClient and PortfolioPanel. AccountToggle is labels only, reviewed with no edit. |
| Evidence | `src/app/(app)/evidence/*`, `src/components/EvidencePanel.tsx` | Edited. Claims, sample sizes and the Wang et al. result kept exactly. |
| Risk | `src/app/(app)/risk/*`, `src/components/RiskActivity.tsx`, `src/components/SetupChecklist.tsx` | Edited. Unknown-state copy now says the app does not guess, in plain words. |
| Legal | `src/app/(app)/privacy/page.tsx`, `src/app/(app)/terms/page.tsx`, `src/app/(app)/mentions-legales/page.tsx` | Punctuation only in privacy and terms. Mentions légales placeholders left untouched. No legal meaning changed. |
| Shell and errors | `src/app/layout.tsx`, `src/app/error.tsx`, `src/app/global-error.tsx`, `src/app/opengraph-image.tsx`, `src/app/providers.tsx`, `src/components/Logo.tsx`, `src/components/ui/*`, `src/components/format.ts` | Edited in error and global-error. Metadata, logo and UI primitives reviewed with no edit. |
| API messages shown in the UI | `src/lib/etoro.ts` error messages, `src/app/api/connect/route.ts` messages | Reviewed. Scope guidance rewritten for registered-scopes-only sign-in with userinfo identity. Error messages already name what happened and that nothing was traded. |

Not covered by this pass, on purpose: code comments, internal docs,
test names, and strings that never reach a user. Those follow the
same plain style by habit, but they are not UI copy and were not
rewritten for tone.
