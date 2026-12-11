# Vercel hosting — Zero-Trust Trader v2

## What Vercel can / cannot do
- YES: host a dashboard + `/api/scan` (serverless, Python), run it 1x/day on Hobby.
  Vercel's Hobby plan permits 100 cron jobs per project, but each one may run only once per day【851198891252080293†L8-L11】.
  Cron jobs run at most once a day, a function run stops at 300 seconds【851198891252080293†L60-L63】.
- NO: always-on bot, minute-by-minute polling, long-running WebSocket.
  Background work is the harder fit. Vercel runs server code as functions that start on a request and stop at the duration limit.
- For more frequent scans, keep GitHub Actions (already in .github/workflows/paper-scan.yml, 07:00 UTC daily, free on public repos) as the scheduler, and use Vercel only as the dashboard / on-demand scan.

## Secrets — NEVER commit keys to the repo
A `.env` file containing API keys should never be committed to a Git repository. In GitHub Actions, store sensitive values in Secrets【8377120548627570341†L8-L10】.

### 1. GitHub repo — Settings > Secrets and variables > Actions > New repository secret
- DEEPSEEK_API_KEY
- OPENROUTER_API_KEY  (Jev, model typesafe/jev-1.14)
- ETORO_API_KEY  (Demo key first)
- ETORO_USER_KEY
- VERCEL_TOKEN (only if you want GitHub Actions to deploy to Vercel)

Do NOT add: Trade Republic phone/PIN (no official API, and it would log you out), any seed phrase, any broker password.

### 2. Vercel — Project > Settings > Environment Variables
Add the same 4 keys above, Production + Preview.
Vercel env vars are NOT in the repo — `vercel.json` here contains only the cron schedule, no secrets.

## Deploy
1. Push this folder to the `dev` branch of youcisla/Zero-Trust-Trader
2. In Vercel: Add New Project > Import Git Repository > Zero-Trust-Trader > Root Directory: `v2-cloud` (or wherever you put this folder) > Deploy
3. Test: https://<your-project>.vercel.app/api/scan
   Expect: `{"status":"ok","mode":"paper-only...","deepseek_configured":true/false,...}`

## Connect check (what I can / cannot test from here)
- GitHub dev branch: YES — verified, branch exists, I can push to it with your approval.
- DeepSeek API: YES in code, needs DEEPSEEK_API_KEY — I cannot test until you add it as a secret.
- Jev via OpenRouter: YES in code, needs OPENROUTER_API_KEY.
- eToro API: YES in code, needs ETORO_API_KEY + ETORO_USER_KEY, Demo first.
- Trade Republic: NO official API — CSV export only, pytr unofficial.
- Vercel: YES for dashboard + daily scan, NO for always-on minute bot.

## Multi-user eToro connect (read-only Demo, v1)
- Flow: `api/connect.py` — OAuth 2.0 / OIDC + PKCE, discovery at https://www.etoro.com/.well-known/openid-configuration
- Endpoints: /api/connect?action=start|callback|portfolio|status|disconnect
- Token storage: encrypted httpOnly cookie only (Fernet, APP_SECRET). No DB, no token in repo/log.
- Portfolio call ONLY: GET /trading/info/demo/portfolio. No trading endpoint in this file.
- Register app at https://api-portal.etoro.com/ , then set in Vercel env vars:
  ETORO_CLIENT_ID, ETORO_CLIENT_SECRET, ETORO_REDIRECT_URI, APP_SECRET
- Without those, /api/connect?action=start returns 501 not_configured.
- Page: index.html — Connect / Disconnect / Show Demo portfolio.
