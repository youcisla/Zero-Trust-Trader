# Measurement ledger — durable storage (Upstash via Vercel)

The measurement ledger records every decision, including `NO_TRADE`,
so the bot can prove or disprove an edge instead of asserting one.
Paper trading only: a ledger row never places an order, and no evidence
claim is made until enough outcomes resolve (n ≥ 50).

By default the ledger is **ephemeral**: in-memory on one server
instance, resetting on cold start/redeploy, and labelled as such on
`/evidence` and `GET /api/ledger` (`store.mode: "ephemeral"`).
Provisioning Upstash Redis through Vercel makes it **durable**.
This is a one-time owner action in the Vercel dashboard — the app
code is already ready and needs no manual env-var renaming.

## Provisioning steps (owner, in Vercel)

1. Open the Vercel project **`youcisla-trade-bot`**.
2. Go to **Storage** (or **Marketplace**) and choose **Upstash Redis**.
3. Create a Redis database (the free tier is enough for ledger rows)
   and **connect it to the `youcisla-trade-bot` project**, for the
   Production environment (Preview too if you want Preview ledgers —
   note Preview and Production would then share or split data
   depending on whether you connect the same database to both).
4. Vercel injects the connection env vars into the project itself.
   Marketplace Upstash/KV provisioning commonly names them
   `KV_REST_API_URL` + `KV_REST_API_TOKEN`; sometimes it uses
   `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`. **Either
   complete pair works** — the app checks `UPSTASH_REDIS_REST_*`
   first, then falls back to `KV_REST_API_*`. Do not copy the values
   into chat, the repo, or `.env.example`, and do not rename them.
5. **Redeploy** the project (Deployments → latest → Redeploy, or push
   any commit) so the new env vars reach the running functions.
6. Verify: open `https://youcisla-trade-bot.vercel.app/api/ledger`
   and check
   - `store.mode` is `"durable"`,
   - `store.configured` is `true`,
   - `store.env_source` is `"kv"` or `"upstash"` (which pair matched),
   - `configured.durable_configured` is `true`,
   - `store.config_error` is `null`.

   Only booleans and the pair name are exposed — never a URL, token,
   or secret value. If `store.mode` is still `"ephemeral"` with a
   `config_error`, exactly one var of a pair is set (or pairs are
   mixed): fix it in Vercel → Settings → Environment Variables by
   completing one pair or removing the lone var, then redeploy.
   Pairs are never mixed by the app, on purpose.

Until step 6 passes, the ledger honestly stays ephemeral — rows
recorded before provisioning are **not** migrated; export them from
`/evidence` first if you want to keep them.

## CRON_SECRET

Ledger export (`GET /api/ledger/export`) and outcome marking
(`POST /api/ledger/mark-outcomes`) require a connected eToro session
**or** `Authorization: Bearer <CRON_SECRET>`. The scheduled
`/api/scan` cron uses the same secret.

- Generate a long random value (32+ characters) **directly in
  Vercel** → project `youcisla-trade-bot` → Settings → Environment
  Variables → `CRON_SECRET` (Production). Never paste it in chat or
  commit it anywhere.
- Redeploy after setting it.
- Verify without revealing it: `GET /api/ledger` shows
  `configured.cron_secret_configured: true`.

## What durable changes — and what it does not

- Decision/outcome rows persist across cold starts and redeploys in
  Upstash Redis (append-only lists under `ztt:ledger:v1:*`).
- If durable storage is configured but a write fails, a would-be BUY
  is downgraded to `NO_TRADE` — an unmeasured BUY is not allowed.
- It does not enable live trading, place orders, or prove an edge.
  Evidence claims still wait for resolved outcomes (n ≥ 50), and the
  ablation (gates-only vs gates+LLM) and Jev calibration on
  `/evidence` remain descriptive until then.
