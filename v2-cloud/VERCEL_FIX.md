# Vercel fix — youcisla-trade-bot.vercel.app

Live URL wanted: https://youcisla-trade-bot.vercel.app/
Project: https://vercel.com/youcefs-projects-0ea59449/youcisla-trade-bot
Repo: https://github.com/youcisla/Zero-Trust-Trader — branch `dev`

## Root cause (found 2026-12-11)
1. The Vercel project was created but NOT linked to the GitHub repo, so
   https://youcisla-trade-bot.vercel.app/ returned 404 and no deployment
   was built from `dev`.
2. The code lives in `v2-cloud/` on the `dev` branch, not at the repo root.
   If Vercel's Root Directory is left blank, it deploys the repo root
   (the old MT5 research repo) and finds no `vercel.json` / `api/` / `index.html`.
3. `api/scan.py` imports `bot/cross_asset_scan.py`, but `bot/` was never
   pushed to `v2-cloud/` — the scan would silently return n=0.
4. `api/connect.py` had no JWKS validation and dropped the second
   Set-Cookie header. Both are fixed in this commit.

## Fix in Vercel dashboard (needs the Vercel login — I cannot do this
## step from the API without your Vercel account)
Settings > Git:
- Connected Git Repository: youcisla/Zero-Trust-Trader
- Production Branch: dev
- Root Directory: v2-cloud
- Framework Preset: Other (no framework — static + Python functions)

Settings > Environment Variables (Production + Preview):
- ETORO_REDIRECT_URI=https://youcisla-trade-bot.vercel.app/api/connect?action=callback
- APP_SECRET=<long random string, generate in Vercel or `openssl rand -hex 32`>
- DEEPSEEK_API_KEY, OPENROUTER_API_KEY — you add these
- ETORO_CLIENT_ID, ETORO_CLIENT_SECRET — only after registering the app
  at https://api-portal.etoro.com/ with the redirect URI above

Then: Deployments > Redeploy the latest `dev` commit.

## Fix in this commit (already pushed to dev)
- Added `v2-cloud/bot/` — cross_asset_scan.py, ai_decision.py, etoro.py,
  execute.py, fundamentals.py, news_scan.py, etc., so /api/scan works.
- `api/connect.py`: JWKS RS256 validation of id_token (iss, aud, exp),
  stores only a hash of `sub`, fixed two Set-Cookie headers.
- `requirements.txt`: added PyJWT.
- `vercel.json`: maxDuration for scan/connect.
- This file, and a link to the live site in VERCEL.md.
