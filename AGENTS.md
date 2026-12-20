# Zero-Trust Trader

This is a Next.js trading research app. The separate Python and Rust tools support historical replay. Run the web app with npm ci and npm run dev.

## Product

Start with the task the user came to complete. Keep symbol, account and time range in context when changing views. Give prices a currency, source and timestamp. Distinguish the last observation from the last successful refresh. Leave missing values empty with a visible explanation.

Use a continuous workspace with aligned numeric columns, descriptive headings and plain controls. Reserve color for selection, warnings and market direction. Keep the chart and its controls together. Put methodology and long explanations behind accessible disclosures. Check narrow and wide layouts, light and dark themes, keyboard use, error recovery and real screenshots.

## Boundaries

Keep broker access read-only. Practice records never send orders. Preserve the Real, Demo and paper labels and financial risk disclosures. Fail closed on missing evidence, unverifiable risk state or corrupt journals. AI cannot override a veto. Report observed performance with costs, assumptions and sample limits.

Keep credentials in server environments. Never publish private records, access tokens or environment files. Use placeholders in .env.example. Preserve safety hooks, regression coverage and audit evidence.

## Delivery

Start from current main. Commit related changes on a separate branch. Run npm run ship for ordinary changes. It verifies the local build and tests, pushes to the expected repository, opens a ready PR, waits for CI and Preview and merges the verified revision. Stop on failure, conflicts or required review. Never override protections or force push. Keep financial operations, production credentials and destructive data changes outside routine automation.

Record what changed, test results and outstanding risks in the PR. No mandatory external skills or model-specific workflows.

## Evidence-Based Natural Writing and Editorial Standards

Apply this standard to academic writing, technical documentation, README files, reports, Markdown, presentations, emails, application copy, code comments and agent responses. Follow the audience, locale and genre specified for the task. Preserve existing terminology, product labels, disclosures and requirements above. [Research, examples and validation](docs/editorial-writing-standard.md)

### Mandatory

- Preserve facts, figures, units, scope, conditions, uncertainty and the author’s intended meaning and voice. Keep direct quotations exact. Never invent references, evidence, anecdotes, personal experience or endorsements. Verify that a cited source exists and supports the specific claim. Label estimates, examples and unverified claims as such. Follow applicable academic integrity and AI disclosure requirements.
- Remove filler, unsupported praise and repetition that adds no information. Preserve safety reminders, navigation cues and summaries that serve a distinct purpose. Use writing quality and fidelity as acceptance criteria. Never optimize for detector scores, infer authorship from stylistic traits, insert deliberate errors or apply blanket substitutions.

### Preferred

- Start with what the reader came to learn or do. Name the responsible actor, action, object and relevant condition. Use a concrete example when the reader would otherwise have to guess. Attribute observations to a named source or test and state the scope.
- Let transitions express the actual relationship between ideas. Split paragraphs when the subject changes. Vary sentence structure when it improves comprehension. Prefer familiar verbs and simple punctuation. Use headings, lists, tables and emphasis when they help the reader navigate, compare or act.
- In French, write idiomatic French and follow the target locale’s typography, number formats and terminology. Use established French terms where accurate, such as « vérifier » for a literal « checker ». Keep exact identifiers and product names. In English, follow the requested variety, use consistent terminology and unpack dense noun strings when they obscure the action.

### Context-dependent

- Keep parallel lists for procedures and comparisons. Keep a contrast when it expresses a real distinction, an em dash when it aids reading, and a qualifier when the evidence requires it. Preserve formal definitions, exact warnings, quotations and source titles. Choose active or passive voice according to what the reader needs to know.
- In academic writing, separate methods, observations and interpretation. In technical and README prose, give prerequisites, steps and expected results where needed. In comments, explain the reason or invariant. In application text, name the state and available recovery. In slides, put the claim next to its evidence and keep labels readable. In emails and agent responses, match the relationship and lead with the answer or requested action.

### Required editorial review

Before finalizing substantial writing, check that each sentence advances the purpose, vocabulary fits the audience, claims and citations are specific and verifiable, transitions track the argument, and formatting is proportionate. Remove needless repetition. Compare edits with the source for meaning, voice, units and uncertainty. Check grammar, locale, genre and applicable disclosure requirements.
