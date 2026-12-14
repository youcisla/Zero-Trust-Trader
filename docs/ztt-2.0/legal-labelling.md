# Legal labelling register — AI Act / MiCA / AMF (Sprint 7, DOCS slice)

Status: **draft for legal review, not legal advice and not a compliance
claim.** Effective model for this slice: Muse Spark (free plan; Wonder
compliance UNVERIFIED/NON-COMPLIANT, owner-approved continuation — see
`docs/ztt-2.0/README.md`). Written 2026-12-14 against the code in this
tree. Nothing here authorises wider/public use: REG-01 (advice /
recommendation classification), REG-03/04 (Yahoo/Google data licensing)
and the owner identity fields (REG-08) remain open blockers.

Purpose: one canonical place for the exact labels this product may and
may not carry, so UI copy, `/privacy`, `/terms`, `/mentions-legales`,
README and API notes cannot drift into an authorisation or compliance
claim the product does not hold.

## 1. What the product factually is today (label basis)

- Research + paper-trading tool. `live_trading_enabled: false`; no live
  broker order endpoint; no order, transfer, custody or money movement.
- eToro connection is OAuth, **Real account read-only by default, Demo
  optional**; the app cannot place, modify or close orders.
- DeepSeek and Jev (via OpenRouter) are **AI votes only**. Deterministic
  gates plus a Risk veto decide BUY / NO_TRADE; missing AI keys fail
  closed (`not_run` = NO_TRADE). No measured edge after costs; research
  mode (strategy validity 0 — see scorecard).
- Crypto appears only as catalogue rows, prices/news and paper signals.
  No crypto custody, exchange, transfer, order execution/reception,
  placing, portfolio management or advice service is offered.
- No analytics/advertising tracker was found in `src/` or
  `package.json` at this slice (grep, 2026-12-14). Re-verify before
  repeating that sentence anywhere public.

## 2. EU AI Act — transparency labelling (REG-11)

Regulation (EU) 2024/1689, Article 50 transparency obligations apply
from **2 August 2026** (European Commission, "Guidelines on
transparency obligations for providers and deployers of certain AI
systems" and "Quick Facts: Transparency rules for AI systems",
digital-strategy.ec.europa.eu, checked 2026-12-14). Article 50(2)
machine-readable marking for generative systems placed on the market
before 2 August 2026 had a transitional date of **2 December 2026** —
already past at this slice, so no grace period is available to claim.

Labelling rules for this product (factual, not a conformity claim):

1. Every AI-produced verdict/reason/probability shown to a user is
   labelled as AI-generated at the point of display, naming the model
   role ("DeepSeek — vote 1", "Jev — vote 2"), never presented as a
   human analyst, a fact, or a guarantee. Current UI does this in
   `AiPanel.tsx` / `Dashboard.tsx`; keep it that way (unslop: one clear
   label, not repeated disclaimer stacks).
2. State the human/deterministic control honestly: "Both AI checkers
   are votes only — no AI alone approves, sizes, or places a trade."
   Do **not** claim human review of each output: there is none. The
   control is deterministic gates + Risk veto + fail-closed defaults.
3. Jev's `p` is labelled a forecast probability with its event
   definition (+5% in 30 calendar days), "a forecast, not a fact", and
   its calibration evidence (n resolved / Brier) is shown on
   `/evidence`, including the honest zero state.
4. **Open gap, do not paper over:** whether this deployment is a
   "provider" or "deployer" for Article 50, and whether AI text output
   needs a machine-readable mark beyond the visible label + ledger
   model/prompt-version records, is a legal classification question.
   The ledger already records model/prompt versions and verdict hashes
   per decision; that is provenance, and must not be described as
   Article 50(2) marking until counsel confirms it qualifies.
5. Prohibited copy: "AI Act compliant", "EU AI Act certified",
   "approved AI", any CE/conformity implication. None is held.

## 3. MiCA / AMF — crypto labelling (REG-09, REG-01, REG-15)

MiCA (Regulation (EU) 2023/1114) CASP authorisation has applied since
30 December 2024; the French PSAN transition ended **1 July 2026** and
since 2 July 2026 only MiCA-authorised crypto-asset service providers
(PSCA in French, authorised by the AMF for firms established in France,
or passported / Article 60-notified) may offer crypto-asset services
in France (AMF, "Crypto-assets: the end of the Pacte law and European
MiCA Regulation transitional period…", 6 July 2026, amf-france.org,
checked 2026-12-14).

This product holds **no** MiCA/PSCA authorisation, no PSAN registration
and no AMF approval of any kind, and must say so wherever crypto is
presented as more than a catalogue row:

- Approved label (EN): "Crypto rows are a catalogue and paper signals
  only. Zero-Trust Trader is not a crypto-asset service provider: it is
  not authorised under MiCA (no PSCA/CASP authorisation) and is not
  approved or supervised by the AMF. It offers no custody, exchange,
  transfer, order or advice service for crypto-assets. Crypto,
  especially meme coins, is extremely high risk and you can lose all
  the money you put in."
- Approved label (FR): « Les lignes crypto sont un catalogue et des
  signaux en paper trading uniquement. Zero-Trust Trader n'est pas un
  prestataire de services sur crypto-actifs : il n'est pas agréé au
  titre de MiCA (aucun agrément PSCA) et n'est ni approuvé ni supervisé
  par l'AMF. Il ne propose ni conservation, ni échange, ni transfert,
  ni ordre, ni conseil sur crypto-actifs. Les crypto-actifs, en
  particulier les meme coins, sont extrêmement risqués et vous pouvez
  perdre tout l'argent investi. »
- The existing crypto-tab warning in `UniverseBrowser.tsx` (extreme
  volatility, thin liquidity, rug risk, "catalogue, not a
  recommendation") stays; the MiCA/AMF non-authorisation sentence above
  is the Sprint 7 addition for `/terms` + `/mentions-legales` first,
  and for the crypto tab only via a UI slice (out of DOCS scope).
- Whether public BUY/NO_TRADE verdicts — crypto or otherwise — are a
  regulated advice/recommendation service (MiFID/AMF investment advice,
  MiCA advice on crypto-assets, or MAR investment recommendations) is
  **unresolved (REG-01, Critical)**. A "not financial advice" label
  does not settle that classification and must never be written as if
  it does. No performance claim, backtest-as-promise or "win every day"
  copy anywhere (REG-15): measured edge is 0, research mode.
- AMF note already in the register: the AMF 2026-12-03 crypto-perp CFD
  classification is noted for legal review; this product offers no
  perp/CFD product, paper only. Do not add leveraged/perp/CFD labels
  or products without a new regulated-product decision (REG-10).

## 4. Privacy / cookies labelling (REG-06, REG-07)

Factual tracker inventory from code (2026-12-14), now disclosed on
`/privacy`:

| Item | Type | Purpose | Lifetime |
|---|---|---|---|
| `ztt_etoro` | cookie, httpOnly, Secure, SameSite=Lax | encrypted eToro session (access token) | 1 hour |
| `ztt_oauth_*` (one per sign-in attempt, max 5 pending; legacy `ztt_oauth` still accepted for in-flight flows) | cookie, httpOnly, Secure, SameSite=Lax, path `/api/connect` | signed OAuth state + PKCE verifier + nonce | 10 minutes |
| `ztt-theme` | localStorage | theme choice | until cleared |
| `ztt-account-v2` | localStorage | Real/Demo view choice | until cleared / disconnect |
| `ztt-journey-v1` | localStorage | visits, recent symbols, last-known account/kill-switch/AI state | until cleared / disconnect |
| reload-guard key | sessionStorage | error-page reload loop guard (timestamp) | tab session |

No analytics or advertising tracker found (see §1). Whether each item
is consent-exempt under Article 82 Loi Informatique et Libertés / CNIL
guidance is **not concluded here** (REG-07): the disclosure above is
the shipped slice; the exemption analysis, controller identity,
processor/transfer map (eToro, Yahoo, Google News, SEC EDGAR, DeepSeek,
Jev via OpenRouter, Vercel, Upstash if provisioned), retention periods
and data-subject-rights contact remain legal-review items (REG-06).
AI prompts carry gate context including sanitised headlines — never
account identifiers, session data or raw portfolio data; the ledger
records symbol, gate results, AI verdict hashes/model+prompt versions
and costs, with no account identifiers. Client-error and CSP reports
are sanitised/bounded and logged without cookies, user-agent or IP in
the report body (rate limiting uses IP transiently).

## 5. Mentions légales (REG-08)

`/mentions-legales` now lists the identity fields as explicit
owner-to-complete items instead of implying completeness. Publisher
identity, legal form, address, contact email/phone, registration
number (RCS/RNE/SIREN as applicable), publication director and full
hosting-provider details (name, address, phone) must be supplied by
the owner and checked by counsel against current LCEN identification
duties (note: post-SREN, the duty sits in LCEN Article 1-1, not the
old Article 6 III — counsel to confirm the applicable paragraph for
the owner's status, including any non-professional-editor exception).
Nothing on that page may be invented to fill a field. Hosting is
Vercel; its full legal details are an owner/counsel field, not guessed
here.

## 6. Approved core labels (do not soften, do not stack)

- "Real account · read-only" (default) / "Demo account · optional" /
  "Paper trading · no real orders" / live trading OFF.
- "Not financial advice. You can lose money." + "No profit is
  promised" + past momentum is not a prediction.
- "AI-generated vote — DeepSeek/Jev, votes only; deterministic safety
  checks and the Risk veto decide. AI output can be wrong."
- MiCA/AMF non-authorisation label (§3) wherever crypto is more than a
  bare catalogue row.
- Data honesty: prices/news may be delayed, incomplete or wrong;
  provider terms apply; Yahoo/Google licensing unresolved (REG-03/04)
  — never label data "live", "real-time" or "TradingView data"
  (charts are Lightweight Charts, Apache-2.0, attribution on; data is
  Yahoo, labelled as such).

Prohibited: "AMF-approved", "MiCA-compliant/licensed", "AI Act
compliant/certified", "guaranteed", "win every day", "risk-free",
"regulated advice" (or its negation as a legal conclusion), any
authorisation number, any invented publisher identity.

## 7. Sprint 7 plan for the register (DOCS slice)

Shipped in this slice (docs/copy only, no logic): this register;
`/privacy`, `/terms`, `/mentions-legales` updates carrying §§2–5;
findings-register Sprint 7 plan + REG row notes; README pointers.
Proposed status moves **only at integration after independent review
(G5)**, not claimed by this slice alone: REG-07 deferred → partial
(tracker disclosure shipped; exemption analysis remains), REG-09
deferred → partial (MiCA/AMF non-authorisation labelling shipped;
classification remains), REG-11 deferred → partial (AI transparency
labelling register + point-of-display labels verified in code;
provider/deployer + machine-readable-mark classification remains).
REG-01/03/04/06/08/15 stay partial; REG-10/12/13 stay deferred.
Counts and scores are the coordinator's to update at integration —
this slice does not move them.

Remaining, in order: (1) owner supplies publisher identity + hosting
details; (2) counsel classification: REG-01 advice/recommendation,
AI Act provider/deployer + Article 50(2) marking, MiCA advice limb,
GDPR controller/processor/transfer/retention, LCEN paragraph;
(3) UI slice to put the §3 sentence on the crypto tab and audit every
AI-output surface against §2 (unslop pass); (4) static label tests
extending `scripts/a11y-labels-sprint5.test.ts` once copy is frozen
by counsel; (5) only then consider removing "draft" banners.

Sources checked 2026-12-14: European Commission AI Act Article 50
guidelines/quick-facts (digital-strategy.ec.europa.eu); AMF MiCA
transition releases 5 Feb 2026 and 6 July 2026 (amf-france.org); CNIL
cookie/tracker guidance (cnil.fr). Regulation texts cited by number:
(EU) 2024/1689 (AI Act), (EU) 2023/1114 (MiCA). This register is a
labelling control, not legal advice.
