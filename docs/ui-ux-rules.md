# UI/UX standing rules

Owner instruction, 2026-12-14: every UI or UX change applies all of
the sources below. They are subordinate to the hard safety rules
and release gates in `AGENTS.md`, and to unslop (visual) and
humanizer (copy). Where two sources disagree, the stricter rule
wins. Polish, accessibility, animation discipline, usability
heuristics and anti-cliché removal come first, in that order of
protection: a prettier screen that is harder to use, or motion that
hides a state change, does not ship.

Nothing here was installed blind. No upstream script, plugin, MCP
server or binary was vendored or run. Sources with a licence are
credited with a pinned commit. Sources with no licence found are
summarised in our own words only, with a link. The working summary
agents actually follow is vendored at
`.agents/skills/ui-ux-standing-rules/` and
`.claude/skills/ui-ux-standing-rules/` (original summary, not a
copy of any upstream text).

## Sources, provenance and licence

Checked 2026-12-14 against each upstream repo at the pinned commit.

| Rule | Source | Pinned commit | Licence found | How it is used here |
|---|---|---|---|---|
| frontend-design | anthropics/skills, `skills/frontend-design` | `c82f95bc9d46711013adb11f692bcd915f559ce0` | Apache-2.0 (per-skill `LICENSE.txt`) | Distinctive, production-grade interfaces. Distinctiveness comes from the evidence and data, never from decoration. |
| design-taste-frontend, redesign-existing-projects | Leonxlnx/taste-skill | `952435f63acece7d2fcb4b4d3c1786c1c43603e0` | MIT, Leonxlnx | Taste checks and redesign discipline: audit the existing screen first, keep what works, no generic template look. |
| emil-design-eng, improve-animations | emilkowalski/skills | `8660acef2380863cd8a6f40febd208e4f396d0d2` | MIT, Emil Kowalski | Animation only where it explains a state change. Short, interruptible, ease-out for entry. No motion theatre. |
| impeccable | pbakaus/impeccable | `89ec34a4efffac19526fce5f85c65ab91acb0a57` | Apache-2.0 | Design critique pass: hierarchy, spacing, type and detail held to a professional bar. |
| ui-ux-pro-max | nextlevelbuilder/ui-ux-pro-max-skill | `dc798091282c826f85948d65968ac75492e62b9d` | MIT, Next Level Builder | Reference for styles, palettes, type pairings and chart types. The existing design tokens win over generated palettes. Its scripts are not run. |
| web-design-guidelines | vercel-labs/agent-skills | `18e8440f8e9eebe072fe1617bf19af957e942a97` | No licence file found at repo root | Summary only. Web interface guidelines: focus states, hit targets, form behaviour, no layout shift. |
| accessibility (WCAG 2.2) | addyosmani/web-quality-skills | `afa8da942115f2961fdbfa80807ea0b232ff6c00` | MIT, Addy Osmani | WCAG 2.2 AA as the floor: contrast, keyboard path, visible focus, target size, reduced motion, labels that survive a screen reader. |
| better-interface | jakubkrehel/skills | `f8457b0f6c786ae1342d20ecd85ef8e332d652a2` | MIT, Jakub Krehel | Interface polish: alignment, optical spacing, states for every control, details that make it feel finished. |
| ux-heuristics | wondelai/skills (`ux-heuristics`, Nielsen's 10 plus Krug) | `436074a61568d7805e94607bdedec4a73784a6da` | MIT, Wondel.ai sp. z o.o. | Heuristic check on every flow: system status visible, user control, error prevention, recognition over recall, help users recover from errors. |
| audit-ai-design-slop | MengTo/Skills, via ui-skills.com | `f83641b8d988b3fb63e20365fd3d47d9cb29dbb7` | MIT, Meng To | Removal-first audit. Every decorative layer must state what it communicates or go. No numeric slop score, no guessing whether AI made it. |
| apple-design | dickwu/apple-design-skill | `244c4464ceac61de5aedbf5e406fe4734bade999` | MIT, Peilin Wu | Apple HIG principles translated for the web: clarity, deference to content, direct manipulation, generous targets. No Liquid Glass stacking on a web terminal. Apple's own guideline text is not copied here. |
| ux-discovery-interviewer | JacobLinCool/ux-discovery-interviewer-skill | `305a4b94c4513bc773c2b2b8366ca795f114f0f5` | MIT, JacobLinCool | Before a big redesign, pin down goals, context, pain points and the happy path. It does not block a fix the owner has already specified. |
| figma-ai-bridge | renfei-design/Figma-AI-Bridge | `9570c3c48977406559fd2293d059cd03d9b215c0` | MIT, Figma AI Bridge Contributors | Principles only: its a11y-audit and content-review checks (contrast, target size, alt text, copy consistency). The MCP server, relay and Figma plugin are executable and were not installed. Applies when a design actually lives in Figma. |
| awesome-ux-skills | tommyjepsen/awesome-ux-skills | `4e5d0925e1a0d34894734611b225205aa10e5a2f` | No licence file found at repo root | Discovery index only. Nothing copied. |
| ui-skills.com | Directory of design skills | n/a, website | No licence to copy listings | Discovery. Used to locate audit-ai-design-slop (MengTo) and apple-design (dickwu) at their real sources. |
| claudeskills.info, UI/UX category | Directory, 809 skills listed when checked | n/a, website | No licence to copy listings | Discovery. Additional relevant entries reviewed: refactoring-ui and web-typography (wondelai), improve-ui (ibelick/ui-skills), ux-copy (anthropics). Their principles are already covered above, so they are folded in rather than vendored separately. Hooked-ux style habit loops were reviewed and rejected for a finance product. |
| aiuxplayground.com | AI UX pattern catalog (155+ patterns when checked) | n/a, website | Editorial catalog, no licence to copy | Summary only. Patterns that apply here: failure disclosure, granular consent with scope and revoke, human in the loop before AI acts, citations and source visibility, autonomy kept at suggest level. |

## Conflicts, and which rule wins

- **Distinctive versus removal-first.** frontend-design and taste
  push for a look with a point of view. unslop and
  audit-ai-design-slop push for subtraction. Subtraction wins on
  decoration. The point of view comes from the product: a serious,
  evidence-first terminal where every claim shows its evidence.
- **Motion polish versus accessibility.** emil-design-eng wants
  fluid, physical motion. WCAG 2.2 and reduced-motion settings win
  outright. Motion explains a change, stays short and
  interruptible, and disappears under `prefers-reduced-motion`.
- **Generated design systems versus existing tokens.**
  ui-ux-pro-max can generate palettes and pairings. The shipped
  tokens and type win unless a redesign is explicitly ordered.
- **Apple materials versus web reality.** apple-design principles
  apply. Glass, blur and translucency stacking do not, because
  unslop and the slop audit flag exactly that on the web.
- **Discovery versus a specified fix.** The discovery interviewer
  asks before building. When the owner has already specified the
  fix, the questions are answered by the instruction and work
  proceeds. Discovery gates new product surfaces, not repairs.
- **Figma tooling versus no blind installs.** figma-ai-bridge is
  executable. Its checks apply as principles. The bridge itself
  needs a fresh owner approval after review before anything runs.
- **Engagement patterns versus finance safety.** Habit-loop and
  autonomy-raising patterns from the directories and the AI UX
  catalog stop at suggest-and-confirm. No pattern may nudge a user
  toward a trade, hide a risk label, or raise AI autonomy.

## Applied in the 2026-12-14 sign-in fix

- **Error recovery (Nielsen 9, failure disclosure).** A sign-in
  that never comes back from eToro now says so on `/login`, in
  plain words, with a retry that keeps the chosen account and
  return page. Callback errors get the same retry. Start failures
  show an alert with a retry instead of a line of red text.
- **System status (Nielsen 1).** The retry button shows its
  pending state ("Redirecting to eToro…"). Nothing claims
  connected or not connected before the status check returns.
- **Accessibility.** Errors use `role="alert"`, retry targets are
  at least 44px tall, focus rings stay visible, badges wrap
  instead of overflowing on narrow screens, and no new animation
  was added, so reduced-motion behaviour is unchanged.
- **Anti-cliché.** No new gradients, glows, glass or decorative
  layers. A duplicate utility class on the portal card was removed.
- **Copy.** The humanizer pass in `docs/humanizer.md` covers every
  user-facing surface, with labels, facts and risk lines preserved.
- **Consent (AI UX catalog).** The permission line now states
  exactly what is requested today — email, profile and read-only Real/Demo portfolio, balance and market-data access — and what the app
  does not use. Disconnect and revoke stay one visible action.

Not applied, honestly: no Figma file exists for this fix, so the
Figma bridge checks ran as principles only. No discovery interview
ran, because the owner specified the fix. Visual verification of
the Preview still needs the owner's eyes after G6, since sign-in
cannot be exercised from here without the owner's eToro account.

## Applied: Impeccable whole-app polish (2026-12-14)

Owner asked to use https://github.com/pbakaus/impeccable across the
whole UI. Vetted at commit
`89ec34a4efffac19526fce5f85c65ab91acb0a57`, Apache-2.0, by Paul
Bakaus. No installer, hook, engine binary, live-mode overlay or
telemetry was installed or run; its critique/audit/polish/typeset/
layout/animate method was applied as instructions, subordinate to
unslop, humanizer and the stricter rules above.

Changes: nested cards flattened to hairline dividers, glass/blur
and decorative accent rules removed, type hierarchy and spacing
rhythm unified, 44px targets including small buttons, interaction
states at 150ms+ with reduced-motion retained, heading hierarchy
fixed, kill-switch badge colours corrected (ON is the safe stop),
portfolio loading/error states no longer render blank, consent
journey labelled by step, legal measure tightened to prose width.
Safety labels and legal wording preserved verbatim.

## ibelick/ui-skills (added 2026-12-14)

Owner asked to use https://github.com/ibelick/ui-skills. That repo
is the registry/site (MIT, pinned
`bbe29a27eeddca76ed1a5759e74b523aa7a4aedc`); the skills themselves
live in ibelick/skills (MIT, pinned
`9cbc21ecaadc099e4ba6478b051b615cbe9d066a`). No CLI, MCP server or
installer was run. Relevant skills applied as instructions:
baseline-ui, improve-ui (evidence-gated findings), fixing-
accessibility, fixing-metadata and fixing-motion-performance,
subordinate to safety, unslop, humanizer and stricter rules.
Conflicts resolved: existing Radix primitives and design tokens
win over baseline-ui's Base UI/motion-library preferences (no new
dependencies for polish); label letter-spacing is part of the
shipped type system, so baseline-ui's no-tracking default does
not strip it; bar animations use compositor transforms at
200ms or less; fixed chrome respects safe-area insets.
