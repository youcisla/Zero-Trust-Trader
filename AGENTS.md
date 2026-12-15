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
